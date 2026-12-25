// One surface (labs `surface`, core setting `labs.surface`; CONTRACT § 5 "One surface"). A note in Notes, a sticky on a
// Canvas board and a card on the Team board's personal board can be one object shown up to three ways: editing it in one place
// updates the others, and each place shows where else it lives. The shell keeps which items are the same object, on this device only; each app keeps its own item as it always
// did and is told the object's text. Shared by `@mini/sdk` (`mini.surface`) and the shell, which checks every message here.
//
// App → shell (posted, no answer):
//   surface.hello                         this view can show linked items now (and can take one); send me the state
//   surface.put   {place, text, to}       put my item on `to` (another app) as the same object, not a copy
//   surface.edit  {id, text}              my item of object `id` changed to `text`
//   surface.seen  {id, rev}               my item now shows object `id` as of `rev`
//   surface.unlink {id, why}              my item is no longer part of `id` ("copy": made a separate copy; "deleted")
//   surface.restore {id, place}           my item deleted from `id` is back (the person's Undo): let it rejoin, if it still can
//   surface.open  {id, app}               the person pressed "Also on …": open the object in `app`
//   surface.long  {id, long}              my item is now longer than an object carries (or no longer is), so the others are behind
//   surface.choose {id, rev, pick}        two versions were kept: the person keeps this one (0 the one shown now, 1 on the others)
// Shell → app (commands, `mini.handle`):
//   surface.state {on, objects}           every object with an item in this app, its text and where else it lives
//   surface.take  {id, text}              make an item for object `id` with `text`; answer {place} or {refused}

import * as MINI from "./appIds.ts";

/** Apps that take part, by app id: Notes, Canvas and the Team board (its personal board on this device only). */
export const SURFACE_APPS: readonly string[] = [MINI.notes, MINI.canvas, MINI.teamboard];
export const isSurfaceApp = (app: unknown): app is string => typeof app === "string" && SURFACE_APPS.includes(app);

/** The longest text an object carries: what a Canvas sticky holds (apps/canvas model MAX_TEXT). */
export const SURFACE_TEXT_MAX = 4000;
/**
 * How long the shell waits for an app to answer `surface.take`. An app may ask the person first (the Team board asks which
 * column the card goes in), so it closes its own question before this and answers `{refused}`.
 */
export const SURFACE_TAKE_WAIT_MS = 120_000;
/** At most this many other versions of an object wait for the person to choose; the oldest goes first. */
export const SURFACE_OTHERS_MAX = 5;
/** The longest name of where an item lives ("Launch canvas"). */
export const SURFACE_WHERE_MAX = 60;
const ID_MAX = 200;
const OBJ_ID = /^obj_[a-z0-9]{4,24}$/;
const PARAM_KEY = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
/** View param values are ids only: letters, digits and `_ . : -`, never words, an address or a path. */
const PARAM_TOKEN = /^[A-Za-z0-9_.:-]{1,64}$/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this strips
const CONTROL = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/;
const CONTROLS = new RegExp(CONTROL.source, "g");

export const isSurfaceId = (v: unknown): v is string => typeof v === "string" && OBJ_ID.test(v);

/** The view params that open an item in its app: at most two fields, ids only. */
export type SurfaceParams = Record<string, string>;

/** Where an item lives in its app: the app's own scope (a workspace, a board), the item's id, a short name, and how to open it. */
export interface SurfacePlaceIn { scope: string; item: string; where: string; params: SurfaceParams }

/**
 * One object as an app is told it. `here` are this app's items of it; `elsewhere` the other apps' items, by name only. An item
 * that is behind carries `base`, the text it last showed, so a change made to it is known from one it only has not followed yet.
 * `long`: that item is now longer than an object carries, so the other places show the last text that fit. `others`: versions
 * kept because two places changed before either had caught up; the person chooses (`surface.choose`).
 */
export interface SurfaceView {
  id: string;
  text: string;
  rev: number;
  here: { scope: string; item: string; rev: number; base?: string; long?: true;
    /** Kept by the app only, never sent: `rev` and `base` are what it told the shell last (`surface.seen`), newer than the shell's own. */
    said?: true }[];
  elsewhere: { app: string; appName: string; where: string; long?: true }[];
  others?: { where: string; text: string }[];
  /** An app it is on its way to (the person pressed "Put on …" and that app has not taken it yet). */
  pending?: { app: string; appName: string };
}
export interface SurfaceState { on: boolean; objects: SurfaceView[] }

