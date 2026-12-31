// What is new in a ready-made app, for a copy that draws its page in a way of its own (docs/design/builder-ready.md, "Apps people already
// use"). since.ts comes first and puts single things into the pages that Mini still composes. Any other copy (one made in the first days, a
// team app with a page drawn by hand, one that was redesigned), and a list with more news than that, is joined here with the app of today: the page as it was taken is known, so what the person
// changed since and what Mini changed since both go in, and where both changed the same lines the person's stay. Nothing is offered that
// would lose a field people saved in, something the person added, or a part that the page still needs. No model runs, no record is touched. Pure.
import { checkApp } from "../app/check";
import type { AppHeader } from "../app/format";
import { lossesBetween } from "../app/keeps";
import { lostBetween } from "../app/kept";
import { readStyle, type Style, styleElement } from "../app/look";
import { readTables } from "../app/records";
import type { FieldWord } from "../fieldRows";
import { type Def, declare, declared, plainName, readFields } from "../fieldsEdit";
import type { Idea } from "../ideas";
import { renameInPage } from "../naming";
import { readScreens } from "../screensRead";
import { starterOffers, withChoices } from "../starterChoices";
import { mergeHeader, mergeMine } from "../teamMerge";

export interface Copy { html: string; header: AppHeader }
/** What the offer is about, in the person's words. */
export interface News { comes: string[]; goes: string[]; softer: boolean }
export interface Renewed { html: string; header: AppHeader; news: News; idea: Idea }

const text = (x: unknown) => JSON.stringify(x) ?? "";
const isMap = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** A declaration is data, so it is joined by what it says and not by its lines. What the person changed or took away stays so. */
function mergeSaid(base: unknown, mine: unknown, theirs: unknown): unknown {
  if (text(mine) === text(base)) return theirs;
  if (text(theirs) === text(base)) return mine;
  if (isMap(mine) && isMap(theirs)) {
    const was = isMap(base) ? base : {}, out: Record<string, unknown> = {};
    // In the order the person has them, and what is new after that.
    for (const key of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
      const got = mergeSaid(was[key], mine[key], theirs[key]);
      if (got !== undefined) out[key] = got;
    }
    return out;
  }
  if (Array.isArray(mine) && Array.isArray(theirs)) {
    const was = new Set((Array.isArray(base) ? base : []).map(text)), have = new Set(mine.map(text));
    return [...mine, ...theirs.filter((x) => !was.has(text(x)) && !have.has(text(x)))];
  }
  // "choice: New | Done": the person's words, and those that are new since.
  if (typeof mine === "string" && typeof theirs === "string" && typeof base === "string") {
    const read = (s: string) => /^(\s*(?:required\s+)?choice[^:]*:)([^|]*(?:\|[^|]*)+)$/.exec(s), [b, m, t] = [base, mine, theirs].map(read);
    if (b && m && t) { const cut = (s = "") => s.split("|").map((w) => w.trim()); return `${m[1]} ${(mergeSaid(cut(b[2]), cut(m[2]), cut(t[2])) as string[]).join(" | ")}`; }
  }
  return mine;
}

const STYLE = /<style\b[^>]*\bdata-mini-style=[^>]*>[\s\S]*?<\/style\s*>/i;
const HERE = "<!-- mini:style -->";
/** Everything else a page says about how it looks. */
const ownCss = (html: string) => [...html.replace(STYLE, "").matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)].map((m) => m[1]).join("\n");

/** The person's colour, font and spacing. The softer look comes with an app whose look nobody changed. */
function lookFor(base: Copy, mine: Copy, today: string): Style | null {
  const was = readStyle(base.html), own = readStyle(mine.html), now = readStyle(today);
  if (!own || !now || !was) return own;
  const { soft: _soft, ...plain } = own;
  const kept = own.layout === was.layout && own.density === was.density && own.display === was.display && ownCss(base.html) === ownCss(mine.html);
  return { ...plain, layout: own.layout === was.layout ? now.layout : own.layout, ...(own.soft || (kept && now.soft) ? { soft: true as const } : {}) };
}

