// Screens added, changed, put in another order and taken away by hand (docs/design/builder-screens.md), with no model: a change of
// the tab list, of one section, and of the VIEWS constant of a page that Mini composed (core/screensRead.ts says which can be). What
// draws a board, a calendar or a summary goes into the script when the app has none yet, from the same source a ready-made app is
// written from (core/ready/app.txt). Everything else in the page stays as it is, and no record is touched. Pure: no DOM, no Preact.
import { MAX_SCREEN_NAME, MAX_SCREENS } from "./screens";
import type { FieldRow } from "./fieldRows";
import { fieldKey } from "./fieldsEdit";
import { partsOf, print, viewMarkup } from "./ready/compose";
import source from "./ready/app.txt?raw";
import { js, type ReadyView } from "./ready/spec";
import { type AppScreens, capital, declaredIn, type Entry, entriesOf, markupIn, readScreens, type Screen, type ScreenKind, type ScreenTable, type Shows, showsWords, viewsIn } from "./screensRead";

export const KINDS: readonly { kind: ScreenKind; name: string; needs: string }[] = [
  { kind: "list", name: "List", needs: "" }, { kind: "board", name: "Board", needs: "a choice" }, { kind: "month", name: "Calendar", needs: "a date" },
  { kind: "summary", name: "Summary", needs: "a choice or a date" }, { kind: "soon", name: "Coming up", needs: "a date" },
];
/** How many days ahead a list may look. */
export const DAYS: readonly number[] = [7, 14, 30, 90];

// How often a record comes back is a choice too, but nobody sorts a screen by it.
const of = (t: ScreenTable | undefined, ...types: readonly FieldRow["type"][]) => (t?.fields ?? []).filter((f) => types.includes(f.type) && !f.fixed);
export const datesOf = (t?: ScreenTable) => of(t, "date", "datetime");
/** Fields a list can be narrowed by. */
export const picksOf = (t?: ScreenTable) => of(t, "choice", "yesno");
export const numbersOf = (t?: ScreenTable) => of(t, "number");
/** The fields a kind of screen can go by. */
export const goesBy = (kind: ScreenKind, t?: ScreenTable): FieldRow[] =>
  kind === "board" ? of(t, "choice") : kind === "summary" ? [...of(t, "choice", "link", "yesno"), ...datesOf(t)] : kind === "list" ? [] : datesOf(t);
export const canShow = (kind: ScreenKind, t?: ScreenTable) => Boolean(t) && (kind === "list" || goesBy(kind, t).length > 0);
export const isDate = (t: ScreenTable | undefined, field: string) => datesOf(t).some((f) => f.id === field);
export const wordsOfField = (f?: FieldRow): (string | boolean)[] => (f?.type === "yesno" ? [true, false] : (f?.options ?? []).map((o) => o.word));

/** What a new screen of a kind shows before anything is picked: the first field no screen of that kind goes by yet. */
export function firstShows(kind: ScreenKind, t: ScreenTable, others: readonly Screen[] = []): Shows {
  const fields = goesBy(kind, t);
  const used = others.filter((s) => s.shows.kind === kind && s.shows.table === t.name).map((s) => s.shows.by ?? s.shows.date);
  const f = fields.find((x) => !used.includes(x.id)) ?? fields[0];
  return { kind, table: t.name, ...(f ? (isDate(t, f.id) ? { date: f.id } : { by: f.id }) : {}), ...(kind === "soon" ? { days: 30 } : {}) };
}

const cut = (s: string) => { const at = s.slice(0, MAX_SCREEN_NAME); return (/[\uD800-\uDBFF]$/.test(at) ? at.slice(0, -1) : at).trim(); };
// biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is taken out
export const tidyName = (s: string) => cut(s.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, " ").replace(/\s+/g, " ").trim());
const same = (s: string) => tidyName(s).toLowerCase();

/** A name for a screen, from what it shows, that no other one has. */
export function nameFor(s: Shows, tables: readonly ScreenTable[], others: readonly string[]): string {
  const t = tables.find((x) => x.name === s.table), many = t?.many ?? "", said = s.only ?? [];
  const label = t?.fields.find((f) => f.id === s.by)?.label ?? "";
  const words = said.every((w) => typeof w === "string") ? said.join(" and ") : said.length > 1 ? "" : said[0] === true ? label : `${label}: no`;
  // More words than fit on a tab say nothing on it.
  const word = said.length ? (words && words.length <= MAX_SCREEN_NAME / 2 ? words : `Some ${many}`) : s.kind === "list" ? (s.days ? "Coming up" : `All ${many}`) : KINDS.find((k) => k.kind === s.kind)?.name ?? "";
  const free = (n: string) => !others.some((o) => same(o) === same(n));
  const names = [word, s.kind === "list" && !s.only ? `${capital(many)} coming up` : `${word}: ${many}`].map(tidyName);
  for (let n = 2; ; n++) { const got = names.find(free); if (got) return got; names.push(tidyName(`${cut(word).slice(0, MAX_SCREEN_NAME - 4)} ${n}`)); }
}