export type SurfaceMessage =
  | { type: "surface.hello" }
  | { type: "surface.put"; place: SurfacePlaceIn; text: string; to: string }
  | { type: "surface.edit"; id: string; text: string }
  | { type: "surface.seen"; id: string; rev: number }
  | { type: "surface.unlink"; id: string; why: "copy" | "deleted" }
  | { type: "surface.open"; id: string; app: string }
  | { type: "surface.restore"; id: string; place: SurfacePlaceIn }
  | { type: "surface.long"; id: string; long: boolean }
  | { type: "surface.choose"; id: string; rev: number; pick: number };
export type SurfaceMessageType = SurfaceMessage["type"];
export const SURFACE_MESSAGE_TYPES: readonly SurfaceMessageType[] = ["surface.hello", "surface.put", "surface.edit", "surface.seen", "surface.unlink", "surface.open", "surface.restore", "surface.long", "surface.choose"];

export const SURFACE_STATE = "surface.state";
export const SURFACE_TAKE = "surface.take";

/** Text as an object carries it: a string of at most SURFACE_TEXT_MAX characters, else null (never cut: a cut would lose words). */
export function surfaceText(v: unknown): string | null {
  return typeof v === "string" && v.length <= SURFACE_TEXT_MAX ? v : null;
}

/** A short name: one line, hidden characters out, trimmed and cut to SURFACE_WHERE_MAX; "" when nothing is left. */
export function surfaceWhere(v: unknown): string {
  if (typeof v !== "string") return "";
  const one = v.replace(CONTROLS, " ").replace(/\s+/g, " ").trim();
  return one.length > SURFACE_WHERE_MAX ? `${one.slice(0, SURFACE_WHERE_MAX - 1).trimEnd()}…` : one;
}

/** What a Canvas board is called on the other side ("Also on: Launch canvas"), from the name of its workspace or project. */
export function boardWhere(title: string | undefined): string {
  const t = (title ?? "").trim() || "Personal";
  return /canvas$/i.test(t) ? t : `${t} canvas`;
}

const idOf = (v: unknown): string | null => (typeof v === "string" && v.length > 0 && v.length <= ID_MAX && !CONTROL.test(v) ? v : null);

/** Clean view params (at most two fields, ids only), or null. */
export function parseSurfaceParams(raw: unknown): SurfaceParams | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const entries = Object.entries(raw as Record<string, unknown>);
  if (!entries.length || entries.length > 2) return null;
  const out: SurfaceParams = {};
  for (const [k, v] of entries) {
    if (!PARAM_KEY.test(k) || typeof v !== "string" || !PARAM_TOKEN.test(v)) return null;
    out[k] = v;
  }
  return out;
}

export function parseSurfacePlace(raw: unknown): SurfacePlaceIn | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const scope = idOf(r.scope);
  const item = idOf(r.item);
  const where = surfaceWhere(r.where);
  const params = parseSurfaceParams(r.params);
  return scope && item && where && params ? { scope, item, where, params } : null;
}

/** An app → shell message, checked; null when it is not one. Any other field is dropped. */
export function parseSurfaceMessage(raw: unknown): SurfaceMessage | null {
  if (!raw || typeof raw !== "object") return null;
  const d = raw as Record<string, unknown>;
  switch (d.type) {
    case "surface.hello":
      return { type: "surface.hello" };
    case "surface.put": {
      const place = parseSurfacePlace(d.place);
      const text = surfaceText(d.text);
      return place && text !== null && isSurfaceApp(d.to) ? { type: "surface.put", place, text, to: d.to } : null;
    }
    case "surface.edit": {
      const text = surfaceText(d.text);
      return isSurfaceId(d.id) && text !== null ? { type: "surface.edit", id: d.id, text } : null;
    }
    case "surface.seen":
      return isSurfaceId(d.id) && Number.isSafeInteger(d.rev) && (d.rev as number) >= 0 ? { type: "surface.seen", id: d.id, rev: d.rev as number } : null;
    case "surface.unlink":
      return isSurfaceId(d.id) && (d.why === "copy" || d.why === "deleted") ? { type: "surface.unlink", id: d.id, why: d.why } : null;
    case "surface.open":
      return isSurfaceId(d.id) && isSurfaceApp(d.app) ? { type: "surface.open", id: d.id, app: d.app } : null;
    case "surface.long":
      return isSurfaceId(d.id) && typeof d.long === "boolean" ? { type: "surface.long", id: d.id, long: d.long } : null;
    case "surface.choose":
      return isSurfaceId(d.id) && Number.isSafeInteger(d.rev) && (d.rev as number) >= 0 && Number.isSafeInteger(d.pick) && (d.pick as number) >= 0 && (d.pick as number) <= SURFACE_OTHERS_MAX
        ? { type: "surface.choose", id: d.id, rev: d.rev as number, pick: d.pick as number } : null;
    case "surface.restore": {
      const place = parseSurfacePlace(d.place);
      return isSurfaceId(d.id) && place ? { type: "surface.restore", id: d.id, place } : null;
    }
    default:
      return null;
  }
}

