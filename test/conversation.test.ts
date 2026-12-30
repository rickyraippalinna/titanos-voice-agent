import assert from "node:assert/strict";
import test from "node:test";
import { applyExtraction, noteInterrupt } from "../src/conversation/machine.js";
import { Receptionist, scriptedUnderstander, type Understander } from "../src/conversation/receptionist.js";
import { initialState } from "../src/conversation/types.js";
import { makeSlot, type SlotLoad, type SlotProvider } from "../src/slots.js";

const offered = [
  makeSlot("2026-01-08T08:00:00.000Z"),
  makeSlot("2026-01-08T12:00:00.000Z"),
  makeSlot("2026-01-08T15:00:00.000Z"),
];

function provider(load: SlotLoad): SlotProvider {
  return { async load() { return load; } };
}

function scripted(load: SlotLoad = { slots: offered, source: "mock", degraded: false }): Receptionist {
  return new Receptionist(provider(load), undefined, () => new Date("2026-01-07T07:00:00.000Z"));
}

test("collects name, issue, address and urgency, then offers example slots", async () => {
  const receptionist = scripted();
  const name = await receptionist.takeUtterance("Jag heter Anna Lindberg");
  assert.equal(name.state.intake.name, "Anna Lindberg");
  assert.equal(name.state.phase, "awaiting_issue");
  assert.match(name.say, /Anna/);
  assert.match(name.say, /hänt/);

  const issue = await receptionist.takeUtterance("Det läcker under diskbänken");
  assert.equal(issue.state.intake.issue, "Det läcker under diskbänken");
  assert.equal(issue.state.phase, "awaiting_address");
  assert.equal(issue.state.intake.urgency, undefined);

  const address = await receptionist.takeUtterance("Storgatan 12 i Stockholm");
  assert.equal(address.state.intake.address, "Storgatan 12 i Stockholm");
  assert.equal(address.state.phase, "awaiting_urgency");

  const urgent = await receptionist.takeUtterance("Det sprutar vatten, det är akut");
  assert.equal(urgent.state.intake.urgency, "emergency");
  assert.equal(urgent.state.intake.issue, "Det läcker under diskbänken");
  assert.equal(urgent.state.phase, "offering_slots");
  assert.equal(urgent.state.slotSource, "mock");
  assert.match(urgent.say, /exempel-tider/);
  assert.match(urgent.say, /huvudkranen/);
  assert.match(urgent.say, /09:00/);
  assert.match(urgent.say, /13:00/);
  assert.match(urgent.say, /16:00/);
  assert.equal(urgent.effects.some((effect) => effect.type === "send_sms"), false);
});

test("confirms a chosen slot before sending one SMS, and does not send a second", async () => {
  const receptionist = scripted();
  await receptionist.takeUtterance("Anna Lindberg");
  await receptionist.takeUtterance("Det läcker under diskbänken");
  await receptionist.takeUtterance("Storgatan 12 i Stockholm");
  await receptionist.takeUtterance("Det är akut");

  const picked = await receptionist.takeUtterance("Den första");
  assert.equal(picked.state.phase, "confirming_slot");
  assert.equal(picked.state.intake.slotStart, offered[0]?.start);
  assert.match(picked.say, /09:00/);
  assert.match(picked.say, /Ska jag skicka/);
  assert.equal(picked.state.smsSent, false);

  const yes = await receptionist.takeUtterance("Ja tack");
  assert.equal(yes.state.phase, "completed");
  assert.equal(yes.state.smsSent, true);
  assert.equal(yes.effects.filter((effect) => effect.type === "send_sms").length, 1);
  assert.ok(yes.effects.some((effect) => effect.type === "end_call" && effect.reason === "summary-sent"));
  assert.match(yes.say, /påhittat/);

  const again = await receptionist.takeUtterance("ja");
  assert.equal(again.effects.length, 0);
  assert.equal(again.state.smsSent, true);
  assert.match(again.say, /redan avslutat/);
});

test("a rejected time returns to the offer and clears the selection", async () => {
  const receptionist = scripted();
  await receptionist.takeUtterance("Anna Lindberg");
  await receptionist.takeUtterance("Det läcker under diskbänken");
  await receptionist.takeUtterance("Storgatan 12");
  await receptionist.takeUtterance("brådskande");
  await receptionist.takeUtterance("klockan 13");
  assert.equal(receptionist.state.intake.slotStart, offered[1]?.start);

  const no = await receptionist.takeUtterance("nej");
  assert.equal(no.state.phase, "offering_slots");
  assert.equal(no.state.intake.slotStart, undefined);
  assert.equal(no.state.smsSent, false);
  assert.match(no.say, /13:00/);
});

