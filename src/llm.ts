import OpenAI from "openai";
import { extractUtterance } from "./conversation/extract.js";
import type { Understander } from "./conversation/receptionist.js";
import type { ConversationState, Extraction, Urgency } from "./conversation/types.js";

const URGENCIES: readonly Urgency[] = ["emergency", "urgent", "normal", "low"];

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    language: { anyOf: [{ type: "string", enum: ["sv", "en"] }, { type: "null" }] },
    name: { anyOf: [{ type: "string" }, { type: "null" }] },
    issue: { anyOf: [{ type: "string" }, { type: "null" }] },
    address: { anyOf: [{ type: "string" }, { type: "null" }] },
    urgency: { anyOf: [{ type: "string", enum: ["emergency", "urgent", "normal", "low"] }, { type: "null" }] },
    slotIndex: { anyOf: [{ type: "integer" }, { type: "null" }] },
    confirmed: { anyOf: [{ type: "boolean" }, { type: "null" }] },
    declined: { anyOf: [{ type: "boolean" }, { type: "null" }] },
    hangUp: { anyOf: [{ type: "boolean" }, { type: "null" }] },
  },
  required: ["language", "name", "issue", "address", "urgency", "slotIndex", "confirmed", "declined", "hangUp"],
} as const;

interface ModelExtraction {
  language: "sv" | "en" | null;
  name: string | null;
  issue: string | null;
  address: string | null;
  urgency: Urgency | null;
  slotIndex: number | null;
  confirmed: boolean | null;
  declined: boolean | null;
  hangUp: boolean | null;
}

function textField(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

function asExtraction(raw: unknown, state: ConversationState): Extraction {
  if (!raw || typeof raw !== "object") throw new Error("model response was not an object");
  const value = raw as Partial<ModelExtraction>;
  const extraction: Extraction = {};
  if (value.language === "sv" || value.language === "en") extraction.language = value.language;
  const name = textField(value.name, 80);
  const issue = textField(value.issue, 300);
  const address = textField(value.address, 300);
  if (name) extraction.name = name;
  if (issue) extraction.issue = issue;
  if (address) extraction.address = address;
  if (value.urgency && URGENCIES.includes(value.urgency)) extraction.urgency = value.urgency;
  if (
    typeof value.slotIndex === "number" &&
    Number.isInteger(value.slotIndex) &&
    value.slotIndex >= 0 &&
    value.slotIndex < state.slots.length
  ) {
    extraction.slotIndex = value.slotIndex;
  }
  if (value.confirmed === true) extraction.confirmed = true;
  if (value.declined === true) extraction.declined = true;
  if (value.hangUp === true) extraction.hangUp = true;
  return extraction;
}

function scriptedFallback(utterance: string, state: ConversationState): { extraction: Extraction } {
  try {
    return { extraction: extractUtterance(utterance, state) };
  } catch (error) {
    const message = error instanceof Error ? error.message : "scripted extractor failed";
    console.error(`Scripted extractor failed (${message}). Continuing with no new fields.`);
    return { extraction: {} };
  }
}

/** Keep voice turns responsive; fall back to the scripted extractor instead of dead air. */
export const DEFAULT_LLM_TIMEOUT_MS = 5_000;

export interface LlmUnderstanderOptions {
  timeoutMs?: number;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`model request timed out after ${timeoutMs}ms`)), timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function createLlmUnderstander(
  apiKey: string,
  model: string,
  complete?: (utterance: string, state: ConversationState) => Promise<string | null | undefined>,
  options: LlmUnderstanderOptions = {},
): Understander {
  const timeoutMs = options.timeoutMs ?? DEFAULT_LLM_TIMEOUT_MS;
  const client = complete ? undefined : new OpenAI({ apiKey, timeout: timeoutMs, maxRetries: 0 });

  return async (utterance, state) => {
    const slots = state.slots.map((slot, index) => ({
      index,
      label: state.language === "sv" ? slot.labelSv : slot.labelEn,
    }));
    try {
      const content = complete
        ? await withTimeout(complete(utterance, state), timeoutMs)
        : (
            await client!.chat.completions.create(
              {
                model,
                temperature: 0,
                // gpt-6-luna defaults to medium reasoning. Chat completions reject temperature unless effort is none,
                // and none keeps this extraction on the published low token price.
                reasoning_effort: "none",
                messages: [
                  {
                    role: "system",
                    content: [
                      "You extract fields for the receptionist at Rörkompaniet Demo AB, a fictional Swedish plumbing company.",
                      "The caller is booking nothing by talking to you. A later step texts them a link.",
                      "Default language is Swedish. Set language only when the caller asks to switch.",
                      "Copy only facts the caller actually said. Use null for anything they did not say.",
                      "slotIndex is the zero-based index of a slot they chose, or null.",
                      "confirmed is true only when they agree to the text message. declined is true when they reject the offered time or the text.",
                      "hangUp is true only when they want to end the call.",
                      `Current phase: ${state.phase}. Language: ${state.language}.`,
                      `Already known: ${JSON.stringify(state.intake)}.`,
                      `Offered slots: ${JSON.stringify(slots)}.`,
                      state.heardBeforeInterrupt
                        ? `The previous reply was interrupted. The caller only heard: ${state.heardBeforeInterrupt}`
                        : "The previous reply was not interrupted.",
                    ].join("\n"),
                  },
                  { role: "user", content: utterance },
                ],
                response_format: {
                  type: "json_schema",
                  json_schema: { name: "receptionist_turn", strict: true, schema: SCHEMA },
                },
              },
              { signal: AbortSignal.timeout(timeoutMs) },
            )
          ).choices[0]?.message.content;
      if (!content) throw new Error("empty model response");
      const parsed: unknown = JSON.parse(content);
      return { extraction: asExtraction(parsed as ModelExtraction, state) };
    } catch (error) {
      const message = error instanceof Error ? error.message : "model request failed";
      console.error(`OpenAI extraction failed (${message}). Using the scripted extractor.`);
      return scriptedFallback(utterance, state);
    }
  };
}
