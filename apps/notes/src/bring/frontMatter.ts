// The block of properties many Markdown files begin with (YAML between two `---` lines), read as far as people use it: plain
// values and simple lists. It is never run or resolved: no anchors, no types. What is not understood is kept as it was written. Pure.
import { dayOrder, readDay } from "@mini/bring/day";
import { LOOK_KEYS, hasLook, isPictureCover, lookFromHeader, type NoteLook } from "../look/model";

export interface FrontMatter {
  title?: string;
  tags: string[];
  createdAt?: number;
  updatedAt?: number;
  /** An icon and a cover Notes can show; any other stays in `rest`. */
  look?: NoteLook;
  /** Everything else in it, as Markdown for the note, or "". Comments stand in it as they were written. */
  rest: string;
  body: string;
  /** What earlier versions of Notes made of the same header, where it was something else: a note they brought in is known again by it. */
  before?: Pick<FrontMatter, "rest" | "tags">[];
}

/** How the header is read. 0: a second date was dropped. 1: comments were dropped. */
type As = 0 | 1 | 2;
const NOW: As = 2;

const BLOCK = /^---[ \t]*\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?:\n|$)/;
const KEY = /^([^\s:#\-[{"'][^:]{0,80}|"[^"]{1,80}"|'[^']{1,80}'):(?:[ \t]+(.*))?$/;
const ITEM = /^[ \t]*-[ \t]+(.*)$/;

const CREATED = new Set(["created", "createdat", "createdtime", "creationdate", "datecreated", "date"]);
const UPDATED = new Set(["updated", "updatedat", "modified", "modifiedat", "lastmodified", "lastupdated", "datemodified", "lastedited", "lasteditedtime"]);
const keyOf = (name: string): string => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

function unquote(raw: string): string {
  const v = raw.trim();
  if (/^".*"$/.test(v)) { try { const s: unknown = JSON.parse(v); if (typeof s === "string") return s; } catch { /* as it is written */ } return v.slice(1, -1); }
  if (/^'.*'$/.test(v)) return v.slice(1, -1).replaceAll("''", "'");
  // Looked for from the "#" back, so that a line of nothing but blank space cannot hold the window up.
  const note = v.search(/\s#/);
  return note < 0 ? v : v.slice(0, note).trimEnd();
}

/** A value without the comment behind it, which begins at a "#" after a space outside quotes. */
function split(raw: string): { value: string; remark: string } {
  const v = raw.trim(), whole = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|\[[^\]]*\])\s+#/.exec(v)?.[1];
  const said = (at: number): string => v.slice(at).replace(/^[\s#]+/, "").trim();
  if (whole !== undefined) return { value: whole, remark: said(whole.length) };
  const at = /^["'[]/.test(v) ? -1 : v.search(/\s#/);
  return at < 0 ? { value: v, remark: "" } : { value: v.slice(0, at).trimEnd(), remark: said(at) };
}

/** `[a, "b, c"]` as its values, or null when it is not such a list. */
function listOf(raw: string): string[] | null {
  const v = raw.trim();
  if (!v.startsWith("[") || !v.endsWith("]") || v.startsWith("[[")) return null;
  const parts = v.slice(1, -1).match(/"(?:[^"\\]|\\.)*"|'[^']*'|[^,"']+/g) ?? [];
  return parts.map(unquote).map((s) => s.trim()).filter(Boolean);
}

/** A date or a time as files write them. A day alone is that day here, not in Greenwich. 04/03/2026 fits two days, so it is not one; 04.03.2026 is 4 March. */
export function timeOf(raw: string | undefined): number | undefined {
  const v = raw?.trim() ?? "";
  if (!/\d{4}/.test(v) || v.length > 60) return undefined;
  const numbers = /^\d{1,2}([-/.])\d{1,2}\1\d{4}(?:[ ,T]+(\d.*))?$/.exec(v);
  if (numbers) {
    const { dayFirst, unclear } = dayOrder([v]), day = unclear === undefined ? readDay(v, dayFirst ?? true) : null, on = day ? Date.parse(`${day.replaceAll("-", "/")} ${numbers[2] ?? "00:00"}`) : Number.NaN;
    return Number.isFinite(on) && on > 0 ? on : undefined;
  }
  const at = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00` : v.replace(/^(\d{4}-\d{2}-\d{2}) +(\d)/, "$1T$2").replace(/ at /i, " "));
  return Number.isFinite(at) && at > 0 ? at : undefined;
}

export function readFrontMatter(text: string): FrontMatter {
  const now = read(text, NOW);
  if (now.body === text) return now;
  const same = (a: Pick<FrontMatter, "rest" | "tags">, b: Pick<FrontMatter, "rest" | "tags">): boolean => a.rest === b.rest && a.tags.join("\n") === b.tags.join("\n");
  const before: Pick<FrontMatter, "rest" | "tags">[] = [];
  for (const as of [1, 0] as const) {
    const { rest, tags } = read(text, as);
    if (![now, ...before].some((o) => same(o, { rest, tags }))) before.push({ rest, tags });
  }
  return before.length ? { ...now, before } : now;
}

function read(text: string, as: As): FrontMatter {
  const none: FrontMatter = { tags: [], rest: "", body: text };
  const m = BLOCK.exec(text);
  if (!m) return none;
  const props: { name: string; raw: string[]; values: string[]; plain: boolean }[] = [];
  /** The comments, by the property they stand above or behind. */
  const remarks = new Map<number, string[]>();
  const remember = (at: number, remark: string): void => { if (remark) remarks.set(at, [...(remarks.get(at) ?? []), remark]); };
  const parted = (raw: string): { value: string; remark: string } => (as === NOW ? split(raw) : { value: raw.trim(), remark: "" });
  /** One behind a value says whose it was: "# status: not yet". */
  const behind = (name: string, remark: string): string => remark && `# ${name}: ${remark}`;
  let gap = 0;
  for (const line of (m[1] ?? "").split("\n")) {
    if (!line.trim()) { gap++; continue; }
    const last = props.at(-1);
    // Inside a longer text ("summary: |") a line that begins with "#" is words of it, and an empty one parts them.
    const inText = as === NOW && !!last && !last.plain && /^\s/.test(line);
    if (inText) last.raw.push(...Array<string>(gap).fill(""));
    gap = 0;
    if (/^\s*#/.test(line) && !inText) {
      if (as === NOW && /[^\s#]/.test(line)) remember(props.length, line.trim());
      continue;
    }
    const pair = KEY.exec(line);
    if (pair) {
      const { value, remark } = parted(pair[2] ?? "");
      const list = listOf(value);
      const name = unquote(pair[1] ?? ""), simple = !/^[|>&*{!]/.test(value);
      // The lines of any other are kept whole, with what stands behind them.
      if (simple) remember(props.length, behind(name, remark));
      props.push({ name, raw: [line], values: list ?? (value ? [unquote(value)] : []), plain: simple });
      continue;
    }
    // Ordinary words between two rules are not properties, and stay as they are.
    if (!last) return none;
    last.raw.push(line);
    const item = ITEM.exec(line);
    if (item && !KEY.test((item[1] ?? "").trim())) {
      const { value, remark } = parted(item[1] ?? "");
      last.values.push(unquote(value));
      remember(props.length - 1, behind(last.name, remark));
    }
    else last.plain = false;
  }
  if (!props.length) return none;
  const out: FrontMatter = { tags: [], rest: "", body: text.slice(m[0].length).replace(/^\n+/, "") };
  const lines: string[] = [], odd: string[] = [];
  const { look, whole } = lookFromHeader((key) => props.find((p) => p.plain && p.name === key)?.values[0]);
  // A picture of another program is not in the Pictures folder here: its line stays where it can be read.
  if (whole && hasLook(look) && (!isPictureCover(look.cover) || look.cover.startsWith("Pictures/"))) out.look = look;
  const isTime = (p: (typeof props)[number], of: ReadonlySet<string>): boolean => p.plain && of.has(keyOf(p.name)) && timeOf(p.values[0]) !== undefined;
  // "date" beside "created" is a day the note is about. One time of each kind is the note's; any other stays where it can be read.
  const made = props.find((p) => isTime(p, CREATED) && keyOf(p.name) !== "date") ?? props.find((p) => isTime(p, CREATED)), changed = props.find((p) => isTime(p, UPDATED));
  out.createdAt = timeOf(made?.values[0]);
  out.updatedAt = timeOf(changed?.values[0]);
  for (const [i, p] of props.entries()) {
    const key = keyOf(p.name), value = p.values[0];
    odd.push(...(remarks.get(i) ?? []));
    if (p.plain && key === "title" && value) out.title = value;
    else if (p.plain && out.look && LOOK_KEYS.includes(p.name)) continue;
    else if (p.plain && (key === "tags" || key === "tag")) out.tags.push(...p.values.flatMap((v) => (p.values.length === 1 && !/^\s*"/.test(p.raw[0]?.split(":")[1] ?? "") ? v.split(/[,\s]+/) : [v])).filter(Boolean));
    else if (p === made || p === changed || (as === 0 && (isTime(p, CREATED) || isTime(p, UPDATED)))) continue;
    else if (!p.plain) odd.push(...p.raw);
    else if (p.values.length) lines.push(`${p.name}: ${p.values.join(", ")}`);
  }
  odd.push(...(remarks.get(props.length) ?? []));
  const block = odd.length ? ["```yaml", ...odd.map((l) => l.replace(/^(\s*)`{3,}/, "$1")), "```"].join("\n") : "";
  out.rest = [lines.join("\n"), block].filter(Boolean).join("\n\n");
  return out;
}
