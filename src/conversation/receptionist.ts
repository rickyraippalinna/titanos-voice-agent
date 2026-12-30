import type { SlotProvider } from "../slots.js";
import { extractUtterance } from "./extract.js";
import { applyExtraction, markSmsUnsent, noteInterrupt, previewIntake } from "./machine.js";
import { initialState, intakeReady, type ConversationState, type Extraction, type TurnResult } from "./types.js";

export interface Understanding {
  extraction: Extraction;
  /** Optional phrasing. The state machine still decides facts and when to move on. */
  say?: string;
}

export type Understander = (utterance: string, state: ConversationState) => Promise<Understanding>;

export const scriptedUnderstander: Understander = async (utterance, state) => ({
  extraction: extractUtterance(utterance, state),
});

export interface TurnOptions {
  /** When this returns true, the turn must not replace the conversation state. */
  isCancelled?: () => boolean;
}

export class Receptionist {
  state: ConversationState = initialState();
  turns = 0;
  private slotsRequested = false;

  constructor(
    private readonly slots: SlotProvider,
    private readonly understand: Understander = scriptedUnderstander,
    private readonly now: () => Date = () => new Date(),
  ) {}

  interrupt(heard: string): void {
    this.state = noteInterrupt(this.state, heard);
  }

  reset(): void {
    this.state = initialState();
    this.turns = 0;
    this.slotsRequested = false;
  }

  markSmsUnsent(): void {
    this.state = markSmsUnsent(this.state);
  }

  async takeUtterance(utterance: string, options?: TurnOptions): Promise<TurnResult> {
    const cancelled = () => options?.isCancelled?.() ?? false;
    this.turns += 1;
    const understood = await this.understand(utterance, this.state);
    if (cancelled()) return { state: this.state, say: "", effects: [] };

    const preview = previewIntake(this.state.intake, understood.extraction);
    let slots = this.state.slots;
    let slotSource = this.state.slotSource;
    let slotDegraded = this.state.slotDegraded;
    let loadedSlots = false;

    if (
      !understood.extraction.hangUp &&
      intakeReady(preview) &&
      slots.length === 0 &&
      !this.slotsRequested &&
      !this.state.smsSent
    ) {
      const loaded = await this.slots.load(this.now());
      if (cancelled()) return { state: this.state, say: "", effects: [] };
      loadedSlots = true;
      slots = loaded.slots;
      slotSource = loaded.source;
      slotDegraded = loaded.degraded;
    }

    if (cancelled()) return { state: this.state, say: "", effects: [] };
    const result = applyExtraction(this.state, understood.extraction, slots, slotSource, slotDegraded);
    if (cancelled()) return { state: this.state, say: "", effects: [] };
    if (loadedSlots) this.slotsRequested = true;
    this.state = result.state;
    return result;
  }
}
