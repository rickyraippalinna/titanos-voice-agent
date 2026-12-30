import { COMPANY } from "./company.js";
import type { Language } from "./conversation/types.js";

export interface Slot {
  start: string;
  labelSv: string;
  labelEn: string;
}

export type SlotSource = "mock" | "cal.com";

export interface SlotLoad {
  slots: Slot[];
  source: SlotSource;
  degraded: boolean;
}

export interface SlotProvider {
  load(now: Date): Promise<SlotLoad>;
}

const WEEKDAYS: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const OFFER_HOURS = [9, 13, 16];
const LEAD_MS = 2 * 60 * 60 * 1000;

export function slotLabel(iso: string, language: Language, timeZone: string = COMPANY.timeZone): string {
  const date = new Date(iso);
  const parts = new Intl.DateTimeFormat(language === "sv" ? "sv-SE" : "en-GB", {
    timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  const hour = get("hour").padStart(2, "0");
  const minute = get("minute").padStart(2, "0");
  if (language === "sv") {
    return `${get("weekday")} den ${get("day")} ${get("month")} klockan ${hour}:${minute}`;
  }
  return `${get("weekday")} ${get("day")} ${get("month")} at ${hour}:${minute}`;
}

export function makeSlot(iso: string, timeZone: string = COMPANY.timeZone): Slot {
  return {
    start: new Date(iso).toISOString(),
    labelSv: slotLabel(iso, "sv", timeZone),
    labelEn: slotLabel(iso, "en", timeZone),
  };
}

function timeZoneOffsetMs(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value ?? "0");
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - date.getTime();
}

export function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const guess = new Date(Date.UTC(year, month - 1, day, hour, minute, 0));
  const offset = timeZoneOffsetMs(guess, timeZone);
  const instant = new Date(guess.getTime() - offset);
  const offset2 = timeZoneOffsetMs(instant, timeZone);
  return new Date(guess.getTime() - offset2);
}

function zonedYmd(date: Date, timeZone: string): { year: number; month: number; day: number; weekday: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    weekday: WEEKDAYS[get("weekday")] ?? 0,
  };
}

export function stockholmHour(iso: string, timeZone: string = COMPANY.timeZone): number {
  const hour = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));
  return Number(hour);
}

/** Example times used when Cal.com is not configured or the request fails. */
export function mockSlots(now: Date, count = 3, timeZone: string = COMPANY.timeZone): Slot[] {
  const slots: Slot[] = [];
  const start = zonedYmd(now, timeZone);
  for (let dayOffset = 0; dayOffset < 21 && slots.length < count; dayOffset += 1) {
    const noon = zonedTimeToUtc(start.year, start.month, start.day + dayOffset, 12, 0, timeZone);
    const ymd = zonedYmd(noon, timeZone);
    if (ymd.weekday === 0 || ymd.weekday === 6) continue;
    for (const hour of OFFER_HOURS) {
      const instant = zonedTimeToUtc(ymd.year, ymd.month, ymd.day, hour, 0, timeZone);
      if (instant.getTime() < now.getTime() + LEAD_MS) continue;
      slots.push(makeSlot(instant.toISOString(), timeZone));
      if (slots.length === count) break;
    }
  }
  return slots;
}

interface CalSlotRow {
  start?: string;
}

function rowStart(row: unknown): string | undefined {
  if (typeof row === "string") return row;
  if (row && typeof row === "object" && "start" in row) {
    const start = (row as CalSlotRow).start;
    return typeof start === "string" ? start : undefined;
  }
  return undefined;
}

/**
 * Parse a Cal.com API v2 slots payload.
 * Accepts `{ data: { "YYYY-MM-DD": [{ start }] } }` and the older string-array shape.
 */
export function parseCalSlots(
  body: unknown,
  options?: { timeZone?: string; limit?: number; now?: Date },
): Slot[] {
  const timeZone = options?.timeZone ?? COMPANY.timeZone;
  const limit = options?.limit ?? 3;
  const nowMs = options?.now?.getTime() ?? Date.now();
  if (!body || typeof body !== "object" || !("data" in body)) return [];
  const data = (body as { data?: unknown }).data;
  if (!data || typeof data !== "object") return [];

  const collected: Slot[] = [];
  for (const rows of Object.values(data as Record<string, unknown>)) {
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      const start = rowStart(row);
      if (!start) continue;
      const instant = new Date(start);
      if (Number.isNaN(instant.getTime()) || instant.getTime() <= nowMs) continue;
      collected.push(makeSlot(instant.toISOString(), timeZone));
    }
  }

  collected.sort((a, b) => a.start.localeCompare(b.start));
  const unique: Slot[] = [];
  for (const slot of collected) {
    if (unique.some((existing) => existing.start === slot.start)) continue;
    unique.push(slot);
    if (unique.length === limit) break;
  }
  return unique;
}

const FIRST =
  /(?<![A-Za-zÅÄÖåäö0-9_])(första|forsta|first|ettan|nummer ett|number one)(?![A-Za-zÅÄÖåäö0-9_])|(?:^|\s)1(?:\s|$|[.!?])/i;
