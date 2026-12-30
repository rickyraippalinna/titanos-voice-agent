import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { WebSocketServer } from "ws";
import { calcomConfigured, publicBaseFromRequest, type AppConfig } from "./config.js";
import { createLlmUnderstander } from "./llm.js";
import { scriptedUnderstander, type Understander } from "./conversation/receptionist.js";
import { homePage } from "./home.js";
import { attachRelay } from "./relay.js";
import { twilioSignatureValid } from "./signature.js";
import { createSlotProvider } from "./slots.js";
import { buildTwiml, toWebSocketUrl } from "./twiml.js";

function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

async function readForm(req: IncomingMessage): Promise<Record<string, string>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 1_000_000) throw new Error("request body is too large");
    chunks.push(buffer);
  }
  const params = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
  return Object.fromEntries(params);
}

function send(res: ServerResponse, status: number, body: string, contentType: string): void {
  res.writeHead(status, { "Content-Type": contentType });
  res.end(body);
}

const relayServers = new WeakMap<Server, WebSocketServer>();

/** Close open relay sockets with 1012 (Service Restart) so Conversation Relay can reconnect, then close HTTP. */
export async function shutdownApp(server: Server, terminateAfterMs = 1_000): Promise<void> {
  const sockets = relayServers.get(server);
  if (sockets) {
    for (const client of sockets.clients) {
      const killTimer = setTimeout(() => client.terminate(), terminateAfterMs);
      killTimer.unref();
      client.once("close", () => clearTimeout(killTimer));
      client.close(1012, "server shutting down");
    }
    sockets.close();
  }
  server.closeIdleConnections?.();
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

export function createApp(config: AppConfig, understand?: Understander): Server {
  const slots = createSlotProvider({
    apiKey: config.calcomApiKey,
    username: config.calcomUsername,
    eventSlug: config.calcomEventSlug,
  });
  const brain =
    understand ??
    (config.openAiApiKey ? createLlmUnderstander(config.openAiApiKey, config.openAiModel) : scriptedUnderstander);
  const sockets = new WebSocketServer({ noServer: true });
  sockets.on("error", (error: unknown) => {
    const message = error instanceof Error ? error.message : "websocket server error";
    console.error(`Relay server error (${message}).`);
  });

  const server = createHttpServer((req, res) => {
    void handle(req, res).catch((error) => {
      const message = error instanceof Error ? error.message : "request failed";
      console.error(message);
      if (!res.headersSent) send(res, 500, "Internal Server Error", "text/plain; charset=utf-8");
      else res.end();
    });
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "GET" && url.pathname === "/health") {
      send(
        res,
        200,
        JSON.stringify({
          ok: true,
          company: "Rörkompaniet Demo AB",
          slots: calcomConfigured(config) ? "cal.com" : "mock",
          understanding: config.openAiApiKey ? "openai" : "scripted",
        }),
        "application/json; charset=utf-8",
      );
      return;
    }
    if (req.method === "GET" && url.pathname === "/") {
      send(res, 200, homePage(), "text/html; charset=utf-8");
      return;
    }
    if ((req.method === "POST" || req.method === "GET") && url.pathname === "/twiml") {
      const params = req.method === "POST" ? await readForm(req) : Object.fromEntries(url.searchParams);
      const base = publicBaseFromRequest(config, {
        host: header(req, "host"),
        forwardedProto: header(req, "x-forwarded-proto"),
        forwardedHost: header(req, "x-forwarded-host"),
      });
      if (!base) {
        send(res, 500, "PUBLIC_URL is not set", "text/plain; charset=utf-8");
        return;
      }
      const signatureUrl = `${base}${url.pathname}${url.search}`;
      const valid = twilioSignatureValid({
        authToken: config.twilioAuthToken,
        signature: header(req, "x-twilio-signature"),
        url: signatureUrl,
        params,
        required: config.requireTwilioSignature,
      });
      if (!valid) {
        send(res, 403, "Twilio signature rejected", "text/plain; charset=utf-8");
        return;
      }
      send(res, 200, buildTwiml(toWebSocketUrl(base)), "text/xml; charset=utf-8");
      return;
    }
    send(res, 404, "Not found", "text/plain; charset=utf-8");
  }

  server.on("upgrade", (req, socket, head) => {
    socket.on("error", (error: unknown) => {
      const message = error instanceof Error ? error.message : "upgrade socket error";
      console.error(`Relay upgrade error (${message}).`);
    });
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname !== "/relay") {
      socket.destroy();
      return;
    }
    const base = publicBaseFromRequest(config, {
      host: header(req, "host"),
      forwardedProto: header(req, "x-forwarded-proto"),
      forwardedHost: header(req, "x-forwarded-host"),
    });
    const signatureUrl = base ? toWebSocketUrl(base) + url.search : "";
    const valid = twilioSignatureValid({
      authToken: config.twilioAuthToken,
      signature: header(req, "x-twilio-signature"),
      url: signatureUrl,
      params: {},
      required: config.requireTwilioSignature,
    });
    if (!valid) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    sockets.handleUpgrade(req, socket, head, (ws) => {
      attachRelay(ws, config, slots, brain);
    });
  });

  relayServers.set(server, sockets);
  return server;
}

export function start(config: AppConfig): Server {
  const server = createApp(config);
  server.listen(config.port, "0.0.0.0", () => {
    console.log(`Rörkompaniet Demo listening on 0.0.0.0:${config.port}`);
    if (!config.requireTwilioSignature) {
      console.warn("Twilio signature checks are off because TWILIO_AUTH_TOKEN is empty.");
    }
    if (!config.openAiApiKey) {
      console.warn("OPENAI_API_KEY is empty. The receptionist will use the scripted extractor.");
    }
  });
  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    const deadline = setTimeout(() => process.exit(1), 5_000);
    deadline.unref();
    void shutdownApp(server).then(
      () => process.exit(0),
      (error) => {
        console.error(error instanceof Error ? error.message : "shutdown failed");
        process.exit(1);
      },
    );
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
  return server;
}
