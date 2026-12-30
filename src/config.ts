import { EXAMPLE_BOOKING_URL } from "./company.js";

/** Cheapest current flagship on the OpenAI models page: chat completions and structured outputs. */
export const DEFAULT_OPENAI_MODEL = "gpt-6-luna";

export interface AppConfig {
  port: number;
  nodeEnv: string;
  publicUrl?: string;
  twilioAccountSid?: string;
  twilioAuthToken?: string;
  twilioPhoneNumber?: string;
  openAiApiKey?: string;
  openAiModel: string;
  bookingUrl: string;
  calcomApiKey?: string;
  calcomUsername?: string;
  calcomEventSlug?: string;
  /** When true, /twiml and /relay reject requests without a valid Twilio signature. */
  requireTwilioSignature: boolean;
}

function blankToUndefined(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

export function loadConfig(env: NodeJS.ProcessEnv): AppConfig {
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535");
  }

  const nodeEnv = env.NODE_ENV ?? "development";
  const publicUrl = blankToUndefined(env.PUBLIC_URL || env.RENDER_EXTERNAL_URL)?.replace(/\/$/, "");
  const twilioAuthToken = blankToUndefined(env.TWILIO_AUTH_TOKEN);

  if (nodeEnv === "production" && !twilioAuthToken) {
    throw new Error("TWILIO_AUTH_TOKEN is required when NODE_ENV is production");
  }

  return {
    port,
    nodeEnv,
    publicUrl,
    twilioAccountSid: blankToUndefined(env.TWILIO_ACCOUNT_SID),
    twilioAuthToken,
    twilioPhoneNumber: blankToUndefined(env.TWILIO_PHONE_NUMBER),
    openAiApiKey: blankToUndefined(env.OPENAI_API_KEY),
    openAiModel: blankToUndefined(env.OPENAI_MODEL) ?? DEFAULT_OPENAI_MODEL,
    bookingUrl: resolveBookingUrl(env.CALCOM_BOOKING_URL),
    calcomApiKey: blankToUndefined(env.CALCOM_API_KEY),
    calcomUsername: blankToUndefined(env.CALCOM_USERNAME),
    calcomEventSlug: blankToUndefined(env.CALCOM_EVENT_SLUG),
    requireTwilioSignature: Boolean(twilioAuthToken),
  };
}

export function resolveBookingUrl(value: string | undefined): string {
  const trimmed = value?.trim();
  if (!trimmed) return EXAMPLE_BOOKING_URL;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error("CALCOM_BOOKING_URL must be an absolute http(s) URL");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("CALCOM_BOOKING_URL must be an absolute http(s) URL");
  }
  return url.toString();
}

/** Live Cal.com slots need a key, a username, and an event slug. Otherwise the demo uses example times. */
export function calcomConfigured(config: Pick<AppConfig, "calcomApiKey" | "calcomUsername" | "calcomEventSlug">): boolean {
  return Boolean(config.calcomApiKey && config.calcomUsername && config.calcomEventSlug);
}

function firstForwarded(value: string | undefined): string | undefined {
  const first = value?.split(",")[0]?.trim();
  return first || undefined;
}

export function publicBaseFromRequest(
  config: AppConfig,
  headers: { host?: string; forwardedProto?: string; forwardedHost?: string },
): string | undefined {
  if (config.publicUrl) return config.publicUrl;
  const host = firstForwarded(headers.forwardedHost) || headers.host?.trim();
  if (!host) return undefined;
  const proto = firstForwarded(headers.forwardedProto) || "https";
  return `${proto}://${host}`;
}