/** Why the screens cannot be kept as they are, in words. */
export function screenProblem(s: Screen, all: readonly Screen[], tables: readonly ScreenTable[]): string | undefined {
  const name = same(s.name), t = tables.find((x) => x.name === s.shows.table), { kind, by, date, only, days, sum } = s.shows;
  if (!name) return "Give the screen a name.";
  if (all.some((x) => x !== s && same(x.name) === name)) return `Two screens are called “${tidyName(s.name)}”. Give one another name.`;
  if (s.own) return undefined;
  const has = (l: readonly FieldRow[], id?: string) => l.some((f) => f.id === id);
  if (!t || !canShow(kind, t) || (kind !== "list" && !has(goesBy(kind, t), by ?? date))) return `Pick what “${tidyName(s.name)}” goes by.`;
  const words = wordsOfField(picksOf(t).find((f) => f.id === by));
  if (kind === "list" && by !== undefined && (!only?.length || !only.every((w) => words.includes(w)))) return `Pick which ${t.many} “${tidyName(s.name)}” shows.`;
  if (kind === "list" && days !== undefined && !has(datesOf(t), date)) return `Pick the date “${tidyName(s.name)}” goes by.`;
  if (sum !== undefined && !has(numbersOf(t), sum)) return `Pick what “${tidyName(s.name)}” adds up.`;
  return undefined;
}

// ---- writing them --------------------------------------------------------------------------------------------

const markup = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The filters above a list: its choices, less the one that has one answer there. Those added by hand get theirs as the app runs. */
function filtersOf(s: Shows, t: ScreenTable, added: ReadonlySet<string>): string[] {
  return s.kind !== "list" && s.kind !== "soon" ? [] : of(t, "choice").map((f) => f.id).filter((id) => !added.has(id) && !(id === s.by && s.only?.length === 1)).slice(0, 3);
}

function madeText(html: string, s: Shows, t: ScreenTable, added: ReadonlySet<string>): string {
  const filters = filtersOf(s, t, added);
  const money = s.sum !== undefined && html.includes("\nconst money = ") && new RegExp(`\\bmoney\\(\\w+\\.${s.sum}\\b`).test(html);
  const said = print({
    kind: s.kind === "soon" ? "list" : s.kind, soon: s.kind === "soon" || undefined, table: s.table, by: s.by, only: s.only?.map((w) => ({ [s.by as string]: w })),
    date: s.date, days: s.days, sum: s.sum, money: money || undefined, filters: filters.length ? filters : undefined,
  }, "  ");
  // Nothing in it can close the script it stands in.
  return `madeView(${said.replace(/</g, "\\u003c")})`;
}

const list = (all: readonly string[]) => (all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} or ${all[all.length - 1]}`);
/** What a screen says with nothing on it. It names no field: that can be called something else later. */
function emptyWords(s: Shows, t: ScreenTable): readonly [string, string] {
  const many = capital(t.many), words = (s.only ?? []).filter((w) => typeof w === "string");
  if (words.length) return ["Nothing here now", `${many} marked ${list(words)} show here.`];
  if (s.only) return ["Nothing here now", `${many} show here once they fit.`];
  if (s.days) return ["Nothing coming up", `${many} with a date in the next ${s.days} days show here.`];
  return [`No ${t.many} yet`, `Add the first ${t.one}, and it shows here.`];
}

function sectionOf(id: string, s: Shows, t: ScreenTable, added: ReadonlySet<string>): string {
  const filters = Object.fromEntries(filtersOf(s, t, added).map((f) => [f, js("")]));
  return viewMarkup(id, { kind: s.kind === "soon" ? "list" : s.kind, label: "", about: "", table: t.name, filters, empty: emptyWords(s, t) } as unknown as ReadyView, true, true).trim();
}

/** The entry of a board or a calendar that came with the app, with another field to go by. */
function swapped(e: Entry, s: Shows, t: ScreenTable): string | null {
  const parts = entriesOf(e.value, 0)?.entries;
  if (!parts) return null;
  const timed = t.fields.find((f) => f.id === s.date)?.type === "datetime";
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the app's own script, whose template runs there
  const now: Record<string, string> = s.kind === "board" ? { by: JSON.stringify(s.by) } : { date: JSON.stringify(s.date), day: `(date) => ({ ${s.date}: ${timed ? "`${date}T09:00`" : "date"} })` };
  // How long one lasts was measured from the other date.
  return `{\n${parts.filter((p) => !(s.kind === "month" && p.key === "end")).map((p) => `    ${ended(now[p.key] ? `${p.key}: ${now[p.key]}` : p.text)},\n`).join("")}  }`;
}
/** An entry that a comma can follow, also when a comment ends it. */
const ended = (text: string) => (/\/\/[^\n]*$/.test(text) ? `${text}\n  ` : text);

/** The parts of the shared script a page may lack, and the function each is known by. */
const PARTS = { board: "function drawBoard(", month: "function drawMonth(", summary: "function drawSummary(", made: "function madeView(" } as const;
function withPart(html: string, name: keyof typeof PARTS): string {
  if (html.includes(PARTS[name])) return html;
  const block = [...source.matchAll(new RegExp(`^//#${name}\\n([\\s\\S]*?)^//#end\\n`, "gm"))].map((m) => m[1] ?? "").find((b) => b.includes(PARTS[name])) ?? "";
  const out = html.replace("\n// ---- A record's own page ", (m) => `\n${partsOf(block, new Set()).trim()}\n${m}`);
  return name === "made" ? out : out.replace(/(\nconst DRAW = \{ list: drawList[^}\n]*?)( ?\};)/, (_m, a: string, b: string) => `${a}, ${name}: ${{ board: "drawBoard", month: "drawMonth", summary: "drawSummary" }[name]}${b}`);
}

