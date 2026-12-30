import { WebSocket } from "ws";
import type { AppConfig } from "./config.js";
import { smsFailedLine } from "./conversation/copy.js";
import { Receptionist, type Understander } from "./conversation/receptionist.js";
import { localeTag } from "./conversation/types.js";
import { formatSms, sendSummarySms } from "./sms.js";
import { chunkSpeech } from "./speech.js";
import type { SlotProvider } from "./slots.js";

interface SetupMessage {
  type: "setup";
  sessionId?: string;
  callSid?: string;
  from?: string;
  connectionType?: string;
}

interface PromptMessage {
  type: "prompt";
  voicePrompt?: string;
  last?: boolean;
}

interface InterruptMessage {
  type: "interrupt";
  utteranceUntilInterrupt?: string;
}

interface DtmfMessage {
  type: "dtmf";
  digit?: string;
}

type Inbound = SetupMessage | PromptMessage | InterruptMessage | DtmfMessage | { type: string };

interface LiveCall {
  receptionist: Receptionist;
  from?: string;
  callSid?: string;
  generation: number;
}

const calls = new Map<string, LiveCall>();

function send(socket: WebSocket, payload: object): void {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
}

async function speak(socket: WebSocket, call: LiveCall, text: string, generation: number): Promise<void> {
  const chunks = chunkSpeech(text);
  for (let index = 0; index < chunks.length; index += 1) {
    if (generation !== call.generation) return;
    send(socket, {
      type: "text",
      token: chunks[index],
      last: index === chunks.length - 1,
      interruptible: true,
    });
    if (index < chunks.length - 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
}

async function handleUtterance(socket: WebSocket, call: LiveCall, config: AppConfig, utterance: string): Promise<void> {
  const generation = ++call.generation;
  const result = await call.receptionist.takeUtterance(utterance);
  if (generation !== call.generation) return;

  let say = result.say;
  let shouldEnd = result.effects.some((effect) => effect.type === "end_call");
  const endReason = result.effects.find((effect) => effect.type === "end_call");
  const languageSwitch = result.effects.find((effect) => effect.type === "switch_language");

  if (result.effects.some((effect) => effect.type === "send_sms")) {
    const slot = result.state.slots.find((item) => item.start === result.state.intake.slotStart);
    const body = formatSms({
      language: result.state.language,
      name: result.state.intake.name,
      issue: result.state.intake.issue,
      address: result.state.intake.address,
      urgency: result.state.intake.urgency,
      slotLabel: slot ? (result.state.language === "sv" ? slot.labelSv : slot.labelEn) : undefined,
      bookingUrl: config.bookingUrl,
    });
    try {
      const outcome = await sendSummarySms({
        accountSid: config.twilioAccountSid,
        authToken: config.twilioAuthToken,
        from: config.twilioPhoneNumber,
        to: call.from,
        body,
      });
      if (!outcome.sent) {
        console.error(`SMS was not sent (${outcome.reason ?? "unknown"}).`);
        say = smsFailedLine(result.state.language);
        shouldEnd = false;
        call.receptionist.markSmsUnsent();
      } else {
        console.log(`SMS queued ${outcome.sid} for call ${call.callSid ?? "unknown"}`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "SMS request failed";
      console.error(`SMS failed (${message}).`);
      say = smsFailedLine(result.state.language);
      shouldEnd = false;
      call.receptionist.markSmsUnsent();
    }
  }

  if (generation !== call.generation) return;
  if (languageSwitch && languageSwitch.type === "switch_language") {
    const tag = localeTag(languageSwitch.language);
    send(socket, { type: "language", ttsLanguage: tag, transcriptionLanguage: tag });
  }
  await speak(socket, call, say, generation);
  if (shouldEnd && generation === call.generation) {
    send(socket, {
      type: "end",
      handoffData: JSON.stringify({ reason: endReason && endReason.type === "end_call" ? endReason.reason : "completed" }),
    });
  }
}

export function attachRelay(socket: WebSocket, config: AppConfig, slots: SlotProvider, understand: Understander): void {
  let call: LiveCall | undefined;

  socket.on("message", (data) => {
    let message: Inbound;
    try {
      message = JSON.parse(data.toString()) as Inbound;
    } catch {
      console.error("Ignoring a non-JSON Conversation Relay frame.");
      return;
    }

    if (message.type === "setup") {
      const setup = message as SetupMessage;
      const sessionId = setup.sessionId || setup.callSid || `local-${Date.now()}`;
      const reconnect = setup.connectionType === "reconnect" && calls.has(sessionId);
      const existing = calls.get(sessionId);
      if (reconnect && existing) {
        call = existing;
        call.from = setup.from ?? call.from;
        call.callSid = setup.callSid ?? call.callSid;
      } else {
        call = {
          receptionist: new Receptionist(slots, understand),
          from: setup.from,
          callSid: setup.callSid,
          generation: 0,
        };
        calls.set(sessionId, call);
      }
      console.log(`Relay ${reconnect ? "reconnected" : "setup"} call ${call.callSid ?? sessionId}`);
      return;
    }

    if (!call) {
      call = { receptionist: new Receptionist(slots, understand), generation: 0 };
    }

    if (message.type === "interrupt") {
      call.generation += 1;
      call.receptionist.interrupt((message as InterruptMessage).utteranceUntilInterrupt ?? "");
      return;
    }

    if (message.type === "error") {
      console.error(`Conversation Relay error: ${JSON.stringify(message)}`);
      return;
    }

    if (message.type === "dtmf") {
      const digit = (message as DtmfMessage).digit ?? "";
      void handleUtterance(socket, call, config, digit);
      return;
    }

    if (message.type === "prompt") {
      const prompt = message as PromptMessage;
      if (prompt.last === false) return;
      const utterance = (prompt.voicePrompt ?? "").slice(0, 2000);
      void handleUtterance(socket, call, config, utterance);
    }
  });
}

/** Test hook. */
export function resetRelayCalls(): void {
  calls.clear();
}
