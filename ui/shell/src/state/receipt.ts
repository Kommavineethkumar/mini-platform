// The data receipt (docs/design/mini-vision/settings.html#receipt): once a day, or when asked, a plain receipt of what Mini
// keeps on this device. Each line is one kind of data: how many, where it lives, how long it stays, and a Forget that calls
// the store's own clear path. Pure: the sources are registered by state/receiptSources.ts, which reads and forgets through
// the stores and host calls that already exist. A store Mini cannot read from the shell is still listed, as "Kept by <app>"
// with a way to open that app, so the receipt never pretends a kind of data is not there.

/** What a Forget did. `undo` puts it back (only where the store keeps what it forgot for a while); `said` means the store
 * already told the person, with its own undo, so the receipt adds no second toast. */
export interface ForgetResult { forgot: boolean; undo?: () => void; said?: boolean }

export interface ReceiptLine {
  id: string;
  /** Sentence case, no count: "Layouts Mini remembers". */
  label: string;
  /** How many, when the shell can count it. Absent for a line kept by an app the shell cannot read. */
  count?: number;
  /** The count is a floor: the store stopped counting at `count` ("1000 or more"). */
  capped?: boolean;
  /** The thing counted, singular and plural: ["visit", "visits"]. */
  unit?: readonly [string, string];
  /** How many of `count` arrived today, when the store knows. */
  today?: number;
  /** Where it lives: "On this Mac", "On this Mac, sealed". */
  where: string;
  /** How long it stays, as a phrase: "for 90 days", "until you delete it", "until midnight". */
  keepsFor: string;
  /** Forget this line through the store's own clear path. Absent when it cannot be forgotten here. */
  forget?: () => Promise<ForgetResult>;
  /** False when forgetting cannot be taken back: the receipt asks first. */
  undoable?: boolean;
  /** What Forget forgets, said in the confirm and the button's accessible name: "today's browsing history". */
  forgetWhat?: string;
  /** Kept by an app the shell cannot read or clear: the receipt offers to open it. */
  keptBy?: { appId: string; name: string };
  /** One short sentence when a line cannot be forgotten here or needs explaining. */
  note?: string;
}

/** Everything a source needs to read its line. */
export interface ReceiptContext {
  now: number;
  /** "this Mac" or "this computer". */
  device: string;
  /** One read shared by the sources of one receipt (the retention settings, say). The registry gives each receipt its own. */
  once?: <T>(key: string, read: () => Promise<T>) => Promise<T>;
}

/** A fresh `once` for one receipt. */
export function onceCache(): NonNullable<ReceiptContext["once"]> {
  const m = new Map<string, Promise<unknown>>();
  return <T,>(key: string, read: () => Promise<T>) => { if (!m.has(key)) m.set(key, read()); return m.get(key) as Promise<T>; };
}

export interface ReceiptSource {
  id: string;
  /** Lower comes first. */
  order: number;
  /** The line, or null when there is nothing of this kind on this device (or its feature is off and nothing is kept). */
  read(ctx: ReceiptContext): Promise<ReceiptLine | null> | ReceiptLine | null;
}

export interface Receipt {
  at: number;
  lines: ReceiptLine[];
  /** Sources that could not be read just now (their ids), said at the foot of the receipt rather than hidden. */
  failed: string[];
}

export interface ReceiptRegistry {
  add(s: ReceiptSource): () => void;
  sources(): readonly ReceiptSource[];
  read(ctx: ReceiptContext): Promise<Receipt>;
}

/** A registry each store adds its source to. Adding a source with an id already there replaces it. */
export function createReceiptRegistry(): ReceiptRegistry {
  const list = new Map<string, ReceiptSource>();
  return {
    add(s) { list.set(s.id, s); return () => { if (list.get(s.id) === s) list.delete(s.id); }; },
    sources: () => [...list.values()].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id)),
    async read(given) {
      const ctx: ReceiptContext = { ...given, once: given.once ?? onceCache() };
      const srcs = [...list.values()].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
      const got = await Promise.all(srcs.map(async (s) => {
        try { return { id: s.id, line: await s.read(ctx), ok: true }; } catch { return { id: s.id, line: null, ok: false }; }
      }));
      return { at: ctx.now, lines: got.flatMap((g) => (g.line ? [g.line] : [])), failed: got.filter((g) => !g.ok).map((g) => g.id) };
    },
  };
}