test("one utterance can fill the intake and switch to English", async () => {
  const receptionist = scripted();
  const turn = await receptionist.takeUtterance(
    "Can we speak English? My name is Anna Berg, the kitchen sink is leaking, King Street 12, and it is urgent",
  );
  assert.equal(turn.state.language, "en");
  assert.equal(turn.state.intake.name, "Anna Berg");
  assert.match(turn.state.intake.issue ?? "", /leaking/);
  assert.match(turn.state.intake.address ?? "", /King Street 12/);
  assert.equal(turn.state.intake.urgency, "urgent");
  assert.equal(turn.state.phase, "offering_slots");
  assert.ok(turn.effects.some((effect) => effect.type === "switch_language" && effect.language === "en"));
  assert.match(turn.say, /example times/);
  assert.match(turn.say, /One:/);
});

test("interrupt remembers the heard fragment and the next turn continues the same phase", async () => {
  const receptionist = scripted();
  const before = receptionist.state.phase;
  receptionist.interrupt("Vem ringer");
  assert.equal(receptionist.state.phase, before);
  assert.equal(receptionist.state.heardBeforeInterrupt, "Vem ringer");
  assert.equal(receptionist.state.intake.name, undefined);

  const next = await receptionist.takeUtterance("Hej");
  assert.equal(next.state.phase, "awaiting_name");
  assert.equal(next.state.heardBeforeInterrupt, undefined);
  assert.match(next.say, /Vem ringer/);
});

test("hangup ends the call without an SMS", async () => {
  const state = initialState();
  const result = applyExtraction(state, { name: "Bo", hangUp: true });
  assert.equal(state.phase, "awaiting_name");
  assert.equal(result.state.phase, "completed");
  assert.equal(result.state.smsSent, false);
  assert.equal(result.state.intake.name, "Bo");
  assert.ok(result.effects.some((effect) => effect.type === "end_call" && effect.reason === "caller-ended"));
  assert.match(result.say, /utan att skicka/);
});

test("an empty calendar offers to text the link and still sends one summary", async () => {
  const receptionist = scripted({ slots: [], source: "cal.com", degraded: false });
  await receptionist.takeUtterance("Anna Lindberg");
  await receptionist.takeUtterance("Det läcker under diskbänken");
  await receptionist.takeUtterance("Storgatan 12");
  const offer = await receptionist.takeUtterance("ingen brådska");
  assert.equal(offer.state.intake.urgency, "low");
  assert.equal(offer.state.phase, "confirming_slot");
  assert.match(offer.say, /inga lediga tider/);

  const yes = await receptionist.takeUtterance("ja");
  assert.equal(yes.state.smsSent, true);
  assert.equal(yes.state.intake.slotStart, undefined);
});

test("inte akut is low priority and does not count as an emergency", async () => {
  const receptionist = scripted();
  await receptionist.takeUtterance("Anna Lindberg");
  await receptionist.takeUtterance("Det läcker under diskbänken");
  await receptionist.takeUtterance("Storgatan 12 i Stockholm");
  const turn = await receptionist.takeUtterance("inte akut");
  assert.equal(turn.state.intake.urgency, "low");
  assert.equal(turn.state.phase, "offering_slots");
  assert.doesNotMatch(turn.say, /huvudkranen/);
  assert.match(turn.say, /exempel-tider/);
});

test("negated urgencies and explicit low choices do not escalate to emergency or urgent", async () => {
  for (const phrase of [
    "inte så akut",
    "inte jätteakut",
    "det är inte bråttom",
    "inte så bråttom",
    "not urgent",
    "not very urgent",
    "not an emergency",
    "låg",
    "low",
  ]) {
    const receptionist = scripted();
    await receptionist.takeUtterance("Anna Lindberg");
    await receptionist.takeUtterance("Det läcker under diskbänken");
    await receptionist.takeUtterance("Storgatan 12 i Stockholm");
    const turn = await receptionist.takeUtterance(phrase);
    assert.equal(turn.state.intake.urgency, "low", `expected low for "${phrase}"`);
    assert.doesNotMatch(turn.say, /huvudkranen|main valve/);
  }

  const mixed = scripted();
  await mixed.takeUtterance("Anna Lindberg");
  await mixed.takeUtterance("Det läcker under diskbänken");
  await mixed.takeUtterance("Storgatan 12");
  const urgent = await mixed.takeUtterance("det är inte akut men brådskande");
  assert.equal(urgent.state.intake.urgency, "urgent");
});

test("street names starting with Swedish letters Å, Ä, Ö keep their first letter", async () => {
  const receptionist = scripted();
  const turn = await receptionist.takeUtterance(
    "Jag heter Anna, det läcker på Åsgatan 5 i Malmö och det är inte så bråttom",
  );
  assert.equal(turn.state.intake.address, "Åsgatan 5 i Malmö");

  const second = scripted();
  const turn2 = await second.takeUtterance("Ängsvägen 4, det läcker under diskhon");
  assert.equal(turn2.state.intake.address, "Ängsvägen 4");
});

