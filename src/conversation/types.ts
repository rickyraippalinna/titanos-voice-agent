import type { Slot, SlotSource } from "../slots.js";

export type Language = "sv" | "en";

export type Urgency = "emergency" | "urgent" | "normal" | "low";

export type Phase =
  | "awaiting_name"
  | "awaiting_issue"
  | "awaiting_address"
  | "awaiting_urgency"
  | "offering_slots"
  | "confirming_slot"
  | "completed";

export interface Intake {
  name?: string;
  issue?: string;
  address?: string;
  urgency?: Urgency;
  /** ISO-8601 start of the slot the caller picked. */
  slotStart?: string;
}

export interface ConversationState {
  language: Language;
  phase: Phase;
  intake: Intake;
  slots: Slot[];
  slotSource: SlotSource | "unset";
  /** True when live slots were requested and the provider fell back to examples. */
  slotDegraded: boolean;
  smsSent: boolean;
  /** Portion of the previous agent line the caller heard before barging in. */
  heardBeforeInterrupt?: string;
}

export interface Extraction {
  language?: Language;
  name?: string;
  issue?: string;
  address?: string;
  urgency?: Urgency;
  /** Index into the slots offered on this call. */
  slotIndex?: number;
  confirmed?: boolean;
  declined?: boolean;
  hangUp?: boolean;
}

export type Effect =
  | { type: "switch_language"; language: Language }
  | { type: "send_sms" }
  | { type: "end_call"; reason: string };

export interface TurnResult {
  state: ConversationState;
  say: string;
  effects: Effect[];
}

export function localeTag(language: Language): "sv-SE" | "en-US" {
  return language === "sv" ? "sv-SE" : "en-US";
}

export function initialState(): ConversationState {
  return {
    language: "sv",
    phase: "awaiting_name",
    intake: {},
    slots: [],
    slotSource: "unset",
    slotDegraded: false,
    smsSent: false,
  };
}

export function intakeReady(intake: Intake): boolean {
  return Boolean(intake.name && intake.issue && intake.address && intake.urgency);
}
