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

test("back-to-back final prompts run in order without losing earlier intake fields", async () => {
  resetRelayCalls();
  let releaseFirst: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  let paused = false;
  const understand: Understander = async (utterance, state) => {
    if (utterance === "Jag heter Anna Lindberg" && !paused) {
      paused = true;
      await gate;
    }
    return scriptedUnderstander(utterance, state);
  };
  const socket = openRelay(understand);
  setup(socket, "CA-serial");
  frame(socket, { type: "prompt", voicePrompt: "Jag heter Anna Lindberg", last: true });
  await new Promise((resolve) => setImmediate(resolve));
  frame(socket, { type: "prompt", voicePrompt: "Det läcker under diskbänken", last: true });
  await new Promise((resolve) => setImmediate(resolve));
  releaseFirst();

  await until(() => socket.sent.some((message) => message.type === "text" && message.last === true));
  const spoken = socket.sent
    .filter((message) => message.type === "text")
    .map((message) => String(message.token ?? ""))
    .join("");
  assert.match(spoken, /adress/);
  assert.doesNotMatch(spoken, /Vem ringer/);
  resetRelayCalls();
});

test("a throwing understander is caught without an unhandled rejection", async () => {
  resetRelayCalls();
  let unhandled: unknown;
  const onUnhandled = (error: unknown) => {
    unhandled = error;
  };
  process.on("unhandledRejection", onUnhandled);
  try {
    const understand: Understander = async (utterance, state) => {
      if (utterance === "boom") throw new Error("understander exploded");
      return scriptedUnderstander(utterance, state);
    };
    const socket = openRelay(understand);
    setup(socket, "CA-throw");
    frame(socket, { type: "prompt", voicePrompt: "boom", last: true });
    for (let step = 0; step < 10; step += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    const reply = await say(socket, "Anna Lindberg");
    assert.match(reply, /hänt/);
    assert.equal(unhandled, undefined);
  } finally {
    process.off("unhandledRejection", onUnhandled);
    resetRelayCalls();
  }
});

test("a turn that finishes after reconnect replies on the new socket and ignores a late close", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  resetRelayCalls();
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const understand: Understander = async (utterance, state) => {
    if (utterance === "Anna Lindberg") await gate;
    return scriptedUnderstander(utterance, state);
  };
  const first = openRelay(understand);
  setup(first, "CA-inflight-reconnect");
  frame(first, { type: "prompt", voicePrompt: "Anna Lindberg", last: true });
  await new Promise((resolve) => setImmediate(resolve));

  const second = openRelay(understand);
  setup(second, "CA-inflight-reconnect", true);
  first.readyState = WebSocket.CLOSED;
  first.emit("close");

  release();
  await until(() => second.sent.some((message) => message.type === "text" && message.last === true));
  const spokenOnSecond = second.sent
    .filter((message) => message.type === "text")
    .map((message) => String(message.token ?? ""))
    .join("");
  assert.equal(first.sent.length, 0);
  assert.match(spokenOnSecond, /Anna/);
  t.mock.timers.tick(RECONNECT_GRACE_MS);
  assert.equal(relaySessionCount(), 1);
  resetRelayCalls();
});

test("an interrupt or follow-up prompt while SMS is in flight sends only one SMS and ends cleanly", async () => {
  resetRelayCalls();
  let smsCalls = 0;
  let releaseSms: () => void = () => {};
  const smsGate = new Promise<void>((resolve) => {
    releaseSms = resolve;
  });
  const socket = openRelay(scriptedUnderstander, {
    async sendSms() {
      smsCalls += 1;
      await smsGate;
      return { sent: true, sid: "SM-once" };
    },
  });
  setup(socket, "CA-sms-race");
  await say(socket, "Anna Lindberg");
  await say(socket, "Det läcker under diskbänken");
  await say(socket, "Storgatan 12");
  await say(socket, "vanlig");
  await say(socket, "Den första");

  const before = socket.sent.length;
  frame(socket, { type: "prompt", voicePrompt: "Ja tack", last: true });
  await until(() => smsCalls === 1);
  frame(socket, { type: "interrupt", utteranceUntilInterrupt: "" });
  frame(socket, { type: "prompt", voicePrompt: "Ja tack", last: true });
  releaseSms();

  await until(() => socket.sent.slice(before).some((message) => message.type === "end"));
  for (let step = 0; step < 10; step += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(smsCalls, 1);
  assert.equal(relaySessionCount(), 0);
  resetRelayCalls();
});

test("a failed SMS followed by a retry sends one SMS and closes the session", async () => {
  resetRelayCalls();
  let attempts = 0;
  let releaseFirstSms: () => void = () => {};
  const firstGate = new Promise<void>((resolve) => {
    releaseFirstSms = resolve;
  });
  const socket = openRelay(scriptedUnderstander, {
    async sendSms() {
      attempts += 1;
      if (attempts === 1) {
        await firstGate;
        return { sent: false, reason: "twilio-error" };
      }
      return { sent: true, sid: "SM-retry" };
    },
  });
  setup(socket, "CA-sms-retry");
  await say(socket, "Anna Lindberg");
  await say(socket, "Det läcker under diskbänken");
  await say(socket, "Storgatan 12");
  await say(socket, "vanlig");
  await say(socket, "Den första");

  frame(socket, { type: "prompt", voicePrompt: "Ja tack", last: true });
  await until(() => attempts === 1);
  const beforeRetry = socket.sent.length;
  frame(socket, { type: "prompt", voicePrompt: "ja", last: true });
  releaseFirstSms();

  await until(() => socket.sent.slice(beforeRetry).some((message) => message.type === "end"));
  assert.equal(attempts, 2);
  assert.equal(relaySessionCount(), 0);
  resetRelayCalls();
});

test("emergency guidance from a suppressed turn is carried into the next spoken reply", async () => {
  resetRelayCalls();
  let releaseFirst: () => void = () => {};
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  const understand: Understander = async (utterance, state) => {
    if (utterance === "Det är akut") await firstGate;
    return scriptedUnderstander(utterance, state);
  };
  const socket = openRelay(understand);
  setup(socket, "CA-emergency-carry");

  frame(socket, { type: "prompt", voicePrompt: "Det är akut", last: true });
  await new Promise((resolve) => setImmediate(resolve));
  frame(socket, { type: "prompt", voicePrompt: "Jag heter Anna", last: true });
  releaseFirst();

  await until(() => socket.sent.some((message) => message.type === "text" && message.last === true));
  const spoken = socket.sent
    .filter((message) => message.type === "text")
    .map((message) => String(message.token ?? ""))
    .join("");
  assert.match(spoken, /huvudkranen/);
  assert.match(spoken, /Anna/);

  const afterFirst = socket.sent.length;
  await say(socket, "Det läcker under diskbänken");
  const nextSpoken = socket.sent
    .slice(afterFirst)
    .filter((message) => message.type === "text")
    .map((message) => String(message.token ?? ""))
    .join("");
  assert.doesNotMatch(nextSpoken, /huvudkranen/);
  resetRelayCalls();
});
