import { COMPANY } from "../company.js";
import { speakSlots, type Slot } from "../slots.js";
import type { ConversationState, Language, Urgency } from "./types.js";

export function welcomeGreeting(): string {
  return "Hej och välkommen till Rörkompaniet Demo AB. Det här är en demo med en påhittad rörmokare, och ingen åker ut på riktigt. Vem ringer jag med?";
}

export function firstName(name: string | undefined): string | undefined {
  const token = name?.trim().split(/\s+/)[0];
  return token || undefined;
}

export function urgencyLabel(urgency: Urgency, language: Language): string {
  const labels: Record<Urgency, Record<Language, string>> = {
    emergency: { sv: "Akut", en: "Emergency" },
    urgent: { sv: "Brådskande", en: "Urgent" },
    normal: { sv: "Vanlig", en: "Normal" },
    low: { sv: "Låg", en: "Low" },
  };
  return labels[urgency][language];
}

function slotLabel(slots: Slot[], start: string | undefined, language: Language): string | undefined {
  const slot = slots.find((item) => item.start === start);
  if (!slot) return undefined;
  return language === "sv" ? slot.labelSv : slot.labelEn;
}

function switchPrefix(language: Language, switched: boolean): string {
  if (!switched) return "";
  return language === "sv"
    ? "Självklart, vi fortsätter på svenska. "
    : "Of course, we can continue in English. ";
}

export function emergencyLine(language: Language): string {
  return language === "sv"
    ? "Om vatten forsar, stäng huvudkranen om du kan. Ingen tekniker skickas ut från den här demon. "
    : "If water is pouring in, turn off the main valve if you can. Nobody is dispatched from this demo. ";
}

function emergencyPrefix(language: Language, include: boolean): string {
  return include ? emergencyLine(language) : "";
}

export function renderTurn(input: {
  state: ConversationState;
  switched: boolean;
  emergencyJustSet: boolean;
  declinedOffer: boolean;
}): string {
  const { state, switched, emergencyJustSet, declinedOffer } = input;
  const language = state.language;
  const name = firstName(state.intake.name);
  const prefix = `${switchPrefix(language, switched)}${emergencyPrefix(language, emergencyJustSet)}`;
  const chosen = slotLabel(state.slots, state.intake.slotStart, language);

  if (state.phase === "awaiting_name") {
    return language === "sv"
      ? `${prefix}Vem ringer jag med?`
      : `${prefix}Who am I speaking with?`;
  }
  if (state.phase === "awaiting_issue") {
    return language === "sv"
      ? `${prefix}Tack${name ? `, ${name}` : ""}. Berätta kort vad som har hänt.`
      : `${prefix}Thanks${name ? `, ${name}` : ""}. Briefly, what happened?`;
  }
  if (state.phase === "awaiting_address") {
    return language === "sv"
      ? `${prefix}Vilken adress ska besöket gälla?`
      : `${prefix}What address should the visit be for?`;
  }
  if (state.phase === "awaiting_urgency") {
    return language === "sv"
      ? `${prefix}Hur bråttom är det? Säg akut om det läcker kraftigt, annars brådskande, vanlig eller låg.`
      : `${prefix}How urgent is it? Say emergency if water is pouring, otherwise urgent, normal, or low.`;
  }
  if (state.phase === "offering_slots") {
    const list = speakSlots(state.slots, language);
    if (language === "sv") {
      const intro = declinedOffer
        ? "Ingen av dem. "
        : state.slotDegraded
          ? "Kalendern svarade inte, så det här är exempel-tider. "
          : state.slotSource === "cal.com"
            ? "De här tiderna är lediga just nu. "
            : "Ingen kalender är kopplad, så det här är exempel-tider. ";
      return `${prefix}${intro}${list} Vilken ska jag ta med i sms:et? Säg ett, två eller tre.`;
    }
    const intro = declinedOffer
      ? "None of those. "
      : state.slotDegraded
        ? "The calendar did not respond, so these are example times. "
        : state.slotSource === "cal.com"
          ? "These times are open right now. "
          : "No calendar is connected, so these are example times. ";
    return `${prefix}${intro}${list} Which one should I put in the text? Say one, two, or three.`;
  }
  if (state.phase === "confirming_slot" && chosen) {
    return language === "sv"
      ? `${prefix}Då tar jag med ${chosen} i sms:et, tillsammans med bokningslänken. Jag skapar ingen bokning själv. Ska jag skicka sms:et?`
      : `${prefix}I will put ${chosen} in the text, along with the booking link. I will not create the booking myself. Should I send the text?`;
  }
  if (state.phase === "confirming_slot") {
    return language === "sv"
      ? `${prefix}Jag ser inga lediga tider de närmaste dagarna. Jag kan ändå skicka bokningslänken i ett sms. Ska jag göra det?`
      : `${prefix}I cannot see any open times in the next few days. I can still text you the booking link. Should I send it?`;
  }
  return language === "sv"
    ? `${prefix}Tack${name ? `, ${name}` : ""}. Sms:et är på väg med sammanfattningen och bokningslänken. ${COMPANY.name} är ett påhittat företag. Hej då.`
    : `${prefix}Thanks${name ? `, ${name}` : ""}. The text is on its way with the summary and the booking link. ${COMPANY.name} is a fictional company. Goodbye.`;
}

export function hangupLine(language: Language, name: string | undefined): string {
  const who = firstName(name);
  return language === "sv"
    ? `Okej${who ? `, ${who}` : ""}. Jag lägger på utan att skicka något sms. Hej då.`
    : `Okay${who ? `, ${who}` : ""}. I will hang up without sending a text. Goodbye.`;
}

export function declinedLinkLine(language: Language): string {
  return language === "sv"
    ? "Okej. Jag skickar inget sms. Hej då."
    : "Okay. I will not send a text. Goodbye.";
}

export function smsFailedLine(language: Language): string {
  return language === "sv"
    ? "Jag kunde inte skicka sms:et just nu. Säg ja om jag ska försöka igen."
    : "I could not send the text just now. Say yes if I should try again.";
}

export function alreadyDoneLine(language: Language): string {
  return language === "sv"
    ? `Samtalet är redan avslutat. Välkommen åter till ${COMPANY.name}.`
    : `This call is already finished. You are welcome to call ${COMPANY.name} again.`;
}
