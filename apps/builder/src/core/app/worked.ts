// A field that works itself out from others of the same record (docs/design/builder-worked-out.md): "Total = Price times Amount". The
// declaration says it as one short line in a fixed shape, "worked: price times amount": two sides and the word between them. It is
// taken apart here and nowhere else, there is no formula to run, and nothing of it is ever evaluated. records.ts `recordTools().work`
// does the sum. Pure: no DOM, no Preact.

export const WORK_OPS = ["plus", "minus", "times", "divided by", "days until", "days after", "days before", "months after", "joined with"] as const;
export type WorkOp = (typeof WORK_OPS)[number];
export type WorkSide = { field: string } | { number: number } | { today: true };
export interface Sum { a: WorkSide; op: WorkOp; b: WorkSide }
/**
 * A number that names a record, "numbered: INV-0001": given once by Mini and never typed (docs/design/builder-record-numbers.md).
 * `lead` stands before the digits and may say the year ("INV-YYYY-"), `width` is how many digits there are at least, `first` where it starts.
 */
export interface Numbered { op: "numbered"; lead: string; width: number; first: number }
export type Work = Sum | Numbered;
/** The one a table has, or nothing. */
export const numberedOf = (fields: readonly { works?: Work }[]): Numbered | undefined => fields.flatMap((f) => (f.works?.op === "numbered" ? [f.works] : []))[0];

const SHAPE = new RegExp(`^worked\\s*:\\s*(\\S+)\\s+(${WORK_OPS.join("|")})\\s+(\\S+)$`);
/** Digits only, and few of them: "1e999" is no number here. */
const NUMBER = /^-?\d{1,12}(?:\.\d{1,6})?$/;
const NAME = /^[A-Za-z]\w{0,31}$/;

export const readNumber = (text: string): number | null => (NUMBER.test(text) ? Number(text) : null);

const sideOf = (word: string): WorkSide | null => {
  if (word === "today") return { today: true };
  const number = readNumber(word);
  return number !== null ? { number } : NAME.test(word) ? { field: word } : null;
};

const NUMBERED = /^numbered\s*:\s*([\p{L}\p{N} ./#_-]{0,20}?)(\d{1,8})$/u;
/** What "numbered: INV-0001" says, or null when it is not in that shape. */
export function readNumbered(text: string): Numbered | null {
  const m = NUMBERED.exec(text.trim().replace(/\s+/g, " "));
  // Digits right before the digits would be part of them: "2024-1" is 1 after "2024-".
  return m ? { op: "numbered", lead: m[1] ?? "", width: (m[2] ?? "").length, first: Number(m[2]) } : null;
}
export const numberedText = (w: Numbered): string => `numbered: ${w.lead}${String(w.first).padStart(w.width, "0")}`;

/** What "worked: price times amount" says, or null when it is not in that shape. */
export function readWork(text: string): Sum | null {
  const m = SHAPE.exec(text.trim().replace(/\s+/g, " "));
  const a = sideOf(m?.[1] ?? ""), b = sideOf(m?.[3] ?? "");
  return m && a && b ? { a, op: m[2] as WorkOp, b } : null;
}

const word = (s: WorkSide) => ("field" in s ? s.field : "number" in s ? String(s.number) : "today");
export const workText = (w: Work): string => w.op === "numbered" ? numberedText(w) : `worked: ${word(w.a)} ${w.op} ${word(w.b)}`;

/** The kinds of field each word takes on each side of it: "30 days after invoiced" has a number before it and a date behind it. */
const JOINS = ["text", "choice", "email", "url", "number"], DAYS = ["date", "datetime"], SUMS = ["number"];
/** The words that count from a date to another date. */
export const isShift = (op: WorkOp): boolean => op === "days after" || op === "days before" || op === "months after";
export const takes = (op: WorkOp, at: "a" | "b"): readonly string[] => (op === "joined with" ? JOINS : op === "days until" || (isShift(op) && at === "b") ? DAYS : SUMS);
/** Whether "today" or a number can stand on that side in place of a field. */
export const takesToday = (op: WorkOp, at: "a" | "b"): boolean => takes(op, at) === DAYS;
export const takesNumber = (op: WorkOp, at: "a" | "b"): boolean => takes(op, at) === SUMS;

/** What a worked-out field gives, or why it cannot. `at`: the field that is in the way. */
export type Settled = { type: "number" | "text" | "date" } | { wrong: "gone" | "kind" | "circle" | "sides"; at?: string };

/** Each worked-out field of a list, settled: they may use each other, but never in a circle. */
export function settleWork(fields: readonly { name: string; type: string; works?: Work }[]): Map<string, Settled> {
  const by = new Map(fields.map((f) => [f.name, f]));
  const uses = (name: string) => { const w = by.get(name)?.works; return w && w.op !== "numbered" ? [w.a, w.b].flatMap((s) => ("field" in s ? [s.field] : [])) : []; };
  const leads = (from: string, to: string, seen = new Set<string>()): boolean => {
    if (from === to) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return uses(from).some((n) => leads(n, to, seen));
  };
  const out = new Map<string, Settled>();
  for (const f of fields) {
    const back = uses(f.name).find((n) => leads(n, f.name));
    if (back !== undefined) out.set(f.name, { wrong: "circle", at: back });
  }
  const settle = (name: string, w: Work): Settled => {
    const had = out.get(name);
    if (had) return had;
    if (w.op === "numbered") {
      out.set(name, { type: "text" });
      return { type: "text" };
    }
    const wrong = (): Settled | null => {
      if (!("field" in w.a) && !("field" in w.b)) return { wrong: "sides" };
      for (const at of ["a", "b"] as const) {
        const s = w[at];
        if ("field" in s) {
          const f = by.get(s.field);
          if (!f) return { wrong: "gone", at: s.field };
          const got = f.works ? settle(f.name, f.works) : { type: f.type };
          if ("wrong" in got || !takes(w.op, at).includes(got.type)) return { wrong: "kind", at: s.field };
        } else if (!("today" in s ? takesToday : takesNumber)(w.op, at)) return { wrong: "sides" };
      }
      return null;
    };
    const said = wrong() ?? { type: w.op === "joined with" ? "text" : isShift(w.op) ? "date" : "number" };
    out.set(name, said);
    return said;
  };
  for (const f of fields) if (f.works) settle(f.name, f.works);
  return out;
}
