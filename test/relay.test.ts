import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { WebSocket } from "ws";
import { EXAMPLE_BOOKING_URL } from "../src/company.js";
import type { AppConfig } from "../src/config.js";
import { scriptedUnderstander, type Understander } from "../src/conversation/receptionist.js";
import {
  attachRelay,
  RECONNECT_GRACE_MS,
  relaySessionCount,
  resetRelayCalls,
  type RelayOptions,
} from "../src/relay.js";
import { createSlotProvider } from "../src/slots.js";

const config: AppConfig = {
  port: 0,
  nodeEnv: "test",
  openAiModel: "gpt-6-luna",
  bookingUrl: EXAMPLE_BOOKING_URL,
  requireTwilioSignature: false,
};

interface FakeSocket extends EventEmitter {
  readyState: number;
  sent: Array<Record<string, unknown>>;
  send(data: string): void;
}

function fakeSocket(): FakeSocket {
  const socket = new EventEmitter() as FakeSocket;
  socket.readyState = WebSocket.OPEN;
  socket.sent = [];
  socket.send = (data: string) => {
    socket.sent.push(JSON.parse(data) as Record<string, unknown>);
  };
  return socket;
}

function frame(socket: FakeSocket, payload: object): void {
  socket.emit("message", Buffer.from(JSON.stringify(payload)));
}

function openRelay(understand: Understander = scriptedUnderstander, options?: RelayOptions): FakeSocket {
  const socket = fakeSocket();
  attachRelay(socket as unknown as WebSocket, config, createSlotProvider(), understand, options);
  return socket;
}

function setup(socket: FakeSocket, sessionId: string, reconnect = false): void {
  frame(socket, {
    type: "setup",
    sessionId,
    callSid: sessionId,
    from: "+46701234567",
    connectionType: reconnect ? "reconnect" : "new",
  });
}

async function until(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error("timed out waiting for the relay");
}

async function say(socket: FakeSocket, text: string): Promise<string> {
  const before = socket.sent.length;
  frame(socket, { type: "prompt", voicePrompt: text, last: true });
  await until(() => socket.sent.slice(before).some((message) => message.type === "text" && message.last === true));
  return socket.sent
    .slice(before)
    .filter((message) => message.type === "text")
    .map((message) => String(message.token ?? ""))
    .join("");
}

test("a relay socket error is handled without dropping other calls", () => {
  resetRelayCalls();
  const failed = openRelay();
  const other = openRelay();
  setup(failed, "CA-error");
  setup(other, "CA-other");
  assert.equal(failed.listenerCount("error") > 0, true);
  assert.doesNotThrow(() => {
    failed.emit("error", new Error("invalid frame"));
  });
  assert.equal(relaySessionCount(), 2);
  resetRelayCalls();
});

test("an interrupt during confirmation does not finish the call without an SMS", async () => {
  resetRelayCalls();
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const understand: Understander = async (utterance, state) => {
    if (utterance === "Ja tack") await gate;
    return scriptedUnderstander(utterance, state);
  };
  const socket = openRelay(understand);
  setup(socket, "CA-interrupt");
  await say(socket, "Anna Lindberg");
  await say(socket, "Det läcker under diskbänken");
  await say(socket, "Storgatan 12");
  await say(socket, "vanlig");
  await say(socket, "Den första");

  frame(socket, { type: "prompt", voicePrompt: "Ja tack", last: true });
  await new Promise((resolve) => setImmediate(resolve));
  frame(socket, { type: "interrupt", utteranceUntilInterrupt: "vänta" });
  release();
  for (let step = 0; step < 20; step += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }

  const reply = await say(socket, "ja");
  assert.match(reply, /kunde inte skicka/);
  assert.doesNotMatch(reply, /redan avslutat/);
  assert.equal(socket.sent.some((message) => message.type === "end"), false);
  resetRelayCalls();
});

test("a finished call is removed from memory", async () => {
  resetRelayCalls();
  const socket = openRelay(scriptedUnderstander, {
    async sendSms() {
      return { sent: true, sid: "SM1" };
    },
  });
  setup(socket, "CA-done");
  await say(socket, "Anna Lindberg");
  await say(socket, "Det läcker under diskbänken");
  await say(socket, "Storgatan 12 i Stockholm");
  await say(socket, "Det är akut");
  await say(socket, "Den första");
  const before = socket.sent.length;
  frame(socket, { type: "prompt", voicePrompt: "Ja tack", last: true });
  await until(() => socket.sent.slice(before).some((message) => message.type === "end"));
  const spoken = socket.sent
    .slice(before)
    .filter((message) => message.type === "text")
    .map((message) => String(message.token ?? ""))
    .join("");
  assert.match(spoken, /påhittat/);
  assert.equal(relaySessionCount(), 0);
  resetRelayCalls();
});

test("a disconnected call expires after the reconnect grace period", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  resetRelayCalls();
  const socket = openRelay();
  setup(socket, "CA-grace");
  assert.equal(relaySessionCount(), 1);
  socket.emit("close");
  assert.equal(relaySessionCount(), 1);
  t.mock.timers.tick(RECONNECT_GRACE_MS - 1);
  assert.equal(relaySessionCount(), 1);
  t.mock.timers.tick(1);
  assert.equal(relaySessionCount(), 0);
  resetRelayCalls();
});

test("a reconnect within the grace period keeps the intake", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  resetRelayCalls();
  const first = openRelay();
  setup(first, "CA-reconnect");
  const greeting = await say(first, "Anna Lindberg");
  assert.match(greeting, /hänt/);
  first.emit("close");
  assert.equal(relaySessionCount(), 1);

  const second = openRelay();
  setup(second, "CA-reconnect", true);
  const next = await say(second, "Det läcker under diskbänken");
  assert.match(next, /adress/);
  t.mock.timers.tick(RECONNECT_GRACE_MS);
  assert.equal(relaySessionCount(), 1);
  resetRelayCalls();
});
