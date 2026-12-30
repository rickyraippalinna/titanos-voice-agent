import type { Slot, SlotSource } from "../slots.js";
import { alreadyDoneLine, declinedLinkLine, hangupLine, renderTurn } from "./copy.js";
import { intakeReady, type ConversationState, type Extraction, type TurnResult } from "./types.js";

export function noteInterrupt(state: ConversationState, heard: string): ConversationState {
  const partial = heard.trim();
  if (!partial) return state;
  return { ...state, heardBeforeInterrupt: partial };
}

export function previewIntake(intake: ConversationState["intake"], extraction: Extraction): ConversationState["intake"] {
  return {
    ...intake,
    ...(extraction.name ? { name: extraction.name } : {}),
    ...(extraction.issue ? { issue: extraction.issue } : {}),
    ...(extraction.address ? { address: extraction.address } : {}),
    ...(extraction.urgency ? { urgency: extraction.urgency } : {}),
  };
}

export function markSmsUnsent(state: ConversationState): ConversationState {
  return { ...state, smsSent: false, phase: "confirming_slot" };
}

/**
 * Apply one caller turn. Speech comes from this function so the disclaimer,
 * the offered times, and the SMS confirmation cannot drift from the facts.
 */
export function applyExtraction(
  state: ConversationState,
  extraction: Extraction,
  slots: Slot[] = state.slots,
  slotSource: SlotSource | "unset" = state.slotSource,
  slotDegraded = state.slotDegraded,
): TurnResult {
  if (state.phase === "completed") {
    return {
      state: { ...state, heardBeforeInterrupt: undefined },
      say: alreadyDoneLine(state.language),
      effects: [],
    };
  }

  const effects: TurnResult["effects"] = [];
  let language = state.language;
  if (extraction.language && extraction.language !== language) {
    language = extraction.language;
    effects.push({ type: "switch_language", language });
  }

  const intake = previewIntake(state.intake, extraction);
  if (extraction.slotIndex !== undefined && slots[extraction.slotIndex]) {
    intake.slotStart = slots[extraction.slotIndex].start;
  }

  const switched = language !== state.language;
  const emergencyJustSet = intake.urgency === "emergency" && state.intake.urgency !== "emergency";
  const base: ConversationState = {
    language,
    phase: state.phase,
    intake,
    slots,
    slotSource,
    slotDegraded,
    smsSent: state.smsSent,
    heardBeforeInterrupt: undefined,
  };

  if (extraction.hangUp) {
    return {
      state: { ...base, phase: "completed" },
      say: hangupLine(language, intake.name),
      effects: [...effects, { type: "end_call", reason: "caller-ended" }],
    };
  }

  if (extraction.declined && state.phase === "confirming_slot" && !intake.slotStart && slots.length === 0) {
    return {
      state: { ...base, phase: "completed" },
      say: declinedLinkLine(language),
      effects: [...effects, { type: "end_call", reason: "caller-declined" }],
    };
  }

  if (extraction.declined && state.phase === "confirming_slot") {
    delete intake.slotStart;
  }

  const pickedThisTurn =
    extraction.slotIndex !== undefined && intake.slotStart !== undefined && intake.slotStart !== state.intake.slotStart;

  let phase: ConversationState["phase"];
  if (!intake.name) phase = "awaiting_name";
  else if (!intake.issue) phase = "awaiting_issue";
  else if (!intake.address) phase = "awaiting_address";
  else if (!intake.urgency) phase = "awaiting_urgency";
  else if (pickedThisTurn) phase = "confirming_slot";
  else if (state.phase === "confirming_slot" && extraction.declined && slots.length > 0) phase = "offering_slots";
  else if (
    state.phase === "confirming_slot" &&
    extraction.confirmed &&
    (intake.slotStart || slots.length === 0)
  ) {
    phase = "completed";
  } else if (intake.slotStart) phase = "confirming_slot";
  else if (slots.length === 0 && intakeReady(intake)) phase = "confirming_slot";
  else phase = "offering_slots";

  const sending = phase === "completed" && !state.smsSent && intakeReady(intake);
  const next: ConversationState = { ...base, intake, phase, smsSent: state.smsSent || sending };
  if (sending) {
    effects.push({ type: "send_sms" });
    effects.push({ type: "end_call", reason: "summary-sent" });
  }

  return {
    state: next,
    say: renderTurn({
      state: next,
      switched,
      emergencyJustSet,
      declinedOffer: Boolean(extraction.declined && state.phase === "offering_slots" && phase === "offering_slots"),
    }),
    effects,
  };
}
