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

  async takeUtterance(utterance: string): Promise<TurnResult> {
    this.turns += 1;
    const understood = await this.understand(utterance, this.state);
    const preview = previewIntake(this.state.intake, understood.extraction);
    let slots = this.state.slots;
    let slotSource = this.state.slotSource;
    let slotDegraded = this.state.slotDegraded;

    if (
      !understood.extraction.hangUp &&
      intakeReady(preview) &&
      slots.length === 0 &&
      !this.slotsRequested &&
      !this.state.smsSent
    ) {
      this.slotsRequested = true;
      const loaded = await this.slots.load(this.now());
      slots = loaded.slots;
      slotSource = loaded.source;
      slotDegraded = loaded.degraded;
    }

    const result = applyExtraction(this.state, understood.extraction, slots, slotSource, slotDegraded);
    this.state = result.state;
    return result;
  }
}
