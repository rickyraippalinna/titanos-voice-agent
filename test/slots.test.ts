import assert from "node:assert/strict";
import test from "node:test";
import { createSlotProvider, mockSlots, parseCalSlots, parseSlotChoice, stockholmHour } from "../src/slots.js";

test("parses Cal.com v2 slots, drops the past, and labels them in Stockholm", () => {
  const now = new Date("2026-01-08T06:00:00.000Z");
  const slots = parseCalSlots(
    {
      status: "success",
      data: {
        "2026-01-09": [{ start: "2026-01-09T09:00:00.000+01:00" }],
        "2026-01-08": [
          { start: "2026-01-08T13:00:00.000+01:00" },
          { start: "2026-01-08T09:00:00.000+01:00" },
          { start: "2020-01-01T09:00:00.000Z" },
          { start: "not-a-date" },
        ],
        "2026-01-10": ["2026-01-10T09:00:00.000+01:00"],
      },
    },
    { now, limit: 3 },
  );

  assert.equal(slots.length, 3);
  assert.deepEqual(
    slots.map((slot) => stockholmHour(slot.start)),
    [9, 13, 9],
  );
  assert.equal(slots[0]?.labelSv, "torsdag den 8 januari klockan 09:00");
  assert.equal(slots[0]?.labelEn, "Thursday 8 January at 09:00");
  assert.equal(slots[1]?.labelSv, "torsdag den 8 januari klockan 13:00");
});

test("accepts the older string-array slot shape and ignores a payload without data", () => {
  const slots = parseCalSlots(
    { data: { "2026-02-02": ["2026-02-02T10:00:00.000Z", "2026-02-02T10:00:00.000Z"] } },
    { now: new Date("2026-02-01T00:00:00.000Z"), limit: 5 },
  );
  assert.equal(slots.length, 1);
  assert.equal(parseCalSlots({ status: "success" }).length, 0);
  assert.equal(parseCalSlots(null).length, 0);
  assert.equal(parseCalSlots({ data: { day: "nope" } }).length, 0);
});

test("mock slots skip the weekend and keep a two-hour lead", () => {
  const wednesdayMorning = mockSlots(new Date("2026-01-07T07:00:00.000Z"));
  assert.deepEqual(
    wednesdayMorning.map((slot) => slot.start),
    ["2026-01-07T12:00:00.000Z", "2026-01-07T15:00:00.000Z", "2026-01-08T08:00:00.000Z"],
  );

  const saturday = mockSlots(new Date("2026-01-10T11:00:00.000Z"));
  assert.deepEqual(
    saturday.map((slot) => stockholmHour(slot.start)),
    [9, 13, 16],
  );
  assert.equal(saturday[0]?.labelSv, "måndag den 12 januari klockan 09:00");
});

test("parses ordinal, numeric and clock choices", () => {
  const slots = mockSlots(new Date("2026-01-07T07:00:00.000Z"));
  assert.equal(parseSlotChoice("Den första tiden", slots), 0);
  assert.equal(parseSlotChoice("the second one", slots), 1);
  assert.equal(parseSlotChoice("3", slots), 2);
  assert.equal(parseSlotChoice("ett", slots), 0);
  assert.equal(parseSlotChoice("två", slots), 1);
  assert.equal(parseSlotChoice("tre", slots), 2);
  assert.equal(parseSlotChoice("Ett.", slots), 0);
  assert.equal(parseSlotChoice("nummer två", slots), 1);
  assert.equal(parseSlotChoice("nummer två tack", slots), 1);
  assert.equal(parseSlotChoice("one", slots), 0);
  assert.equal(parseSlotChoice("two", slots), 1);
  assert.equal(parseSlotChoice("Three!", slots), 2);
  assert.equal(parseSlotChoice("klockan 13", slots), 0);
  assert.equal(parseSlotChoice("at 16:00", slots), 1);
  assert.equal(parseSlotChoice("klockan 9", slots), 2);
  assert.equal(parseSlotChoice("ingen aning", slots), undefined);
  assert.equal(parseSlotChoice("den första", []), undefined);
});

test("an API key without a username or slug stays on example times", async () => {
  let called = false;
  const provider = createSlotProvider({
    apiKey: "key",
    fetchImpl: async () => {
      called = true;
      return new Response("{}");
    },
  });
  const load = await provider.load(new Date("2026-01-07T07:00:00.000Z"));
  assert.equal(called, false);
  assert.equal(load.source, "mock");
  assert.equal(load.degraded, false);
  assert.equal(load.slots.length, 3);
});

test("a configured calendar asks Cal.com for that username and event slug", async () => {
  let seen = "";
  const provider = createSlotProvider({
    apiKey: "key",
    username: "rorkompaniet-demo",
    eventSlug: "example-15min",
    fetchImpl: async (input) => {
      seen = String(input);
      return new Response(JSON.stringify({ status: "success", data: {} }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });
  const load = await provider.load(new Date("2026-01-07T07:00:00.000Z"));
  assert.match(seen, /username=rorkompaniet-demo/);
  assert.match(seen, /eventTypeSlug=example-15min/);
  assert.equal(load.source, "cal.com");
  assert.equal(load.degraded, false);
  assert.deepEqual(load.slots, []);
});

test("a stalled Cal.com slots request aborts on timeout and falls back to degraded example times", async () => {
  const provider = createSlotProvider({
    apiKey: "key",
    username: "rorkompaniet-demo",
    eventSlug: "example-15min",
    timeoutMs: 25,
    fetchImpl: (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        assert.ok(signal, "fetchImpl should receive an AbortSignal");
        signal.addEventListener("abort", () => reject(signal.reason ?? new Error("aborted")));
      }),
  });
  const load = await provider.load(new Date("2026-01-07T07:00:00.000Z"));
  assert.equal(load.source, "mock");
  assert.equal(load.degraded, true);
  assert.equal(load.slots.length, 3);
});
