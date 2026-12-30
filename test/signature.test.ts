import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { WebSocket } from "ws";
import { EXAMPLE_BOOKING_URL } from "../src/company.js";
import { DEFAULT_OPENAI_MODEL, loadConfig, publicBaseFromRequest, resolveBookingUrl } from "../src/config.js";
import { createApp, shutdownApp } from "../src/http.js";
import { resetRelayCalls } from "../src/relay.js";
import { expectedTwilioSignature, twilioSignatureValid } from "../src/signature.js";

test("accepts a signature from the Twilio helper and rejects a missing one when required", () => {
  const url = "https://demo.example.com/twiml";
  const params = { CallSid: "CA123", From: "+46701234567" };
  const signature = expectedTwilioSignature("test-token", url, params);
  assert.equal(
    twilioSignatureValid({ authToken: "test-token", signature, url, params, required: true }),
    true,
  );
  assert.equal(
    twilioSignatureValid({ authToken: "test-token", signature: "nope", url, params, required: true }),
    false,
  );
  assert.equal(
    twilioSignatureValid({ authToken: undefined, signature: undefined, url, params, required: false }),
    true,
  );
});

test("production refuses to start without an auth token", () => {
  assert.throws(() => loadConfig({ NODE_ENV: "production", PORT: "3000" }), /TWILIO_AUTH_TOKEN/);
});

test("defaults to the example booking link, mock calendar settings, and gpt-6-luna", () => {
  const config = loadConfig({});
  assert.equal(config.bookingUrl, EXAMPLE_BOOKING_URL);
  assert.equal(config.calcomUsername, undefined);
  assert.equal(config.calcomEventSlug, undefined);
  assert.equal(config.openAiModel, DEFAULT_OPENAI_MODEL);
  assert.equal(resolveBookingUrl("https://cal.example/team/visit"), "https://cal.example/team/visit");
  assert.throws(() => resolveBookingUrl("not a url"), /CALCOM_BOOKING_URL/);
});

test("POST /twiml checks the signature and returns Swedish Conversation Relay", async () => {
  const token = "test-token";
  const server = createApp({
    port: 0,
    nodeEnv: "test",
    publicUrl: "https://demo.example.com",
    twilioAuthToken: token,
    openAiModel: DEFAULT_OPENAI_MODEL,
    bookingUrl: EXAMPLE_BOOKING_URL,
    requireTwilioSignature: true,
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  const url = "https://demo.example.com/twiml";

  try {
    const rejected = await fetch(`http://127.0.0.1:${address.port}/twiml`, { method: "POST", body: "" });
    assert.equal(rejected.status, 403);

    const health = await fetch(`http://127.0.0.1:${address.port}/health`);
    assert.equal(health.status, 200);
    const status = (await health.json()) as { ok: boolean; slots: string };
    assert.equal(status.ok, true);
    assert.equal(status.slots, "mock");

    const signature = expectedTwilioSignature(token, url, {});
    const accepted = await fetch(`http://127.0.0.1:${address.port}/twiml`, {
      method: "POST",
      headers: { "x-twilio-signature": signature, "content-type": "application/x-www-form-urlencoded" },
      body: "",
    });
    assert.equal(accepted.status, 200);
    const xml = await accepted.text();
    assert.match(xml, /language="sv-SE"/);
    assert.match(xml, /dtmfDetection="true"/);
    assert.match(xml, /wss:\/\/demo\.example\.com\/relay/);
  } finally {
    await shutdownApp(server);
  }
});

test("publicBaseFromRequest takes the first value from comma-separated forwarded headers", () => {
  const config = loadConfig({});
  assert.equal(
    publicBaseFromRequest(config, {
      forwardedProto: "https, http",
      forwardedHost: "demo.example.com, internal.local",
    }),
    "https://demo.example.com",
  );
});

test("live /relay WebSocket validates signature, runs a call, and closes cleanly on shutdownApp", async () => {
  resetRelayCalls();
  const token = "test-token";
  const server = createApp({
    port: 0,
    nodeEnv: "test",
    publicUrl: "https://demo.example.com",
    twilioAuthToken: token,
    openAiModel: DEFAULT_OPENAI_MODEL,
    bookingUrl: EXAMPLE_BOOKING_URL,
    requireTwilioSignature: true,
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as AddressInfo;

  try {
    const unsigned = new WebSocket(`ws://127.0.0.1:${address.port}/relay`);
    const status = await new Promise<number>((resolve, reject) => {
      unsigned.once("unexpected-response", (_req, res) => resolve(res.statusCode ?? 0));
      unsigned.once("error", reject);
    });
    assert.equal(status, 401);

    const signature = expectedTwilioSignature(token, "wss://demo.example.com/relay", {});
    const ws = new WebSocket(`ws://127.0.0.1:${address.port}/relay`, {
      headers: { "x-twilio-signature": signature },
    });
    await once(ws, "open");
    const frames: Array<Record<string, unknown>> = [];
    ws.on("message", (data) => frames.push(JSON.parse(data.toString()) as Record<string, unknown>));

    ws.send(JSON.stringify({ type: "setup", sessionId: "VX-live", callSid: "CA-live", from: "+46701234567" }));
    ws.send(JSON.stringify({ type: "prompt", voicePrompt: "Jag heter Anna Lindberg", last: true }));

    for (let attempt = 0; attempt < 50; attempt += 1) {
      if (frames.some((frame) => frame.type === "text" && frame.last === true)) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const reply = frames
      .filter((frame) => frame.type === "text")
      .map((frame) => String(frame.token ?? ""))
      .join("");
    assert.match(reply, /Anna/);

    const closed = new Promise<number>((resolve) => {
      ws.once("close", (code) => resolve(code));
    });
    await shutdownApp(server);
    assert.equal(await closed, 1012);
  } finally {
    if (server.listening) await shutdownApp(server);
    resetRelayCalls();
  }
});