/** Names declared by the script at its left edge, and ids in the page: what other lines go by. */
function given(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/^(?:async )?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)|^(?:const|let|var)\s*[{[]([^=\n]*)[}\]]\s*=/gm)) {
    if (m[1]) out.push(m[1]);
    else for (const part of (m[2] ?? "").split(",")) { const name = /([A-Za-z_$][\w$]*)\s*$/.exec(part.replace(/=.*/, ""))?.[1]; if (name) out.push(name); }
  }
  for (const m of html.matchAll(/\sid="([^"$]+)"/g)) out.push(`#${m[1]}`);
  return out;
}
/** Something is there twice, or is still used and is not there: the two pages do not work as one. */
function apart(out: string, mine: string, theirs: string): string | null {
  const from = [mine, theirs], own = new Set(given(mine));
  const there = given(out), has = new Set(there), most = new Map<string, number>();
  for (const page of from) { const n = new Map<string, number>(); for (const k of given(page)) n.set(k, (n.get(k) ?? 0) + 1); for (const [k, c] of n) most.set(k, Math.max(most.get(k) ?? 0, c)); }
  const n = new Map<string, number>();
  for (const k of there) { const c = (n.get(k) ?? 0) + 1; n.set(k, c); if (c > (most.get(k) ?? 1)) return `twice ${k}`; }
  const code = (html: string) => html.replace(/^\s*(?:\/\/|\/?\*).*$/gm, ""), now = code(out), was = code(mine);
  const used = (k: string, html: string) => (k.startsWith("#") ? html.includes(`$("${k.slice(1)}")`) || html.includes(`getElementById("${k.slice(1)}")`) : new RegExp(`(?<![\\w$."'\`-])${k.replace(/\$/g, "\\$")}(?=\\(|\\.|\\[)`).test(html));
  for (const k of most.keys()) {
    // One that the person's page is without already does it no harm.
    if (!has.has(k) && used(k, now) && (own.has(k) || !used(k, was))) return `missing ${k}`;
  }
  return null;
}

/** The page of today as the copy was taken: under its name, with what was picked before it opened (core/starterChoices.ts). That is no news. */
function dressed(base: Copy, today: Copy): string | null {
  const was = readFields(base.html)?.byHand ? readFields(base.html) : null, now = was && readFields(today.html);
  let page: Copy = today;
  if (was && now) {
    const defs = declared(base.html) ?? {}, words: Record<string, FieldWord[]> = {}, hidden: string[] = [];
    for (const t of was.tables) {
      const to = now.tables.find((x) => x.name === t.name);
      hidden.push(...t.hidden.filter((f) => to?.rows.some((r) => r.id === f.id && !r.stays)).map((f) => `${t.name}.${f.id}`));
      for (const [field, olds] of Object.entries(defs[t.name]?.was ?? {})) {
        const old = new Map(Object.entries(olds).map(([before, after]) => [after, before]));
        words[`${t.name}.${field}`] = (t.rows.find((r) => r.id === field)?.options ?? []).map((o) => ({ id: `${field}|${old.get(o.word) ?? o.word}`, word: o.word }));
      }
    }
    // A screen that is not there was left out before the app opened, but for one of a table that came later.
    const has = new Set(readScreens(base.html)?.screens.map((x) => x.id)), then = new Set(Object.keys(defs)), without = has.size ? (readScreens(today.html)?.screens ?? []).filter((x) => !has.has(x.id) && then.has(x.shows.table)).map((x) => x.id) : [];
    const got = withChoices(page, { hidden, words, without, empty: !starterOffers(base).examples });
    if ("problem" in got) return null;
    page = got;
  }
  return renameInPage(page.html, [today.header.name], base.header.name);
}

/** What the script of today can do, by what stands in it. */
const CAN: readonly (readonly [has: string, words: string])[] = [
  ["savedViews(", "Save a search and its filters as a view, and select several at once"],
  ["mini.handed", "Hand something over to a teammate, and their name goes with it"],
  ["readsOnce()", "Stays quick with many records"],
  ["changeLater(", "Change a booking on all later weeks at once, or remove the later ones"],
  ["renewsOn(r) {", "A contract you keep goes on to its next year by itself"],
  ["live(h)", "Stop a habit and keep its year"],
];

const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const and = (parts: readonly string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0] ?? "");
const isSoft = (html: string) => Boolean(readStyle(html)?.soft);

