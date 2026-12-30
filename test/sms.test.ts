import assert from "node:assert/strict";
import test from "node:test";
import { EXAMPLE_BOOKING_URL } from "../src/company.js";
import { formatSms, isE164 } from "../src/sms.js";

test("formats a Swedish summary with the booking link and a fictional-company line", () => {
  const body = formatSms({
    language: "sv",
    name: "Anna Lindberg",
    issue: "Det läcker under diskbänken",
    address: "Storgatan 12 i Stockholm",
    urgency: "emergency",
    slotLabel: "torsdag den 8 januari klockan 09:00",
  });
  assert.match(body, /Hej Anna!/);
  assert.match(body, /Det läcker under diskbänken/);
  assert.match(body, /Storgatan 12 i Stockholm/);
  assert.match(body, /Prioritet: Akut/);
  assert.match(body, /torsdag den 8 januari klockan 09:00/);
  assert.match(body, new RegExp(EXAMPLE_BOOKING_URL.replace(/[.]/g, "\\.")));
  assert.match(body, /Påhittat företag/);
  assert.doesNotMatch(body, /Lindberg/);
});

test("formats an English summary and clips a very long issue", () => {
  const body = formatSms({
    language: "en",
    name: "Anna Berg",
    issue: `leak ${"x".repeat(400)}`,
    address: "King Street 12",
    urgency: "low",
  });
  assert.match(body, /Hi Anna!/);
  assert.match(body, /Priority: Low/);
  assert.match(body, /Time: none selected/);
  assert.match(body, /Book it yourself: https:\/\/example\.com\/rorkompaniet-demo\/book/);
  assert.match(body, /Fictional company/);
  assert.ok(body.split("\n").find((line) => line.startsWith("Issue:"))!.length < 200);
  assert.match(body, /…/);
});

test("accepts only E.164 numbers for the summary text", () => {
  assert.equal(isE164("+46701234567"), true);
  assert.equal(isE164("0701234567"), false);
  assert.equal(isE164("client:caller"), false);
  assert.equal(isE164(undefined), false);
});