/** The shell's `surface.state`, checked by the app: anything malformed is left out, and a bad message reads as off. */
export function parseSurfaceState(raw: unknown): SurfaceState {
  if (!raw || typeof raw !== "object") return { on: false, objects: [] };
  const r = raw as Record<string, unknown>;
  if (r.on !== true || !Array.isArray(r.objects)) return { on: false, objects: [] };
  const objects: SurfaceView[] = [];
  for (const o of r.objects as unknown[]) {
    if (!o || typeof o !== "object") continue;
    const v = o as Record<string, unknown>;
    const text = surfaceText(v.text);
    if (!isSurfaceId(v.id) || text === null || !Number.isSafeInteger(v.rev) || !Array.isArray(v.here) || !Array.isArray(v.elsewhere)) continue;
    const here = (v.here as unknown[]).flatMap((h) => {
      const x = h as Record<string, unknown> | null;
      const scope = idOf(x?.scope);
      const item = idOf(x?.item);
      const rev = x?.rev;
      const base = surfaceText(x?.base);
      return scope && item && typeof rev === "number" && Number.isSafeInteger(rev)
        ? [{ scope, item, rev, ...(base !== null ? { base } : {}), ...(x?.long === true ? { long: true as const } : {}) }] : [];
    });
    const elsewhere = (v.elsewhere as unknown[]).flatMap((e) => {
      const x = e as Record<string, unknown> | null;
      const where = surfaceWhere(x?.where), appName = surfaceWhere(x?.appName);
      const app = x?.app;
      return isSurfaceApp(app) && where && appName ? [{ app, appName, where, ...(x?.long === true ? { long: true as const } : {}) }] : [];
    });
    const others = (Array.isArray(v.others) ? (v.others as unknown[]) : []).slice(0, SURFACE_OTHERS_MAX).map((e) => {
      const x = e as Record<string, unknown> | null;
      return { where: surfaceWhere(x?.where), text: surfaceText(x?.text) };
    });
    // A choice names a version by its place in the list, so a list with one it cannot read is left out whole.
    const kept = others.flatMap((e) => (e.where && e.text !== null ? [{ where: e.where, text: e.text }] : []));
    const p = v.pending as Record<string, unknown> | undefined;
    const pendingName = surfaceWhere(p?.appName);
    objects.push({ id: v.id, text, rev: v.rev as number, here, elsewhere, ...(kept.length && kept.length === others.length ? { others: kept } : {}), ...(p && isSurfaceApp(p.app) && pendingName ? { pending: { app: p.app, appName: pendingName } } : {}) });
  }
  return { on: true, objects };
}

/** The shell's `surface.take`, checked by the app; null when it is not one. */
export function parseSurfaceTake(raw: unknown): { id: string; text: string } | null {
  const r = raw as Record<string, unknown> | null;
  const text = surfaceText(r?.text);
  return r && isSurfaceId(r.id) && text !== null ? { id: r.id, text } : null;
}

/** An app's answer to `surface.take`, checked by the shell. */
export type SurfaceTakeAnswer = { place: SurfacePlaceIn } | { refused: string };
export function parseSurfaceTakeAnswer(raw: unknown): SurfaceTakeAnswer | null {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== "object") return null;
  if ("refused" in r) { const why = surfaceWhere(r.refused); return why ? { refused: why } : null; }
  const place = parseSurfacePlace(r.place);
  return place ? { place } : null;
}

/** What putting an item in each app is called, on a button or in a menu ("Put in Notes", "Put on a canvas", "Put on a board"). */
export const SURFACE_PUT_WORDS: Readonly<Record<string, string>> = {
  [MINI.notes]: "Put in Notes",
  [MINI.canvas]: "Put on a canvas",
  [MINI.teamboard]: "Put on a board",
};

/** One place an item can be put: the app, the words, and where it already is there (or that it is on its way). */
export interface SurfaceTarget { app: string; put: string; where?: string; pending?: true }