// ---------------------------------------------------------------- words

const NUM = new Intl.NumberFormat("en-US");
export const num = (n: number) => NUM.format(n);

/** "142 visits", "1 visit", "1,000 or more visits", "0 visits". */
export function amountText(l: Pick<ReceiptLine, "count" | "capped" | "unit" | "keptBy">): string {
  if (l.count === undefined) return l.keptBy ? `Kept by ${l.keptBy.name}` : "Not counted";
  const [one, many] = l.unit ?? ["item", "items"];
  const word = l.count === 1 && !l.capped ? one : many;
  return l.capped ? `${num(l.count)} or more ${word}` : `${num(l.count)} ${word}`;
}

/** "3 from today" under the amount, when it says something the amount does not. */
export function todayText(l: Pick<ReceiptLine, "count" | "today">): string | undefined {
  if (l.today === undefined || l.count === undefined || l.today === l.count) return undefined;
  return `${num(l.today)} from today`;
}

/** The line under the label: where it lives and for how long. */
export const whereText = (l: Pick<ReceiptLine, "where" | "keepsFor">) => `${l.where}, ${l.keepsFor}`;

export interface ReceiptTotals {
  /** Lines on the receipt. */
  lines: number;
  /** Lines with something in them that Forget can clear here. */
  forgettable: number;
  /** Lines kept by an app the shell cannot read. */
  keptByApps: number;
  /** Lines with nothing in them. */
  empty: number;
}

export function totals(lines: readonly ReceiptLine[]): ReceiptTotals {
  return {
    lines: lines.length,
    forgettable: lines.filter((l) => l.forget && (l.count === undefined || l.count > 0)).length,
    keptByApps: lines.filter((l) => !!l.keptBy).length,
    empty: lines.filter((l) => l.count === 0).length,
  };
}

/** True when Forget can do something on this line now. */
export const canForget = (l: ReceiptLine) => !!l.forget && (l.count === undefined || l.count > 0);

/** "Wed Dec 3, 2026". */
export function receiptDate(t: number, locale = "en-US"): string {
  const d = new Date(t);
  return `${d.toLocaleDateString(locale, { weekday: "short" })} ${d.toLocaleDateString(locale, { month: "short", day: "numeric", year: "numeric" })}`;
}

const WIDTH = 44;
/** One receipt row in monospace: the label on the left, the amount on the right, dots between. */
function row(left: string, right: string, width = WIDTH): string {
  const gap = width - left.length - right.length;
  return gap >= 2 ? `${left} ${".".repeat(gap - 2)} ${right}` : `${left}\n${" ".repeat(Math.max(0, width - right.length))}${right}`;
}

/** The receipt as plain text, for Copy and Save as a text file. */
export function receiptText(r: Receipt, o: { device: string; locale?: string } = { device: "this computer" }): string {
  const tear = "- ".repeat(WIDTH / 2).trimEnd();
  const out = ["MINI", `Data receipt, ${receiptDate(r.at, o.locale)}`, `What Mini keeps on ${o.device}`, tear];
  for (const l of r.lines) {
    out.push(row(l.label, amountText(l)));
    const t = todayText(l);
    out.push(`  ${whereText(l)}${t ? `. ${t}` : ""}`);
    if (l.note) out.push(`  ${l.note}`);
  }
  out.push(tear);
  const t = totals(r.lines);
  out.push(row("Lines", String(t.lines)));
  out.push(row("You can forget here", String(t.forgettable)));
  if (t.keptByApps) out.push(row("Kept by apps", String(t.keptByApps)));
  if (r.failed.length) out.push(`Mini could not read ${r.failed.length === 1 ? "one line" : `${r.failed.length} lines`} just now.`);
  out.push(tear, "Thank you for using a browser that tells you.");
  return out.join("\n");
}

// ---------------------------------------------------------------- the day's note

export const NOTE_HOUR = 18;
/** "YYYY-MM-DD" of `t` in local time. */
export function localDay(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
/** Whether the quiet end-of-day note is due: on, after `NOTE_HOUR` local time, and not already shown today. */
export function noteDue(o: { on: boolean; now: number; lastShownDay?: string | null }): boolean {
  if (!o.on) return false;
  if (new Date(o.now).getHours() < NOTE_HOUR) return false;
  return o.lastShownDay !== localDay(o.now);
}

/** Midnight (local) of the day `t` falls in. */
export const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
