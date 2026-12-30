import { parseSlotChoice } from "../slots.js";
import type { ConversationState, Extraction, Urgency } from "./types.js";

const HANGUP =
  /^(hej då|hejdå|adjö|goodbye|good bye|bye|hang up|lägg på|lagg pa|avsluta|avsluta samtalet)$/i;
const YES =
  /^(ja+|japp|yes|yeah|yep|ok|okay|okej|stämmer|stammer|korrekt|gör det|gor det|skicka|ja tack|ja skicka|yes please|that works|perfekt|sure)$/i;
const NO = /^(nej|no|nope|inte den|en annan|ingen av dem)$/i;
const NAME_INTRO =
  /(?:^|\b)(?:jag heter|mitt namn är|mitt namn ar|my name is|i am|i'm|this is)\s+([A-Za-zÅÄÖåäö][A-Za-zÅÄÖåäö'’-]*(?:\s+[A-Za-zÅÄÖåäö][A-Za-zÅÄÖåäö'’-]*){0,2})/i;
const ADDRESS_LABELED = /(?:adressen är|adressen ar|address is|jag bor på|jag bor pa|bor på|bor pa|på adressen)\s+(.+)/i;
const CITY_STOP =
  "(?:och|and|det|men|the|it|som|att|är|ar|is|med|with|för|for|på|pa|vid|har|eller|or|där|dar|här|inte|not|(?:jätte)?akut|(?:jätte)?bråttom|brattom|brådskande|bradskande|urgent|emergency|idag|today|ikväll|tonight|imorgon|tomorrow|nu|now|genast|snarast|omgående|immediately|asap|så|sa|as|när|nar|when|ingen|no|låg|lag|low|vanlig|normal|översväm[a-zåäö]*|oversvam[a-z]*|forsar|sprutar|läcker|lacker|burst|flood[a-z]*|leaking|vatten|water|tack|please|jag|vi|we|my|there|this)";
const STREET = new RegExp(
  `(?<![A-Za-zÅÄÖåäö0-9_])((?:[A-Za-zÅÄÖåäö]+(?:gatan|vägen|vagen|gränd|grand|torg|street|road|väg)|[A-Za-zÅÄÖåäö]+\\s+(?:street|road|gata|väg|vagen))\\s+\\d+(?:[A-Za-zÅÄÖåäö](?![A-Za-zÅÄÖåäö0-9_])|\\s+(?!(?:i|in)(?![A-Za-zÅÄÖåäö0-9_]))[A-Za-zÅÄÖåäö](?![A-Za-zÅÄÖåäö0-9_]))?(?:\\s*,?\\s*(?:i|in)\\s+(?!${CITY_STOP}(?![A-Za-zÅÄÖåäö0-9_]))[A-Za-zÅÄÖåäö]+(?:\\s+(?!${CITY_STOP}(?![A-Za-zÅÄÖåäö0-9_]))[A-Za-zÅÄÖåäö]+)?|(?:\\s*,\\s*|\\s+)(?:\\d{3}\\s?\\d{2}\\s+)?(?!${CITY_STOP}(?![A-Za-zÅÄÖåäö0-9_]))[A-Za-zÅÄÖåäö]+)?)`,
  "i",
);
const EMERGENCY = /akut|översväm|oversvam|forsar|sprutar|\bburst\b|\bflood|\bemergency\b|vatten överallt|vatten overallt/i;
const URGENT = /bråttom|brattom|brådskande|bradskande|\burgent\b|så fort som möjligt|sa fort som mojligt|as soon as possible|\bidag\b|\btoday\b/i;
const LOW = /ingen brådska|ingen bradska|när det passar|nar det passar|no rush|low priority|låg prioritet|lag prioritet/i;
const LOW_WORD = /(?<![A-Za-zÅÄÖåäö0-9_])(?:låg|lag|low)(?![A-Za-zÅÄÖåäö0-9_])/i;
const NEGATED_EMERGENCY =
  /(?<![A-Za-zÅÄÖåäö0-9_])(?:inte\s+(?:så\s+|sa\s+|särskilt\s+|sarskilt\s+|direkt\s+|alls\s+)?(?:jätte)?akut|not\s+(?:an?\s+)?(?:really\s+|very\s+|so\s+|that\s+)?emergency)(?![A-Za-zÅÄÖåäö0-9_])/gi;
const NEGATED_URGENT =
  /(?<![A-Za-zÅÄÖåäö0-9_])(?:inte\s+(?:så\s+|sa\s+|särskilt\s+|sarskilt\s+|direkt\s+|alls\s+)?(?:jätte)?(?:bråttom|brattom|brådskande|bradskande)|not\s+(?:really\s+|very\s+|so\s+|that\s+)?urgent)(?![A-Za-zÅÄÖåäö0-9_])/gi;
const ENGLISH = /på engelska|pa engelska|\bin english\b|speak english|switch to english/i;
const SWEDISH = /på svenska|pa svenska|\bin swedish\b|speak swedish|prata svenska/i;
const ISSUE = /läck|lack|diskho|diskbänk|diskbank|avlopp|toalett|kran|rör|ror|stopp|vask|leak|sink|drain|toilet|pipe|clog|faucet|element/i;
const NAME_STOP = /^(ja|nej|hej|hello|hi|ok|okay|tack|akut|english|svenska|hejdå|hej då)$/i;

function compact(utterance: string): string {
  return utterance
    .trim()
    .replace(/[,!?.]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tidy(value: string, max = 300): string {
  return value.replace(/\s+/g, " ").replace(/^[,.\s]+|[,.\s]+$/g, "").slice(0, max);
}

function tidyName(raw: string): string {
  const words = raw
    .split(/\s+/)
    .map((word) => word.replace(/^[,.]+|[,.]+$/g, ""))
    .filter((word) => word && !/^(och|and|men|att)$/i.test(word));
  return words.slice(0, 3).join(" ");
}

function looksLikeName(candidate: string): boolean {
  const words = candidate.split(/\s+/).filter(Boolean);
  if (words.length < 1 || words.length > 3) return false;
  if (words.some((word) => NAME_STOP.test(word) || /\d/.test(word))) return false;
  if (ISSUE.test(candidate) || STREET.test(candidate) || ENGLISH.test(candidate) || SWEDISH.test(candidate)) {
    return false;
  }
  return words.every((word) => /^[A-Za-zÅÄÖåäö][A-Za-zÅÄÖåäö'’-]*$/.test(word));
}

function isLanguageOnly(text: string): boolean {
  if (!ENGLISH.test(text) && !SWEDISH.test(text)) return false;
  const stripped = text
    .replace(ENGLISH, " ")
    .replace(SWEDISH, " ")
    .replace(/[?.!,]/g, " ")
    .replace(/\b(can|we|please|kan|vi|prata)\b/gi, " ")
    .trim();
  return stripped.length < 3;
}

function urgencyFrom(text: string, phase: ConversationState["phase"]): Urgency | undefined {
  const stripped = text.replace(NEGATED_EMERGENCY, " ").replace(NEGATED_URGENT, " ");
  const hadNegation = stripped !== text;
  if (EMERGENCY.test(stripped)) return "emergency";
  if (URGENT.test(stripped)) return "urgent";
  if (hadNegation || LOW.test(stripped)) return "low";
  if (phase === "awaiting_urgency" && LOW_WORD.test(stripped)) return "low";
  if (phase === "awaiting_urgency" && !isLanguageOnly(text) && !HANGUP.test(compact(text))) return "normal";
  return undefined;
}

function issueClause(text: string): string | undefined {
  const clauses = text.split(/,|\soch\s|\sand\s/i).map((clause) => clause.trim()).filter(Boolean);
  const match = clauses.find((clause) => ISSUE.test(clause));
  return match ? tidy(match) : undefined;
}

/** Rule-based understanding used by the simulator and as the live fallback. */
export function extractUtterance(utterance: string, state: ConversationState): Extraction {
  const text = utterance.trim().replace(/\s+/g, " ");
  const extraction: Extraction = {};
  if (!text) return extraction;

  const normalized = compact(text);
  const wantsEnglish = ENGLISH.test(text);
  const wantsSwedish = SWEDISH.test(text);
  if (wantsEnglish && wantsSwedish) {
    const lower = text.toLowerCase();
    extraction.language = lower.lastIndexOf("svensk") > lower.lastIndexOf("english") ? "sv" : "en";
  } else if (wantsEnglish) {
    extraction.language = "en";
  } else if (wantsSwedish) {
    extraction.language = "sv";
  }

  if (HANGUP.test(normalized)) {
    extraction.hangUp = true;
    return extraction;
  }

  const urgency = urgencyFrom(text, state.phase);
  if (urgency) extraction.urgency = urgency;

  const nameMatch = text.match(NAME_INTRO);
  if (nameMatch?.[1]) {
    extraction.name = tidyName(nameMatch[1]);
  } else if (state.phase === "awaiting_name") {
    const candidate = tidy(text.split(/,|\soch\s|\sand\s/i)[0] ?? "");
    if (looksLikeName(candidate)) extraction.name = tidyName(candidate);
  }

  const labeledAddress = text.match(ADDRESS_LABELED);
  const street = text.match(STREET);
  if (labeledAddress?.[1]) {
    extraction.address = tidy(labeledAddress[1]);
  } else if (street?.[1]) {
    extraction.address = tidy(street[1]);
  } else if (
    state.phase === "awaiting_address" &&
    !extraction.urgency &&
    !isLanguageOnly(text) &&
    text.length > 4
  ) {
    extraction.address = tidy(text);
  }

  if (state.phase === "awaiting_issue" && !isLanguageOnly(text)) {
    const withoutName = extraction.name ? text.replace(NAME_INTRO, " ") : text;
    extraction.issue = tidy(withoutName);
  } else if (!state.intake.issue) {
    const clause = issueClause(text);
    if (clause) extraction.issue = clause;
  }

  if (state.phase === "offering_slots" || state.phase === "confirming_slot") {
    const slotIndex = parseSlotChoice(text, state.slots);
    if (slotIndex !== undefined) extraction.slotIndex = slotIndex;
  }

  if (state.phase === "confirming_slot" && YES.test(normalized)) extraction.confirmed = true;
  if (
    (state.phase === "confirming_slot" || state.phase === "offering_slots") &&
    NO.test(normalized) &&
    extraction.slotIndex === undefined
  ) {
    extraction.declined = true;
  }

  return extraction;
}
