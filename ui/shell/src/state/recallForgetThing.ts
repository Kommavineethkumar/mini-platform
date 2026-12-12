// Half-remembered, Forget this thing (labs.recall; docs/design/mini-vision/command.html#recall: "a history of what each pane
// showed ... To forget: this page's Forget button"). Round fifty-one forgets a whole layout; this forgets one thing the
// record kept (a file, a site, a note, a title) from every layout it stood in, and keeps the layouts: the pane where it
// stood keeps only its app and view, the way a private view is kept. Pure: the store (state/layoutRecallStore.ts) runs it
// on the person's press, writes the smaller record, and holds what it took out in memory only, for Undo.
//
// What counts as the same thing: a view of the same app that shares any of what the sketch shows to name it. That is its
// kept params (without the host's sender stamps), its kept title, or its kept file name or site. So "Browser,
// example.com" forgets every page of that site the record kept, which is what the row says, and errs toward forgetting more.
import type { RecallEntry, RecallRecord, RecallView } from "./layoutRecall";
import { pruneRecall } from "./layoutRecall";
import { viewPlace } from "./recallBeside";

/** Sender stamps the host or the shell adds to params: they say who sent the view, not what it was. */
const STAMPS = new Set(["from", "intent"]);

/** What names a view's thing, as marks: its kept params, title and file or site. Empty for a view that kept none. */
export function thingMarks(v: RecallView): string[] {
  const own = Object.entries(v.params ?? {}).filter(([k]) => !STAMPS.has(k)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const out: string[] = [];
  if (own.length) out.push(`p:${JSON.stringify(own)}`);
  if (v.title) out.push(`t:${v.title}`);
  const place = viewPlace({ ...v, params: Object.fromEntries(own) });
  if (place) out.push(`s:${place.toLowerCase()}`);
  return out;
}

/** Does this view keep anything that names a thing (so there is something to forget beyond its app)? */
export const keepsThing = (v: RecallView): boolean => thingMarks(v).length > 0;

/** Is `v` the same thing as `target`: the same app and at least one shared mark? */
export function sameThing(v: RecallView, target: RecallView): boolean {
  if (v.appId !== target.appId) return false;
  const want = new Set(thingMarks(target));
  return want.size > 0 && thingMarks(v).some((m) => want.has(m));
}

/** The view with its kept params and title taken out: its app, view, name and who stay (and its column or dock place). */
function bare<T extends RecallView>(v: T): T {
  const { params: _p, title: _t, ...rest } = v;
  return rest as T;
}

/**
 * The record with every view that is the same thing as `target` stripped to its app. `before` holds each changed entry as
 * it was (oldest first), for Undo; `views` counts the panes stripped. The same record when nothing kept it.
 */
export function forgetThing(r: RecallRecord, target: RecallView): { record: RecallRecord; before: RecallEntry[]; views: number } {
  const before: RecallEntry[] = [];
  let views = 0;
  const entries = r.entries.map((e) => {
    const strip = <T extends RecallView>(v: T): T => {
      if (!sameThing(v, target)) return v;
      hit++;
      return bare(v);
    };
    let hit = 0;
    const panes = e.panes.map(strip);
    const dock = e.dock ? strip(e.dock) : undefined;
    if (!hit) return e;
    before.push(e);
    views += hit;
    return { ...e, panes, ...(dock ? { dock } : {}) };
  });
  return before.length ? { record: { entries }, before, views } : { record: r, before, views };
}

/**
 * Undo a forget: each entry in `before` that the record still holds (by id) is put back as it was, keeping the later of the
 * two end times, since the layout may have stood longer meanwhile. Entries the record no longer holds stay gone.
 */
export function unforgetThing(r: RecallRecord, before: readonly RecallEntry[], now: number): RecallRecord {
  const by = new Map(before.map((e) => [e.id, e]));
  let changed = false;
  const entries = r.entries.map((e) => {
    const was = by.get(e.id);
    if (!was) return e;
    changed = true;
    return { ...was, until: Math.max(was.until, e.until) };
  });
  return changed ? pruneRecall({ entries }, now) : r;
}

/** Said after the press: "Forgot Reader, q3-report.pdf from your layout history (in 3 layouts). Those layouts keep only Reader there." */
export function forgotThingLine(label: string, app: string, layouts: number): string {
  return `Forgot ${label} from your layout history${layouts > 1 ? ` (in ${layouts} layouts)` : ""}. ${layouts > 1 ? "Those layouts keep" : "Its layout keeps"} only ${app} there.`;
}