/**
 * The places `from`'s item can be put, in the shell's order (SURFACE_APPS): every other app that takes part, of `offer` when
 * given. Each says where the item already is there, or that it is on its way; the rest can be put. Only apps that take part
 * are ever offered, so nothing reaches past this device's notes, canvases and personal board.
 */
export function surfaceTargets(from: string, link?: Pick<SurfaceView, "elsewhere" | "pending">, offer: readonly string[] = SURFACE_APPS): SurfaceTarget[] {
  return SURFACE_APPS.filter((a) => a !== from && offer.includes(a)).map((app) => {
    const there = link?.elsewhere.find((e) => e.app === app);
    const put = SURFACE_PUT_WORDS[app] ?? `Put in ${app}`;
    return there ? { app, put, where: there.where } : link?.pending?.app === app ? { app, put, pending: true as const } : { app, put };
  });
}

/** "Also on: Launch canvas" as one line for a view: the names of the other places, or "" when there are none. */
export function alsoOnLine(v: Pick<SurfaceView, "elsewhere">): string {
  return v.elsewhere.length ? `Also on: ${v.elsewhere.map((e) => e.where).join(", ")}` : "";
}

/** The one line under an object with more than one version waiting, and the press beside it. */
export const VERSIONS_LINE = "This was changed in two places at once. Both versions are kept.";
export const VERSIONS_PRESS = "Choose a version";
export const VERSIONS_SUB = "The one you keep shows in every place. The others are removed.";

/** The versions to choose from, as a view shows them: the one shown now, then the others in order (`surface.choose`'s `pick`). */
export function surfaceVersions(v: Pick<SurfaceView, "text" | "others">): { label: string; text: string }[] {
  return [{ label: "Shown now", text: v.text }, ...(v.others ?? []).map((x) => ({ label: `From ${x.where}`, text: x.text }))];
}

/**
 * What a view says when another place holds more than an object carries, so what shows here is older: why, and what to do. ""
 * when none does.
 */
export function longLine(v: Pick<SurfaceView, "elsewhere">): string {
  const e = v.elsewhere.find((x) => x.long);
  if (!e) return "";
  return `The text ${e.app === MINI.notes ? "in" : "on"} ${e.where} is now over ${SURFACE_TEXT_MAX.toLocaleString("en")} characters, too long to show here. This is the last version that fit. Shorten it there to bring this up to date.`;
}

// ---------------------------------------------------------------- following the object, in the app

/** What an app does for one of its items: show the object's newer text, tell the shell its own change, or say it is in step. */
export type SurfaceStep =
  | { kind: "apply"; id: string; item: string; text: string; rev: number }
  | { kind: "push"; id: string; item: string; text: string }
  | { kind: "seen"; id: string; item: string; rev: number };

export interface SurfaceSync {
  /** Per object: the text this app and the object last agreed on (what it showed or sent). */
  base: ReadonlyMap<string, string>;
  /** Per item: text being written into it now; the item is left alone until it reads that. */
  applying: ReadonlyMap<string, string>;
  /** How this app's item reads once it shows a text, where that is not the text itself (a card tidies its title). */
  reads?: (text: string) => string;
  /** An item to leave alone now (its text is being typed and not saved yet). */
  hold?: (item: string) => boolean;
}

/**
 * The steps that bring this app's items in `scope` in line with the objects. An item the app cannot read now (`textOf` gives
 * undefined) is left alone: being absent is not read as a delete here (`surfaceMissing`). When both changed since they last
 * agreed, the change made here is sent; the shell joins the two when they are clearly apart, and otherwise shows this one, as the
 * newest, and keeps the one it overtook for the person to choose. An item that shows exactly what the shell last heard from it
 * (`base`) has nothing left to send, so it takes the object's text, which its own words are already in. An item longer than SURFACE_TEXT_MAX is never sent.
 */
export function surfaceSteps(objects: readonly SurfaceView[], scope: string, textOf: (item: string) => string | undefined, sync: SurfaceSync): SurfaceStep[] {
  const out: SurfaceStep[] = [];
  for (const o of objects) {
    for (const h of o.here) {
      if (h.scope !== scope || sync.hold?.(h.item)) continue;
      const local = textOf(h.item);
      if (local === undefined) continue;
      const writing = sync.applying.get(h.item);
      if (writing !== undefined && local !== writing) continue;
      if (local === o.text) { if (h.rev < o.rev) out.push({ kind: "seen", id: o.id, item: h.item, rev: o.rev }); continue; }
      const base = sync.base.get(o.id) ?? h.base;
      // What the shell last heard this item shows. Anything else here is not in the object's text yet (it may be on its way).
      const heard = h.base === undefined ? undefined : sync.reads ? sync.reads(h.base) : h.base;
      const mineChanged = heard !== undefined ? local !== heard : h.rev >= o.rev || (base !== undefined && local !== base);
      if (!mineChanged) out.push({ kind: "apply", id: o.id, item: h.item, text: o.text, rev: o.rev });
      else if (local.length <= SURFACE_TEXT_MAX) out.push({ kind: "push", id: o.id, item: h.item, text: local });
    }
  }
  return out;
}