const shown = (open: string, is: boolean) => { const bare = open.replace(/\s+hidden(?:="[^"]*")?(?=[\s>])/, ""); return is ? bare : bare.replace(/>$/, " hidden>"); };
const openTag = (text: string, to: (open: string) => string) => text.replace(/^<[^>]*>/, to);

export type ScreensResult = { html: string } | { problem: string };
const REFUSED = "The app uses its screens in a way of its own. Ask for this change in the chat.";

/** The page with its screens as `next` has them, in that order. Says what is wrong instead when something does not work. */
export function applyScreens(html: string, next: readonly Screen[]): ScreensResult {
  const now = readScreens(html), views = viewsIn(html), page = markupIn(html);
  if (!now || !views || !page) return { problem: REFUSED };
  if (!next.length) return { problem: "An app needs at least one screen." };
  if (next.length > Math.max(MAX_SCREENS, now.screens.length)) return { problem: `An app can have ${MAX_SCREENS} screens at most.` };
  for (const s of next) { const wrong = screenProblem(s, next, now.tables); if (wrong) return { problem: wrong }; }
  if (!screensChanged(now.screens, next)) return { html };

  const used = new Set(now.screens.map((s) => s.id));
  // The page puts the filters of fields that were added by hand above a list itself.
  const added = new Map(Object.entries(declaredIn(html)).map(([t, d]) => [t, new Set(d.added ?? [])]));
  const entries: string[] = [], sections: string[] = [], tabs: string[] = [];
  for (const [i, s] of next.entries()) {
    const old = now.screens.find((x) => x.id === s.id), t = now.tables.find((x) => x.name === s.shows.table) as ScreenTable;
    const id = old?.id ?? fieldKey(/[a-z]/i.test(s.name.normalize("NFKD")) ? tidyName(s.name) : "screen", (k) => used.has(k) || k in {} || html.includes(`id="${k}"`) || html.includes(`id="${k}-`));
    used.add(id);
    const entry = views.entries.find((e) => e.key === id), section = page.sections.find((x) => x.id === id), kept = old !== undefined && showsSame(old.shows, s.shows);
    if (old && (!entry || !section)) return { problem: REFUSED };
    const value = kept ? null : s.own ? swapped(entry as Entry, s.shows, t) : madeText(html, s.shows, t, added.get(t.name) ?? new Set());
    if (!kept && value === null) return { problem: REFUSED };
    entries.push(kept ? (entry as Entry).text : `${id}: ${value}`);
    sections.push(openTag(kept || s.own ? (section?.text as string) : sectionOf(id, s.shows, t, added.get(t.name) ?? new Set()), (o) => shown(o, i === 0)));
    const label = markup(tidyName(s.name)), tab = page.nav?.tabs.find((x) => x.id === id)?.text;
    const text = !tab ? `<button type="button" role="tab" data-view="${id}" aria-selected="false">${label}</button>`
      : old?.name === tidyName(s.name) ? tab : tab.replace(/^(<button\b[^>]*>)[\s\S]*(<\/button>)$/, (_m, a: string, b: string) => a + label + b);
    tabs.push(openTag(text, (o) => o.replace(/\baria-selected="[^"]*"/, `aria-selected="${i === 0}"`)));
  }

  const cuts: { at: number; end: number; to: string }[] = [{ at: views.at, end: views.end, to: `{\n${entries.map((e) => `  ${ended(e)},\n`).join("")}}` }];
  const old = page.sections;
  // Each stands where one stood; what is over goes after the last, and a place that is left over closes.
  for (const [i, p] of old.entries()) {
    const to = i === old.length - 1 ? sections.slice(i).join("\n  ") : sections[i] ?? "";
    cuts.push({ at: p.at, end: p.end, to });
  }
  const nav = (open: string) => `${shown(open, tabs.length > 1)}\n${tabs.map((t) => `    ${t}\n`).join("")}  </nav>`;
  if (page.nav) cuts.push({ at: page.nav.at, end: page.nav.end, to: nav(page.nav.open) });
  else {
    const before = html.search(/<p class="examples"/), at = before < 0 || before > (old[0]?.at ?? 0) ? (old[0]?.at ?? 0) : before;
    cuts.push({ at, end: at, to: `${nav('<nav class="view-tabs" role="tablist" aria-label="Views">')}\n  ` });
  }
  let out = html;
  for (const c of cuts.sort((a, b) => b.at - a.at || b.end - a.end)) out = out.slice(0, c.at) + c.to + out.slice(c.end);

  for (const gone of now.screens.filter((s) => !next.some((x) => x.id === s.id))) {
    // The line to type into is one of its own: without it, nothing listens to it.
    out = out.replace('$("quick-form").addEventListener(', () => (page.sections.find((s) => s.id === gone.id)?.text.includes('id="quick-form"') ? '$("quick-form")?.addEventListener(' : '$("quick-form").addEventListener('));
    const at = viewsIn(out), rest = at ? out.slice(out.indexOf("<script", out.indexOf("<body")), at.at) + out.slice(at.end) : out;
    if (new RegExp(`["'\`#]${gone.id}-|\\bshow\\(["'\`]${gone.id}["'\`]\\)|\\bVIEWS(?:\\.${gone.id}\\b|\\[["'\`]${gone.id}["'\`]\\])`).test(rest)) return { problem: `Something else in the app opens “${gone.name}”. Ask to take it away in the chat.` };
  }
  if (next.some((s) => !s.own)) {
    for (const k of ["board", "month", "summary"] as const) if (next.some((s) => !s.own && s.shows.kind === k)) out = withPart(out, k);
    out = withPart(out, "made");
    // A new one starts with what the screen shows. An app composed before this said nothing of it.
    out = out.replace('() => edit(VIEWS[view].table));', () => "() => edit(VIEWS[view].table, null, VIEWS[view].given));");
  }
  // Read back as it will be the next time: a page that cannot be is not kept.
  const got = readScreens(out);
  return got && got.screens.length === next.length && got.screens.every((s, i) => s.name === tidyName(next[i]?.name ?? "") && showsSame(s.shows, next[i]?.shows as Shows)) ? { html: out } : { problem: REFUSED };
}

// ---- what changed ----------------------------------------------------------------------------------------------

const flat = (s: Shows) => JSON.stringify([s.kind, s.table, s.by, s.date, s.only, s.days, s.sum]);
export const showsSame = (a: Shows, b: Shows) => flat(a) === flat(b);

/** Each change from one state to another, in a few words. */
function changesOf(from: readonly Screen[], to: readonly Screen[], tables: readonly ScreenTable[]): string[] {
  const out: string[] = [];
  for (const s of to) {
    const was = from.find((x) => x.id === s.id), name = tidyName(s.name);
    if (!was) { out.push(`add ${name}, ${showsWords(s.shows, tables)}`); continue; }
    if (was.name !== name) out.push(`rename ${was.name} to ${name}`);
    if (!showsSame(was.shows, s.shows)) out.push(`${name} shows ${showsWords(s.shows, tables)}`);
  }
  for (const s of from) if (!to.some((x) => x.id === s.id)) out.push(`remove ${s.name}`);
  const isNew = (s: Screen) => !from.some((x) => x.id === s.id);
  const order = (l: readonly Screen[], other: readonly Screen[]) => l.filter((s) => other.some((x) => x.id === s.id)).map((s) => s.id).join();
  if (order(from, to) !== order(to, from) || to.some((s, i) => isNew(s) && to.slice(i + 1).some((x) => !isNew(x)))) out.push("change their order");
  return out;
}
export const screensChanged = (from: readonly Screen[], to: readonly Screen[]): boolean => changesOf(from, to, []).length > 0;
/** The step's words in the chat: "Change its screens: add Waiting, tasks whose Status is Open". */
export const screensAsk = (now: AppScreens, to: readonly Screen[]): string => `Change its screens: ${changesOf(now.screens, to, now.tables).join("; ")}`;
