import { WebSocket } from "ws";
import type { AppConfig } from "./config.js";
import { emergencyLine, smsFailedLine } from "./conversation/copy.js";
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
  /** Bumped on interrupt: cancels an uncommitted turn and drops queued TTS. */
  interruptSeq: number;
  /** Bumped per queued prompt/DTMF: suppresses speaking stale replies when a newer turn is waiting. */
  promptSeq: number;
  /** True when emergency urgency was committed on a turn whose spoken reply was suppressed. */
  pendingEmergencyGuidance: boolean;
  /** Serializes turns so back-to-back prompts and reconnect replays run in order. */
  queue: Promise<void>;
  socket?: WebSocket;
  expiry?: ReturnType<typeof setTimeout>;
}

export interface RelayOptions {
  sendSms?: typeof sendSummarySms;
  reconnectGraceMs?: number;
}

/** How long a dropped socket keeps its intake so Conversation Relay can reconnect. */
export const RECONNECT_GRACE_MS = 30_000;

const calls = new Map<string, LiveCall>();

function clearExpiry(call: LiveCall): void {
  if (!call.expiry) return;
  clearTimeout(call.expiry);
  call.expiry = undefined;
}

function dropCall(sessionId: string, call: LiveCall): void {
  clearExpiry(call);
  if (calls.get(sessionId) === call) calls.delete(sessionId);
}

function retainForReconnect(sessionId: string, call: LiveCall, graceMs: number): void {
  clearExpiry(call);
  call.expiry = setTimeout(() => {
    if (calls.get(sessionId) === call) calls.delete(sessionId);
  }, graceMs);
  call.expiry.unref?.();
}

function socketErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "socket error";
}

function send(socket: WebSocket | undefined, payload: object): boolean {
  if (!socket || socket.readyState !== WebSocket.OPEN) return false;
  socket.send(JSON.stringify(payload));
  return true;
}

