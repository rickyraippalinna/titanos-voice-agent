import assert from "node:assert/strict";
import test from "node:test";
import { initialState } from "../src/conversation/types.js";
import { createLlmUnderstander } from "../src/llm.js";

const empty = {
  language: null,
  name: null,
  issue: null,
  address: null,
  urgency: null,
  slotIndex: null,
  confirmed: null,
  declined: null,
  hangUp: null,
};

test("a failed model call falls back to the scripted extractor", async () => {
  const understand = createLlmUnderstander("test-key", "gpt-6-luna", async () => {
    throw new Error("connection refused");
  });
  const result = await understand("jag heter Anna", initialState());
  assert.equal(result.extraction.name, "Anna");
});

test("invalid model JSON falls back to the scripted extractor", async () => {
  const understand = createLlmUnderstander("test-key", "gpt-6-luna", async () => "not-json");
  const result = await understand("jag heter Bo", initialState());
  assert.equal(result.extraction.name, "Bo");
});

test("a valid model object is used and a non-string name is ignored", async () => {
  const understand = createLlmUnderstander("test-key", "gpt-6-luna", async () =>
    JSON.stringify({ ...empty, name: "Bo", issue: 12 }),
  );
  const result = await understand("detta ska inte bli namnet", initialState());
  assert.equal(result.extraction.name, "Bo");
  assert.equal(result.extraction.issue, undefined);
});

test("a stalled model call times out and falls back to the scripted extractor", async () => {
  const understand = createLlmUnderstander(
    "test-key",
    "gpt-6-luna",
    () => new Promise<string>(() => {}),
    { timeoutMs: 25 },
  );
  const result = await understand("jag heter Anna", initialState());
  assert.equal(result.extraction.name, "Anna");
});
