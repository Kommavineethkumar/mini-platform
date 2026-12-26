// One text that several people write in at the same time (a card's notes). What a person types shows at once and is written a moment
// later; what others write comes into it as it lands, beside the person's own words (mergeWords.ts). Kept by the session and not by the
// field, so words outlive the dialog they were typed in until they are stored. Pure but for the clock: the room is handed in.
import { mergeWords } from "./mergeWords";

export interface WordsPlace {
  /** The text as the room has it now; `pending`: with a change of this device in it that is not stored yet. Null: there is nowhere to write. */
  read(): { text: string; pending: boolean } | null;
  /** Writes it over what `read` just gave. `pending`: kept on this device until it is online again. Throws `Overtaken` when someone was first. */
  write(text: string): Promise<{ pending: boolean }>;
  /** The text or its state changed. */
  changed(words: SharedWords): void;
  /** It could not be stored, in words. */
  failed(e: unknown): void;
}
export interface LeftWords { base: string; text: string }
export class Overtaken extends Error {}
export type WordsState = "saved" | "saving" | "offline" | "failed";

/** How long after the last key what was typed is written. */
export const WRITE_AFTER_MS = 450;
const TRIES = 6;

export class SharedWords {
  text: string;
  state: WordsState = "saved";
  /** The room's text that `text` was written from. */
  private base: string;
  /** While offline: the text the first of the waiting changes was written from, for when the room says somebody else was first. */
  private before: string | null = null;
  /** While a write is under way: the text it was written from. Until it is stored, these words are only here. */
  private from: string | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private going: Promise<void> | null = null;

  /** Letters being put together (Japanese, Chinese, an accent): the field is left alone until they are. */
  private held = false;

  /** `left`: words from an earlier visit that were never stored, and the text they were written from. */
  constructor(private readonly place: WordsPlace, left?: LeftWords) {
    this.base = left?.base ?? place.read()?.text ?? "";
    this.text = left?.text ?? this.base;
    if (left) { this.heard(); if (this.text !== this.base) { this.state = "saving"; this.later(); } }
  }

  /** What to keep for another visit while it is not stored. */
  get left(): LeftWords { return { base: this.before ?? this.from ?? this.base, text: this.text }; }

  /** Whether there are words here that the room does not have. */
  get unsaved(): boolean { return this.text !== this.base || this.from !== null || this.before !== null; }

  type(text: string): void {
    if (text === this.text) return;
    this.text = text;
    this.state = "saving";
    this.later();
    this.place.changed(this);
  }

  private later(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { if (this.held) this.later(); else void this.flush(); }, WRITE_AFTER_MS);
  }

  hold(on: boolean): void {
    this.held = on;
    if (!on) this.heard();
  }

  /** The room changed. A write under way looks for itself once it is done. */
  heard(): void {
    if (this.going || this.held) return;
    const now = this.place.read();
    if (!now) return;
    if (this.before !== null && !now.pending) this.before = null;
    const was = this.text;
    this.take(now.text);
    if (this.text === this.base && this.state !== "saved") this.state = this.before === null ? "saved" : "offline";
    else if (this.text === was) return;
    this.place.changed(this);
  }

  /** The room refused changes that waited while this device was offline, because someone else had written meanwhile: both go on. */
  refused(theirs: string): void {
    // One under way hears it as its own answer.
    if (this.going) return;
    this.text = mergeWords(this.before ?? this.base, this.text, theirs);
    this.base = theirs;
    this.before = null;
    this.state = this.text === theirs ? "saved" : "saving";
    this.place.changed(this);
    void this.flush();
  }

  /** Writes what is here now; settles once the room has it, or once it is known why not. */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    if (!this.going) this.going = this.store().finally(() => { this.going = null; this.heard(); if (this.text !== this.base && this.state === "saving") void this.flush(); });
    return this.going;
  }

  private take(theirs: string): void {
    this.text = mergeWords(this.base, this.text, theirs);
    this.base = theirs;
  }

  private async store(): Promise<void> {
    for (let i = 0; i < TRIES; i++) {
      const now = this.place.read();
      if (!now) { if (this.text !== this.base) { this.state = "failed"; this.place.changed(this); } return; }
      this.take(now.text);
      if (this.text === this.base) { this.state = now.pending ? "offline" : "saved"; this.place.changed(this); return; }
      const from = this.base, sent = this.text;
      this.state = "saving";
      this.base = sent;
      this.from = from;
      this.place.changed(this);
      try {
        const { pending } = await this.place.write(sent);
        this.from = null;
        if (pending) this.before ??= from; else this.before = null;
        this.state = this.text !== sent ? "saving" : pending ? "offline" : "saved";
        this.place.changed(this);
        return;
      } catch (e) {
        this.from = null;
        this.base = from;
        if (e instanceof Overtaken) continue;
        this.state = "failed";
        this.place.changed(this);
        this.place.failed(e);
        return;
      }
    }
    this.state = "failed";
    this.place.changed(this);
    this.place.failed(new Overtaken());
  }
}