/** What `to` has that `from` has not, and what goes, in words. */
export function newsOf(from: string, to: string): News {
  // A page drawn by hand has fields that it sets by itself, and says no name for those.
  const had = readTables(from).tables, comes: string[] = [], byHand = readFields(to)?.byHand;
  for (const t of readTables(to).tables) {
    const was = had.find((x) => x.name === t.name);
    if (!was) { comes.push(`A list of ${t.many}`); continue; }
    const known = new Set([...was.fields, ...(was.hidden ?? [])].map((f) => f.name)), fresh = t.fields.filter((f) => !known.has(f.name) && (byHand || f.label)).map((f) => f.label ?? plainName(f.name));
    if (fresh.length) comes.push(`${upper(and(fresh))}, for each ${t.one}`);
  }
  // A window's own Close is no news, and a view is said by the word on its tab.
  const seen = lostBetween(to, from, { said: "", restyled: true }).filter((l) => l.what && !/^the “(close|cancel)” button$/i.test(l.what)), tabOf = (view = "") => new RegExp(`data-view="${view.replace(/\W/g, ".")}"[^>]*>([^<]+)<`, "i").exec(to)?.[1]?.trim().toLowerCase() ?? view.toLowerCase(), tabs = new Set(seen.map((l) => /^the “(.+)” tab$/.exec(l.what)?.[1]?.toLowerCase()).filter(Boolean));
  comes.push(...new Set(seen.filter((l) => ["view", "control", "part"].includes(l.kind) && !tabs.has(tabOf(/^the (.+) view$/.exec(l.what)?.[1]))).map((l) => upper(l.what))));
  comes.push(...CAN.filter(([has]) => to.includes(has) && !from.includes(has)).map(([, words]) => words));
  const goes = [...new Set(lostBetween(from, to, { said: "", restyled: true }).filter((l) => l.what && l.kind !== "part").map((l) => upper(l.what)))];
  return { comes, goes, softer: isSoft(to) && !isSoft(from) };
}

/** What the step says in the chat, as the person would have asked for it. */
export const renewAsk = (name: string) => `Bring in what's new in ${name}`;

export interface RenewOf {
  /** The first version of the copy, as it was taken. */
  base: Copy;
  /** The copy as it is. */
  mine: Copy;
  /** The same ready-made app as it is offered now, and what it is called there. */
  today: Copy;
  name: string;
  /** Versions that had this once and were taken back: the same is not offered again. */
  had?: readonly string[];
}

/** The copy with what is new in it, or why there is no offer. */
export function renewal({ base, mine, today, name, had = [] }: RenewOf): Renewed | { no: string } {
  const now = dressed(base, today);
  if (now === null) return { no: "its first choices" };
  // Under one name in all three: the person's.
  const named = (html: string) => renameInPage(html, [base.header.name], mine.header.name);
  const pages = [named(base.html), mine.html, named(now)] as const, said = pages.map(declared);
  if (pages[0] === pages[2]) return { no: "the same" };
  if (said.some(Boolean) && !said.every(Boolean)) return { no: "what it keeps is said another way" };
  const look = lookFor(base, mine, now), rest = pages.map((html, i) => (said[i] ? declare(html, {}) : html).replace(STYLE, HERE)) as [string, string, string];
  let html = mergeMine(...rest);
  if (html.split(HERE).length !== (look ? 2 : 1)) return { no: "its look" };
  if (look) html = html.replace(HERE, () => styleElement(look));
  if (said[1]) html = declare(html, mergeSaid(said[0], said[1], said[2]) as Record<string, Def>);
  if (readTables(html).problems.length) return { no: `its fields: ${text(readTables(html).problems[0])}` };
  const out = { html, header: mergeHeader(base.header, mine.header, today.header) };
  const errors = (c: Copy) => checkApp(c.html, c.header).filter((x) => x.severity === "error");
  if (errors(out).length > errors(mine).length) return { no: `check: ${errors(out)[0]?.message}` };
  const loss = lossesBetween(mine.html, html)[0];
  if (loss) return { no: `it would lose ${loss.what}` };
  const wrong = apart(html, pages[1], pages[2]);
  if (wrong) return { no: wrong };
  // What the person added or changed is all there. What only Mini's own version took out may go, and is named.
  const what = { said: "", restyled: true }, minis = new Set(lostBetween(pages[0], pages[2], what).map((l) => l.told)), own = lostBetween(mine.html, html, what).find((l) => !minis.has(l.told));
  if (own) return { no: `it would lose: ${own.told}` };
  const news = newsOf(mine.html, html), nothing = (n: News) => !n.comes.length && !n.softer;
  if (nothing(news)) return { no: "nothing to name" };
  if (had.some((v) => nothing(newsOf(v, html)))) return { no: "taken back" };
  return {
    ...out, news,
    idea: { id: "renewed", key: `renewed:${[...news.comes, news.softer ? "look" : ""].join("|")}`, ask: `See what's new in ${name}`, why: "This ready-made app has more now than when you took it. What you put in and what you changed stay." },
  };
}
