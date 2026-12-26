// Two people's changes to one app, put together (docs/design/builder-team-apps.md). Both started from the same version: what each of
// them changed after it is found line by line, and both sets of changes go into one page. Nothing is guessed. Where they changed the
// same lines, or both added something under one name, there is no version with both, and the person chooses. Pure.
import { checkApp } from "./app/check";
import type { AppHeader, AppPermission } from "./app/format";
import type { TeamPage } from "./teamApps";
import type { AppDraft } from "./types";

/** Lines `from` up to `to` of the older text have become `lines`. */
interface Change { from: number; to: number; lines: string[] }
/** Above this many comparisons the middle that differs counts as one change. */
const MAX_CELLS = 4_000_000;

/** What was changed from `a` to `b`, in order. */
function changes(a: readonly string[], b: readonly string[]): Change[] {
  let head = 0, tail = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const n = a.length - head - tail, m = b.length - head - tail;
  if (!n && !m) return [];
  if (!n || !m || n * m > MAX_CELLS) return [{ from: head, to: head + n, lines: b.slice(head, head + m) }];
  // The longest run of lines that both have, filled from the end. n*m is bounded, so the shorter side fits 16 bits.
  const w = m + 1, t = new Uint16Array((n + 1) * w);
  for (let x = n - 1; x >= 0; x--) for (let y = m - 1; y >= 0; y--) t[x * w + y] = a[head + x] === b[head + y] ? t[(x + 1) * w + y + 1] + 1 : Math.max(t[(x + 1) * w + y], t[x * w + y + 1]);
  const out: Change[] = [];
  let i = 0, j = 0, now: Change | undefined;
  while (i < n || j < m) {
    if (i < n && j < m && a[head + i] === b[head + j]) { now = undefined; i++; j++; continue; }
    if (!now) { now = { from: head + i, to: head + i, lines: [] }; out.push(now); }
    if (i < n && (j === m || t[(i + 1) * w + j] >= t[i * w + j + 1])) now.to = head + ++i;
    else now.lines.push(b[head + j++]);
  }
  return out;
}
const same = (x: Change, y: Change) => x.from === y.from && x.to === y.to && x.lines.length === y.lines.length && x.lines.every((l, i) => l === y.lines[i]);

/** Both sets of changes in one text; null where they changed the same lines, or lines beside each other, in different ways. */
export function mergeText(base: string, mine: string, theirs: string): string | null {
  const from = base.split("\n"), a = changes(from, mine.split("\n")), b = changes(from, theirs.split("\n"));
  const all: Change[] = [...a];
  for (const c of b) {
    const near = a.filter((x) => x.from <= c.to && c.from <= x.to);
    if (!near.length) all.push(c);
    else if (near.length !== 1 || !same(near[0], c)) return null;
  }
  const out: string[] = [];
  let at = 0;
  for (const c of all.sort((x, y) => x.from - y.from)) { out.push(...from.slice(at, c.from), ...c.lines); at = c.to; }
  return [...out, ...from.slice(at)].join("\n");
}

/** How often each name is given in a page: an element's id, or something its script declares. */
function names(html: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of html.matchAll(/\bid="([^"]+)"|\b(?:const|let|var|class|function)\s+([A-Za-z_$][\w$]*)/g)) { const k = m[1] !== undefined ? `#${m[1]}` : m[2]; out.set(k, (out.get(k) ?? 0) + 1); }
  return out;
}
/** Each of them added something under this name: together the page would have it twice. */
function twice(base: string, mine: string, theirs: string, both: string): boolean {
  const [b, m, t] = [base, mine, theirs].map(names), of = (x: Map<string, number>, k: string) => x.get(k) ?? 0;
  return [...names(both)].some(([k, n]) => of(m, k) > of(b, k) && of(t, k) > of(b, k) && n > Math.max(of(m, k), of(t, k)));
}

/** What an app asks for, with what each side added and without what either took away. Where both changed one, it has both's hosts. */
function mergeAsks<T extends { id: string; hosts?: string[] }>(base: readonly T[] = [], mine: readonly T[] = [], theirs: readonly T[] = []): T[] {
  const find = (list: readonly T[], id: string) => list.find((x) => x.id === id), text = (x: T | undefined) => JSON.stringify(x ?? null);
  return [...new Set([...mine, ...theirs].map((x) => x.id))].flatMap((id): T[] => {
    const b = find(base, id), m = find(mine, id), t = find(theirs, id);
    if (text(m) === text(b)) return t ? [t] : [];
    if (text(t) === text(b) || !t) return m ? [m] : [];
    if (!m) return [t];
    const hosts = [...new Set([...(m.hosts ?? []), ...(t.hosts ?? [])])];
    return [{ ...m, ...(hosts.length ? { hosts } : {}) }];
  });
}
const mergeHeader = (base: AppHeader, mine: AppHeader, theirs: AppHeader): AppHeader => {
  const { uses: _mine, ...rest } = mine, uses = mergeAsks(base.uses, mine.uses, theirs.uses);
  const ids = (h: AppHeader) => h.permissions.map((id) => ({ id }));
  return { ...rest, permissions: mergeAsks<{ id: AppPermission }>(ids(base), ids(mine), ids(theirs)).map((p) => p.id), ...(uses.length ? { uses } : {}) };
};

/** `page` has both people's changes. "same": they changed the same part. "gone": the version that they both started from is not kept. */
export type Together = { page: TeamPage } | "same" | "gone";

/** The app as it is here and a teammate's page, both made from version `since` of the app. `kept` is that version's page where it is not
 *  among the app's own: what it asked for is not known then, so nothing that either asks for is left out. */
export function together(app: AppDraft, since: string, theirs: TeamPage, kept?: string): Together {
  const turn = app.turns.find((t) => t.sha === since), base = app.snapshots[since] ?? kept;
  if (base === undefined) return "gone";
  const html = mergeText(base, app.html, theirs.html);
  if (html === null || twice(base, app.html, theirs.html, html)) return "same";
  const page = { header: mergeHeader(turn ? turn.header ?? app.header : { ...app.header, permissions: [], uses: [] }, app.header, theirs.header), html };
  // Together they may be what neither is alone, such as too big: then there is no such version either.
  const wrong = (p: TeamPage) => checkApp(p.html, p.header).filter((x) => x.severity === "error").length;
  return wrong(page) > Math.max(wrong(app), wrong(theirs)) ? "same" : { page };
}
