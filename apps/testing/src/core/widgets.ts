// The "Tests" widget and the two lists other callers may read: names and whether it passed, nothing else.
import { type Book, dayWord, runPart, truth } from "./history";
import { labelOf } from "./address";
import type { Collection } from "./types";

export interface Row { c: Collection; book: Book }
/** "3 requests", "1 page check", "2 requests and 1 page check". */
export function sayTests(c: Collection): string {
  const pages = c.requests.filter((r) => r.page).length, reqs = c.requests.length - pages, n = (k: number, one: string) => (k ? [`${k} ${one}${k === 1 ? "" : "s"}`] : []);
  return [...n(reqs, "request"), ...n(pages, "page check")].join(" and ") || "No requests";
}
const nameOr = (c: Collection): string => c.name.trim() || "Collection";

export interface WidgetItem { id: string; title: string; subtitle: string; icon: string; badge?: string; tint?: "ok" | "danger"; private: true; open: { app: string; view: string; params: { collection: string } } }
export function testsWidget(rows: readonly Row[], now: number, app: string, limit = 6) {
  const ran = rows.filter((r) => r.c.requests.length);
  if (!ran.length) return { kind: "empty" as const, title: "Tests", updatedAt: now, empty: { text: "No tests yet. Open Tests and send a first request.", icon: "send" }, glance: { text: "No tests yet", icon: "check" } };
  const items = ran.map(({ c, book }): WidgetItem & { rank: number; part: boolean } => {
    const last = book.runs[book.runs.length - 1], said = truth(book.runs, now), part = !!last && runPart(last), bad = last && !part ? last.total - last.passed : 0;
    return {
      id: c.id, title: nameOr(c), private: true, open: { app, view: "main", params: { collection: c.id } },
      subtitle: last && said ? `${last.passed} of ${last.total} passed · ${said.text}` : `${sayTests(c)}, not run yet`,
      icon: !last ? "play" : bad ? "warn" : part ? "info" : "check", ...(last ? { badge: bad ? `${bad} failed` : part ? `${last.skipped} not run` : "Passed", ...(part ? {} : { tint: bad ? "danger" as const : "ok" as const }) } : {}),
      rank: bad ? 0 : last ? 1 : 2, part,
    };
  }).sort((a, b) => a.rank - b.rank);
  const failing = items.filter((i) => i.rank === 0).length, never = items.every((i) => i.rank === 2), partly = items.some((i) => i.part);
  return {
    kind: "list" as const, title: "Tests", updatedAt: now, items: items.slice(0, limit).map(({ rank: _rank, part: _part, ...i }) => i),
    ...(items.length > limit ? { footer: { text: `${items.length - limit} more`, open: { app, view: "main" } } } : {}),
    glance: { text: failing ? `${failing} failing` : never ? "Not run yet" : partly ? "Not all run" : "All passing", icon: failing ? "warn" : partly ? "info" : "check", ...(never || (partly && !failing) ? {} : { tint: failing ? "danger" as const : "ok" as const }) },
  };
}

const nameIn = (c: Collection, id: string): string => { const r = c.requests.find((x) => x.id === id); return r ? labelOf(r) : "Request"; };
export const collectionsList = (list: readonly Collection[]) => ({ collections: list.map((c) => ({ id: c.id, name: nameOr(c), requests: c.requests.map((r) => ({ id: r.id, name: labelOf(r), checks: r.checks.length })) })) });
export const resultsList = (rows: readonly Row[], now: number) => ({
  collections: rows.map(({ c, book }) => {
    const last = book.runs[book.runs.length - 1], said = truth(book.runs, now);
    return { id: c.id, name: nameOr(c), ...(last ? { ranAt: last.at, tookMs: last.ms, passed: last.passed, total: last.total, history: said?.text ?? "", requests: last.facts.map((f) => ({ name: nameIn(c, f.r), passed: f.ok })) } : {}) };
  }),
});

/** "Run a set of tests" in the command bar. */
export function setsScreen(rows: readonly Row[], now: number) {
  return {
    screen: "list" as const, placeholder: "Find a collection",
    items: rows.filter((r) => r.c.requests.length).slice(0, 100).map(({ c, book }) => {
      const last = book.runs[book.runs.length - 1];
      return {
        id: c.id, title: nameOr(c).slice(0, 200), subtitle: `${sayTests(c)}${last ? `, last run ${dayWord(last.at, now)}` : ""}`, icon: "play",
        tags: last ? [last.passed === last.total ? { text: "Passed", tone: "ok" as const } : runPart(last) ? { text: `${last.skipped} not run` } : { text: `${last.total - last.passed} failed`, tone: "danger" as const }] : [],
        actions: [
          { do: "run" as const, title: "Run all", icon: "play", action: "testing.run.v1", input: { collection: c.id }, after: "refresh" as const },
          { do: "open" as const, title: "Open in Tests", icon: "popout", view: "main", params: { collection: c.id } },
        ],
      };
    }),
    empty: { title: "No tests yet", text: "Open Tests to send a first request and add checks." },
  };
}

const FOUND = 200;
/** What the command bar finds: a collection, and each request in it by its own name. Return opens it, and nothing is sent. An address is not on a row: it may hold a key. */
export function findScreen(list: readonly Collection[]) {
  const item = (id: string, title: string, subtitle: string, icon: string, words: string, open: string, params: Record<string, string>) =>
    ({ id, title: title.slice(0, 200), subtitle: subtitle.slice(0, 200), icon, keywords: [words], actions: [{ do: "open" as const, title: open, view: "main", params }] });
  const sets = list.map((c) => item(`set:${c.id}`, nameOr(c), sayTests(c), "folder", "collection", "Open the collection", { collection: c.id }));
  const requests = list.flatMap((c) => c.requests.map((r) => item(`request:${r.id}`, labelOf(r), `${r.page ? "Page check" : r.method} · ${nameOr(c)}`, r.page ? "globe" : "send", r.page ? "page" : "request", r.page ? "Open the page check" : "Open the request", { request: r.id })));
  return {
    screen: "list" as const, placeholder: "Find a request", items: [...sets, ...requests].slice(0, FOUND),
    empty: { title: "No tests yet", text: "Open Tests to send a first request and add checks." },
  };
}

/** The one a person means: its id, its name in any case, or part of a name that only one has. */
export function findCollection(list: readonly Collection[], said: string): Collection | undefined {
  const w = said.trim().toLowerCase(), by = (f: (name: string) => boolean) => { const hit = list.filter((c) => f(nameOr(c).toLowerCase())); return hit.length === 1 ? hit[0] : undefined; };
  return w ? list.find((c) => c.id === said.trim()) ?? by((n) => n === w) ?? by((n) => n.includes(w)) : undefined;
}
export const noCollection = (list: readonly Collection[]): string => list.length
  ? `Tests found no single collection by that name. You have ${list.slice(0, 5).map((c) => `“${nameOr(c).slice(0, 60)}”`).join(", ")}${list.length > 5 ? ` and ${list.length - 5} more` : ""}.`
  : "There are no collections in Tests yet. Open Tests to send a first request.";
