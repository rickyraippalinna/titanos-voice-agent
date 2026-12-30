import twilio from "twilio";
import { COMPANY, EXAMPLE_BOOKING_URL } from "./company.js";
import { firstName, urgencyLabel } from "./conversation/copy.js";
import type { Language, Urgency } from "./conversation/types.js";

export interface SmsSummary {
  language: Language;
  name?: string;
  issue?: string;
  address?: string;
  urgency?: Urgency;
  slotLabel?: string;
  bookingUrl?: string;
}

const ISSUE_LIMIT = 180;

function clip(value: string | undefined, max: number): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max - 1).trimEnd()}…`;
}

/** SMS body. Swedish letters use Unicode segments, so the copy stays short. */
export function formatSms(summary: SmsSummary): string {
  const language = summary.language;
  const bookingUrl = summary.bookingUrl ?? EXAMPLE_BOOKING_URL;
  const name = firstName(summary.name);
  const issue = clip(summary.issue, ISSUE_LIMIT) ?? (language === "sv" ? "Ej angivet" : "Not given");
  const address = clip(summary.address, ISSUE_LIMIT) ?? (language === "sv" ? "Ej angiven" : "Not given");
  const urgency = summary.urgency ? urgencyLabel(summary.urgency, language) : language === "sv" ? "Ej angiven" : "Not given";
  const when = summary.slotLabel;

  if (language === "sv") {
    return [
      `${COMPANY.name} (demo, inget besök bokas)`,
      name ? `Hej ${name}!` : "Hej!",
      `Ärende: ${issue}`,
      `Adress: ${address}`,
      `Prioritet: ${urgency}`,
      when ? `Tid att titta på: ${when}` : "Tid: ingen tid vald",
      `Boka själv: ${bookingUrl}`,
      "Påhittat företag. Ingen tekniker skickas ut.",
    ].join("\n");
  }

  return [
    `${COMPANY.name} (demo, no visit is booked)`,
    name ? `Hi ${name}!` : "Hi!",
    `Issue: ${issue}`,
    `Address: ${address}`,
    `Priority: ${urgency}`,
    when ? `Time to consider: ${when}` : "Time: none selected",
    `Book it yourself: ${bookingUrl}`,
    "Fictional company. Nobody is dispatched.",
  ].join("\n");
}

export function isE164(value: string | undefined): value is string {
  return Boolean(value && /^\+[1-9]\d{7,14}$/.test(value));
}

export async function sendSummarySms(input: {
  accountSid?: string;
  authToken?: string;
  from?: string;
  to?: string;
  body: string;
}): Promise<{ sent: boolean; sid?: string; reason?: string }> {
  if (!input.accountSid || !input.authToken || !input.from) {
    return { sent: false, reason: "twilio-not-configured" };
  }
  if (!isE164(input.to)) {
    return { sent: false, reason: "caller-is-not-a-phone-number" };
  }
  if (!isE164(input.from)) {
    return { sent: false, reason: "sender-is-not-e164" };
  }

  const client = twilio(input.accountSid, input.authToken);
  const message = await client.messages.create({
    to: input.to,
    from: input.from,
    body: input.body,
  });
  return { sent: true, sid: message.sid };
}
