// Leave yourself a next step (Labs, Focus's own `labsNextStep` setting, off by default). When a block ends, one optional line
// says what comes next. It is kept under that block's title and offered, one at a time, when the person opens Focus again or
// sets up the same thing. Pure: NextStep.tsx keeps the list and draws it.

/** The `storage.kv` key, one list per workspace on this device. */
export const NEXT_KEY = "focus.nextSteps";
/** The most steps kept, and the most characters in one. */
export const NEXT_MAX = 20, STEP_MAX = 200;
/** A step is offered for this long, then goes without a word. */
export const NEXT_DAYS = 14;
/** How long after a block's end Focus still asks what comes next. */
export const ASK_FOR_MS = 60 * 60_000;

export interface NextStep {
  /** The start of the block it was left after, which no other block has. */
  id: string;
  /** That block's title; "" when it had none. */
  title: string;
  step: string;
  at: number;
  /** The start of the block the person began with it. */
  taken?: string;
}

/** The block the timer reads. */
export interface TimerBlock { title: string; startedAt?: string; status: string; completedAt?: string }

/** One line, no spaces round it, at most `STEP_MAX` characters and never half a character. */
export function cleanStep(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length <= STEP_MAX ? line : line.slice(0, STEP_MAX).replace(/[\uD800-\uDBFF]$/, "").trimEnd();
}

/** Titles that differ only in case or spaces are the same intention. */
const same = (a: string, b: string): boolean => plain(a) === plain(b);
const plain = (s: string): string => s.replace(/\s+/g, " ").trim().toLowerCase();

/** The rows of a stored list that are not a step here. They stay with the rest when the list is changed. */
export const notSteps = (rows: readonly unknown[]): unknown[] => rows.filter((x) => { const o = x as Partial<NextStep> | null; return !(typeof o?.id === "string" && o.id && typeof o.step === "string" && cleanStep(o.step) && typeof o.at === "number"); });

/** What was stored, oldest first, without anything that is not a step or is past its days. */
export function parseSteps(v: unknown, now: number): NextStep[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  return v.flatMap((x): NextStep[] => {
    const o = typeof x === "object" && x !== null ? (x as Record<string, unknown>) : {};
    const step = typeof o.step === "string" ? cleanStep(o.step) : "";
    if (typeof o.id !== "string" || !o.id || seen.has(o.id) || !step || typeof o.at !== "number" || !(now - o.at < NEXT_DAYS * 86_400_000)) return [];
    seen.add(o.id);
    return [{ id: o.id, title: typeof o.title === "string" ? o.title : "", step, at: o.at, ...(typeof o.taken === "string" ? { taken: o.taken } : {}) }];
  }).sort((a, b) => a.at - b.at).slice(-NEXT_MAX);
}

/** The list with a step for a block. It takes the place of an earlier one for the same block or the same title. */
export function withStep(list: NextStep[], s: NextStep): NextStep[] {
  return [...list.filter((x) => x.id !== s.id && !(s.title.trim() && same(x.title, s.title))), s].slice(-NEXT_MAX);
}

export const withoutStep = (list: NextStep[], id: string): NextStep[] => (list.some((x) => x.id === id) ? list.filter((x) => x.id !== id) : list);

/** The list once a block began with the step `id`. */
export const takeStep = (list: NextStep[], id: string, startedAt: string): NextStep[] => list.map((x) => (x.id === id ? { ...x, taken: startedAt } : x));

/** The steps the timer's block finished: it began with them and it is complete. One that was cancelled leaves its step open. */
export const finishedBy = (list: NextStep[], block: TimerBlock | undefined): NextStep[] =>
  block?.status === "completed" && block.startedAt ? list.filter((x) => x.taken === block.startedAt) : [];

/** Whether to ask what comes next: a block has just ended and no step was left after it. */
export function asksAfter(list: NextStep[], block: TimerBlock | undefined, now: number): boolean {
  if (block?.status !== "completed" || !block.startedAt || !block.completedAt) return false;
  const ago = now - Date.parse(block.completedAt);
  return ago < ASK_FOR_MS && !list.some((x) => x.id === block.startedAt);
}

/**
 * The one step to offer, newest first: one left for the intention as it stands, else, while the person has typed nothing of
 * their own since they opened Focus (`edited`) or the line is empty, the newest of all. `quiet` holds the second back.
 */
export function offered(list: NextStep[], intention: string, o: { edited: boolean; quiet: boolean; hidden: ReadonlySet<string> }): NextStep | undefined {
  const open = list.filter((x) => !o.hidden.has(x.id)).reverse();
  if (intention.trim()) {
    const mine = open.find((x) => x.title.trim() && same(x.title, intention));
    if (mine) return mine;
    // The step itself is already the intention, or something else is being set up.
    if (o.edited || open.some((x) => same(x.step, intention))) return undefined;
  }
  return o.quiet ? undefined : open[0];
}