async function speak(call: LiveCall, text: string, promptSeq: number, interruptSeq: number): Promise<boolean> {
  const chunks = chunkSpeech(text);
  let sentAny = false;
  for (let index = 0; index < chunks.length; index += 1) {
    if (interruptSeq !== call.interruptSeq || promptSeq !== call.promptSeq) return sentAny;
    if (
      send(call.socket, {
        type: "text",
        token: chunks[index],
        last: index === chunks.length - 1,
        interruptible: true,
      })
    ) {
      sentAny = true;
    }
    if (index < chunks.length - 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
  return sentAny;
}

async function handleUtterance(
  call: LiveCall,
  config: AppConfig,
  utterance: string,
  promptSeq: number,
  interruptSeq: number,
  sendSms: typeof sendSummarySms,
  onEnded: () => void,
): Promise<void> {
  if (interruptSeq !== call.interruptSeq) return;
  const wasEmergency = call.receptionist.state.intake.urgency === "emergency";
  const result = await call.receptionist.takeUtterance(utterance, {
    isCancelled: () => interruptSeq !== call.interruptSeq,
  });
  if (interruptSeq !== call.interruptSeq) return;

  const becameEmergency = !wasEmergency && result.state.intake.urgency === "emergency";
  if (becameEmergency) call.pendingEmergencyGuidance = true;
  else if (result.state.intake.urgency !== "emergency") call.pendingEmergencyGuidance = false;

  let say = result.say;
  let shouldEnd = result.effects.some((effect) => effect.type === "end_call");
  const endReason = result.effects.find((effect) => effect.type === "end_call");
  const languageSwitch = result.effects.find((effect) => effect.type === "switch_language");

  if (languageSwitch && languageSwitch.type === "switch_language") {
    const tag = localeTag(languageSwitch.language);
    send(call.socket, { type: "language", ttsLanguage: tag, transcriptionLanguage: tag });
  }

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
      const outcome = await sendSms({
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

  const endCall = () => {
    send(call.socket, {
      type: "end",
      handoffData: JSON.stringify({ reason: endReason && endReason.type === "end_call" ? endReason.reason : "completed" }),
    });
    onEnded();
  };

  if (interruptSeq !== call.interruptSeq || promptSeq !== call.promptSeq) {
    if (shouldEnd && call.receptionist.state.phase === "completed") endCall();
    return;
  }

  if (call.pendingEmergencyGuidance && !becameEmergency) {
    say = `${emergencyLine(result.state.language)}${say}`;
  }

  const spoken = await speak(call, say, promptSeq, interruptSeq);
  if (spoken) call.pendingEmergencyGuidance = false;
  if (shouldEnd && call.receptionist.state.phase === "completed") {
    endCall();
  }
}

function enqueueUtterance(
  call: LiveCall,
  config: AppConfig,
  utterance: string,
  sendSms: typeof sendSummarySms,
  onEnded: () => void,
): void {
  const promptSeq = ++call.promptSeq;
  const interruptSeq = call.interruptSeq;
  call.queue = call.queue
    .then(() => handleUtterance(call, config, utterance, promptSeq, interruptSeq, sendSms, onEnded))
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : "turn failed";
      console.error(`Relay turn error (${message}).`);
    });
}

export function attachRelay(
  socket: WebSocket,
  config: AppConfig,
  slots: SlotProvider,
  understand: Understander,
  options: RelayOptions = {},
): void {
  const sendSms = options.sendSms ?? sendSummarySms;
  const graceMs = options.reconnectGraceMs ?? RECONNECT_GRACE_MS;
  let call: LiveCall | undefined;
  let sessionId: string | undefined;

  const endSession = () => {
    if (call && sessionId) dropCall(sessionId, call);
  };

  socket.on("error", (error: unknown) => {
    console.error(`Relay socket error (${socketErrorMessage(error)}).`);
  });

  socket.on("close", () => {
    if (!call || !sessionId || call.socket !== socket) return;
    if (calls.get(sessionId) !== call) return;
    if (call.receptionist.state.phase === "completed") dropCall(sessionId, call);
    else retainForReconnect(sessionId, call, graceMs);
  });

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
      sessionId = setup.sessionId || setup.callSid || `local-${Date.now()}`;
      const existing = calls.get(sessionId);
      const reconnect = setup.connectionType === "reconnect" && existing !== undefined;
      if (reconnect && existing) {
        clearExpiry(existing);
        call = existing;
        call.socket = socket;
        call.from = setup.from ?? call.from;
        call.callSid = setup.callSid ?? call.callSid;
      } else {
        if (existing) clearExpiry(existing);
        call = {
          receptionist: new Receptionist(slots, understand),
          from: setup.from,
          callSid: setup.callSid,
          interruptSeq: 0,
          promptSeq: 0,
          pendingEmergencyGuidance: false,
          queue: Promise.resolve(),
          socket,
        };
        calls.set(sessionId, call);
      }
      console.log(`Relay ${reconnect ? "reconnected" : "setup"} call ${call.callSid ?? sessionId}`);
      return;
    }

    if (!call) {
      call = {
        receptionist: new Receptionist(slots, understand),
        interruptSeq: 0,
        promptSeq: 0,
        pendingEmergencyGuidance: false,
        queue: Promise.resolve(),
        socket,
      };
    }

    if (message.type === "interrupt") {
      call.interruptSeq += 1;
      call.receptionist.interrupt((message as InterruptMessage).utteranceUntilInterrupt ?? "");
      return;
    }

    if (message.type === "error") {
      console.error(`Conversation Relay error: ${JSON.stringify(message)}`);
      return;
    }

    if (message.type === "dtmf") {
      const digit = (message as DtmfMessage).digit ?? "";
      enqueueUtterance(call, config, digit, sendSms, endSession);
      return;
    }

    if (message.type === "prompt") {
      const prompt = message as PromptMessage;
      if (prompt.last === false) return;
      const utterance = (prompt.voicePrompt ?? "").slice(0, 2000);
      enqueueUtterance(call, config, utterance, sendSms, endSession);
    }
  });
}

/** Test hook. */
export function resetRelayCalls(): void {
  for (const call of calls.values()) clearExpiry(call);
  calls.clear();
}

/** Test hook. */
export function relaySessionCount(): number {
  return calls.size;
}
