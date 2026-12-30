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
  /** Everything else in it, as Markdown for the note, or "". */
  rest: string;
  body: string;
}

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
  const none: FrontMatter = { tags: [], rest: "", body: text };
  const m = BLOCK.exec(text);
  if (!m) return none;
  const props: { name: string; raw: string[]; values: string[]; plain: boolean }[] = [];
  for (const line of (m[1] ?? "").split("\n")) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const pair = KEY.exec(line), last = props.at(-1);
    if (pair) {
      const value = pair[2]?.trim() ?? "";
      const list = listOf(value);
      props.push({ name: unquote(pair[1] ?? ""), raw: [line], values: list ?? (value ? [unquote(value)] : []), plain: !/^[|>&*{!]/.test(value) });
      continue;
    }
    // Ordinary words between two rules are not properties, and stay as they are.
    if (!last) return none;
    last.raw.push(line);
    const item = ITEM.exec(line);
    if (item && !KEY.test((item[1] ?? "").trim())) last.values.push(unquote(item[1] ?? ""));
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
  for (const p of props) {
    const key = keyOf(p.name), value = p.values[0];
    if (p.plain && key === "title" && value) out.title = value;
    else if (p.plain && out.look && LOOK_KEYS.includes(p.name)) continue;
    else if (p.plain && (key === "tags" || key === "tag")) out.tags.push(...p.values.flatMap((v) => (p.values.length === 1 && !/^\s*"/.test(p.raw[0]?.split(":")[1] ?? "") ? v.split(/[,\s]+/) : [v])).filter(Boolean));
    else if (p === made || p === changed) continue;
    else if (!p.plain) odd.push(...p.raw);
    else if (p.values.length) lines.push(`${p.name}: ${p.values.join(", ")}`);
  }
  const block = odd.length ? ["```yaml", ...odd.map((l) => l.replace(/^(\s*)`{3,}/, "$1")), "```"].join("\n") : "";
  out.rest = [lines.join("\n"), block].filter(Boolean).join("\n\n");
  return out;
}