const SECOND =
  /(?<![A-Za-zÅÄÖåäö0-9_])(andra|second|tvåan|tvaan|nummer två|nummer tva|number two)(?![A-Za-zÅÄÖåäö0-9_])|(?:^|\s)2(?:\s|$|[.!?])/i;
const THIRD =
  /(?<![A-Za-zÅÄÖåäö0-9_])(tredje|third|trean|nummer tre|number three)(?![A-Za-zÅÄÖåäö0-9_])|(?:^|\s)3(?:\s|$|[.!?])/i;

function matchHour(utterance: string): number | undefined {
  const clock = utterance.match(/klockan\s+(\d{1,2})|kl\.?\s*(\d{1,2})|\bat\s+(\d{1,2})(?::(\d{2}))?\b|\b(\d{1,2}):(\d{2})\b/i);
  if (!clock) return undefined;
  const hour = Number(clock[1] || clock[2] || clock[3] || clock[5]);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return undefined;
  return hour;
}

const BARE_SLOT: Readonly<Record<string, number>> = {
  ett: 0,
  one: 0,
  två: 1,
  tva: 1,
  two: 1,
  tre: 2,
  three: 2,
};

/** "ett" / "one" as the whole answer. Longer phrases stay on the ordinal patterns. */
function bareSlotIndex(utterance: string): number | undefined {
  const normalized = utterance
    .trim()
    .toLowerCase()
    .replace(/[.!?,]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return BARE_SLOT[normalized];
}

/** Map a caller's words onto one of the offered slots. */
export function parseSlotChoice(utterance: string, slots: Slot[]): number | undefined {
  if (slots.length === 0) return undefined;
  const text = utterance.trim();
  if (!text) return undefined;
  const bare = bareSlotIndex(text);
  if (bare !== undefined && slots[bare]) return bare;
  if (FIRST.test(text) && slots[0]) return 0;
  if (SECOND.test(text) && slots[1]) return 1;
  if (THIRD.test(text) && slots[2]) return 2;
  const hour = matchHour(text);
  if (hour === undefined) return undefined;
  const index = slots.findIndex((slot) => stockholmHour(slot.start) === hour);
  return index >= 0 ? index : undefined;
}

export function speakSlots(slots: Slot[], language: Language): string {
  const ordinals = language === "sv" ? ["Ett", "Två", "Tre", "Fyra"] : ["One", "Two", "Three", "Four"];
  return slots
    .map((slot, index) => {
      const label = language === "sv" ? slot.labelSv : slot.labelEn;
      return `${ordinals[index] ?? String(index + 1)}: ${label}.`;
    })
    .join(" ");
}

export const DEFAULT_CALCOM_TIMEOUT_MS = 4_000;

export interface CalSlotQuery {
  apiKey: string;
  username: string;
  eventSlug: string;
  now: Date;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export async function fetchCalSlots(query: CalSlotQuery): Promise<Slot[]> {
  const fetchImpl = query.fetchImpl ?? fetch;
  const timeoutMs = query.timeoutMs ?? DEFAULT_CALCOM_TIMEOUT_MS;
  const start = query.now.toISOString().slice(0, 10);
  const endDate = new Date(query.now.getTime() + 7 * 24 * 60 * 60 * 1000);
  const end = endDate.toISOString().slice(0, 10);
  const url = new URL("https://api.cal.com/v2/slots");
  url.searchParams.set("username", query.username);
  url.searchParams.set("eventTypeSlug", query.eventSlug);
  url.searchParams.set("start", start);
  url.searchParams.set("end", end);
  url.searchParams.set("timeZone", COMPANY.timeZone);

  const response = await fetchImpl(url, {
    headers: {
      Authorization: `Bearer ${query.apiKey}`,
      "cal-api-version": "2024-09-04",
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new Error(`Cal.com slots request failed with HTTP ${response.status}`);
  }
  return parseCalSlots(await response.json(), { now: query.now, limit: 3 });
}

export interface SlotProviderOptions {
  apiKey?: string;
  username?: string;
  eventSlug?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function createSlotProvider(options: SlotProviderOptions = {}): SlotProvider {
  return {
    async load(now: Date): Promise<SlotLoad> {
      if (!options.apiKey || !options.username || !options.eventSlug) {
        return { slots: mockSlots(now), source: "mock", degraded: false };
      }
      try {
        const slots = await fetchCalSlots({
          apiKey: options.apiKey,
          username: options.username,
          eventSlug: options.eventSlug,
          now,
          fetchImpl: options.fetchImpl,
          timeoutMs: options.timeoutMs,
        });
        return { slots, source: "cal.com", degraded: false };
      } catch (error) {
        const message = error instanceof Error ? error.message : "Cal.com request failed";
        console.error(`Cal.com availability failed (${message}). Using example times.`);
        return { slots: mockSlots(now), source: "mock", degraded: true };
      }
    },
  };
}