test("addresses with spaced house suffixes and unprefixed cities are preserved", async () => {
  for (const [input, expected] of [
    ["Storgatan 12 B i Stockholm", "Storgatan 12 B i Stockholm"],
    ["Storgatan 12B i Stockholm", "Storgatan 12B i Stockholm"],
    ["Storgatan 12 Stockholm", "Storgatan 12 Stockholm"],
    ["Storgatan 12 B Stockholm", "Storgatan 12 B Stockholm"],
    ["Storgatan 12 B, 111 22 Stockholm", "Storgatan 12 B, 111 22 Stockholm"],
    ["Åsgatan 5 A Malmö", "Åsgatan 5 A Malmö"],
    ["Storgatan 12 i Västra Frölunda", "Storgatan 12 i Västra Frölunda"],
  ] as const) {
    const receptionist = scripted();
    await receptionist.takeUtterance("Anna Lindberg");
    await receptionist.takeUtterance("Det läcker under diskbänken");
    const turn = await receptionist.takeUtterance(input);
    assert.equal(turn.state.intake.address, expected, `expected "${expected}" for "${input}"`);
  }
});

test("urgency expressions after a house number are not taken as a city", async () => {
  for (const [input, address, urgency] of [
    ["Det läcker på Storgatan 12 idag", "Storgatan 12", "urgent"],
    ["There is a leak at Main street 12 today", "Main street 12", "urgent"],
    ["Det läcker på Storgatan 12 B idag", "Storgatan 12 B", "urgent"],
    ["Det läcker på Storgatan 12 i Stockholm idag", "Storgatan 12 i Stockholm", "urgent"],
    ["Det läcker på Storgatan 12 Stockholm idag", "Storgatan 12 Stockholm", "urgent"],
    ["Det läcker på Storgatan 12 så fort som möjligt", "Storgatan 12", "urgent"],
    ["There is a leak at Main street 12 as soon as possible", "Main street 12", "urgent"],
    ["Det läcker på Storgatan 12 ingen brådska", "Storgatan 12", "low"],
    ["Det läcker på Storgatan 12 när det passar", "Storgatan 12", "low"],
    ["There is a leak at Main street 12 no rush", "Main street 12", "low"],
    ["Det är läckage på Storgatan 12 vatten överallt", "Storgatan 12", "emergency"],
    ["Det är stopp på Storgatan 12 översvämning", "Storgatan 12", "emergency"],
  ] as const) {
    const turn = await scripted().takeUtterance(input);
    assert.equal(turn.state.intake.address, address, `address for "${input}"`);
    assert.equal(turn.state.intake.urgency, urgency, `urgency for "${input}"`);
  }
});

test("a cancelled confirmation does not complete the call or mark the SMS sent", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let cancel = false;
  const understand: Understander = async (utterance, state) => {
    if (utterance === "Ja tack") await gate;
    return scriptedUnderstander(utterance, state);
  };
  const receptionist = new Receptionist(
    provider({ slots: offered, source: "mock", degraded: false }),
    understand,
    () => new Date("2026-01-07T07:00:00.000Z"),
  );
  await receptionist.takeUtterance("Anna Lindberg");
  await receptionist.takeUtterance("Det läcker under diskbänken");
  await receptionist.takeUtterance("Storgatan 12");
  await receptionist.takeUtterance("vanlig");
  await receptionist.takeUtterance("Den första");
  assert.equal(receptionist.state.phase, "confirming_slot");
  assert.equal(receptionist.state.smsSent, false);

  const pending = receptionist.takeUtterance("Ja tack", { isCancelled: () => cancel });
  await new Promise((resolve) => setImmediate(resolve));
  cancel = true;
  receptionist.interrupt("vänta");
  release();
  const result = await pending;

  assert.equal(result.effects.length, 0);
  assert.equal(receptionist.state.phase, "confirming_slot");
  assert.equal(receptionist.state.smsSent, false);
  assert.equal(receptionist.state.intake.slotStart, offered[0]?.start);
  assert.equal(receptionist.state.heardBeforeInterrupt, "vänta");
});

test("noteInterrupt leaves the intake untouched", () => {
  const state = { ...initialState(), intake: { name: "Ada" } };
  const next = noteInterrupt(state, "  hej  ");
  assert.equal(state.heardBeforeInterrupt, undefined);
  assert.equal(next.intake.name, "Ada");
  assert.equal(next.heardBeforeInterrupt, "hej");
  assert.deepEqual(noteInterrupt(state, "   "), state);
});
