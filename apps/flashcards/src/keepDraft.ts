// A card half written, or a list not added yet, outlives Mini as well as the screen: it is kept on this device at each pause in the
// typing and waits under Add cards the next time. One for each workspace. It goes once the cards are added or the boxes are empty.
import { mini } from "@mini/sdk";
import { EMPTY_DRAFT, type Draft } from "./AddView";

export const DRAFT_KEY = "draft:adding";
export const KEEP_AFTER_MS = 500;

/** Something the person typed. A text that was handed over by another app and left as it came is not. */
export const halfWritten = (d: Draft): boolean => [d.front, d.back, d.list].some((s) => s.trim() && s !== d.sent);

/** Anything malformed is left out: only words come back into the boxes. */
export function readDraft(raw: unknown): Draft | null {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const say = (k: string) => (typeof r[k] === "string" ? r[k] : "");
  const d: Draft = { deck: say("deck"), name: say("name"), front: say("front"), back: say("back"), list: say("list"), both: r.both === true };
  return halfWritten(d) ? d : null;
}

const kv = () => { try { return mini.kv; } catch { return undefined; } };

/** Stands where a ref to the draft did: whoever writes to `current` has it kept. */
export class DraftBox {
  private draft = EMPTY_DRAFT;
  private workspace: string | undefined;
  /** This view has a copy on the device. Another window's is never taken away. */
  private held = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** One write at a time, in the order they were asked for. */
  private line: Promise<unknown> = Promise.resolve();

  get current(): Draft { return this.draft; }
  set current(d: Draft) { this.draft = d; clearTimeout(this.timer); this.timer = setTimeout(() => this.keep(), KEEP_AFTER_MS); }

  /** Writes what is typed now, without waiting for a pause. */
  keep(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    const { deck, name, front, back, list, both } = this.draft, half = halfWritten(this.draft), at = this.workspace;
    if (!half && !this.held) return;
    this.held = half;
    this.line = this.line.then(() => (half ? kv()?.set(DRAFT_KEY, { deck, name, front, back, list, both }, at) : kv()?.delete(DRAFT_KEY, at))).catch(() => { /* it is still in the boxes */ });
  }

  /** The person is in `workspace` now: what waits there comes back, unless something was typed meanwhile. */
  async open(workspace: string | undefined): Promise<Draft | null> {
    if (this.timer !== undefined) this.keep();
    this.draft = EMPTY_DRAFT;
    this.held = false;
    this.workspace = workspace;
    const kept = readDraft(await Promise.resolve(kv()?.get(DRAFT_KEY, workspace)).catch(() => null));
    if (!kept || this.workspace !== workspace || this.draft !== EMPTY_DRAFT) return null;
    this.held = true;
    return (this.draft = kept);
  }
}