/** The objects whose item here grew past what an object carries, or fits again, since the shell was last told (`surface.long`). */
export function surfaceLong(objects: readonly SurfaceView[], scope: string, textOf: (item: string) => string | undefined): { id: string; item: string; long: boolean }[] {
  return objects.flatMap((o) => o.here.flatMap((h) => {
    const local = h.scope === scope ? textOf(h.item) : undefined;
    const long = local !== undefined && local.length > SURFACE_TEXT_MAX;
    return local !== undefined && long !== !!h.long ? [{ id: o.id, item: h.item, long }] : [];
  }));
}

/** The state once the shell has been told what `surfaceLong` found. */
export function afterLong(s: SurfaceState, told: readonly { id: string; item: string; long: boolean }[]): SurfaceState {
  if (!told.length) return s;
  return { ...s, objects: s.objects.map((o) => ({ ...o, here: o.here.map((h) => {
    const t = told.find((x) => x.id === o.id && x.item === h.item);
    if (!t) return h;
    const { long: _, ...rest } = h;
    return t.long ? { ...rest, long: true as const } : rest;
  }) })) };
}

/** How long an item may be missing from its fully loaded app before it is taken as deleted (another window may still be writing it). */
export const SURFACE_MISSING_MS = 3000;

/** The objects whose item in `scope` is not there. Only for an app that has loaded everything in `scope`. */
export function surfaceMissing(objects: readonly SurfaceView[], scope: string, has: (item: string) => boolean): SurfaceView[] {
  return objects.filter((o) => o.here.some((h) => h.scope === scope && !has(h.item)));
}

/** The state as it stands once `steps` are done, so they are not done twice before the shell's next `surface.state`. */
export function afterSteps(s: SurfaceState, steps: readonly SurfaceStep[]): SurfaceState {
  if (!steps.length) return s;
  return {
    ...s,
    objects: s.objects.map((o) => {
      let v = o;
      for (const st of steps) {
        if (st.id !== o.id) continue;
        // After a push only the shell can say when it has heard it, so no `base` stands until then. Once an item shows the
        // object's text the shell is told so before anything else, and `base` is that text.
        const at = st.kind === "push" ? v.rev + 1 : st.rev;
        const shows = st.kind === "push" ? undefined : st.kind === "apply" ? st.text : v.text;
        const here = v.here.map((h) => { if (h.item !== st.item) return h; const { base: _b, said: _s, ...rest } = h; return { ...rest, rev: at, ...(shows === undefined ? {} : { base: shows, said: true as const }) }; });
        v = st.kind === "push" ? { ...v, text: st.text, rev: at, here } : { ...v, here };
      }
      return v;
    }),
  };
}

/**
 * The shell's newer state, over what this app has done since (`cur`). A state can cross an edit or a `seen` on its way: it then
 * says this app's item is further behind than it is, and following it would write an older text over words just sent. The
 * item's own progress is kept; the object's text is always the newest heard, and so is what the shell knows this item shows
 * (`base`), unless the item has said it shows something else since.
 */
export function surfaceHeard(cur: SurfaceState, next: SurfaceState): SurfaceState {
  if (!cur.on || !next.on) return next;
  return { ...next, objects: next.objects.map((o) => {
    const was = cur.objects.find((x) => x.id === o.id);
    return !was ? o : { ...o, here: o.here.map((h) => {
      const mine = was.here.find((x) => x.scope === h.scope && x.item === h.item);
      if (mine?.said) return { ...h, rev: mine.rev, base: mine.base, said: true as const };
      return !mine || mine.rev <= h.rev ? h : { ...h, rev: mine.rev };
    }) };
  }) };
}

/** The object `item` in `scope` belongs to, if any. */
export function surfaceOf(s: SurfaceState, scope: string, item: string): SurfaceView | undefined {
  return s.on ? s.objects.find((o) => o.here.some((h) => h.scope === scope && h.item === item)) : undefined;
}
