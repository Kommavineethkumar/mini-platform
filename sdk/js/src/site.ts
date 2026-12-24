// `coding.page` v1.1 (docs/INTEGRATION.md): the pages from this computer that are open in the Browser, as a person building one needs
// them: which errors a page has now, where in the files they come from, and what became of it after a save. A frame link relayed by
// the shell: the Browser provides, the Editor consumes, and no page is read for it while no consumer is there.
//
//   // the provider (the Browser)
//   link.publish(fitSites(sites));
//   // the consumer (the Editor)
//   link.on("state", (v) => show(parseSites(v)));
//   await link.call(SITE_CHECK, { save: "s-3", files: ["src/App.tsx"] });
//
// `check` says that files were just written. The provider looks whether a page took them in by itself, loads one again that uses
// them and cannot, and says what became of it in the site's `after`. `show` brings a page's tab forward. Neither answers with
// anything from the page: that is in the state, cleaned and cut.
//
// 1.1 adds what a save changed on the page. `before` says that the person began to change a file: the provider keeps how the page
// looks now, in memory. After the save `after.look` says whether it looks otherwise, and `picture` answers two small pictures of
// that part. While the page is in sight the provider marks the part on the page itself (`after.sight`).
import { LINK_LIMITS } from "./link";

export const SITE_LINK = "coding.page";
export const SITE_VERSION = "1.1.0";
export const SITE_RANGE = "^1.0.0";
export const SITE_CHECK = "check";
export const SITE_SHOW = "show";
export const SITE_BEFORE = "before";
export const SITE_PICTURE = "picture";
export const SITE_LIMITS = { sites: 4, errors: 20, words: 200, path: 1000, address: 200, title: 80, files: 20, count: 9999, picture: 1_500_000 } as const;
/** Room for the frame around it, below the link's own limit. */
const ROOM = LINK_LIMITS.stateChars - 200;

export interface SiteError {
  words: string;
  /** Where it comes from, as the build names the file: a full path, or one from the project's or the site's root. */
  path?: string;
  line?: number;
  column?: number;
  /** How often it was said, when more than once. */
  times?: number;
}
/**
 * What a page did after a save. "updated": it took the files in by itself. "loaded": it was loaded again. "same": it does not use
 * them, as far as can be told. "waits": it uses them and was not loaded again, because something is typed into it.
 */
export type SiteAfter = "updated" | "loaded" | "same" | "waits";
export interface Site {
  /** The tab, opaque. */
  id: string;
  /** Host and path, without what follows a `?`. */
  address: string;
  title: string;
  /** Unix ms: when the page last loaded, or took in new code. The errors are since then. */
  at: number;
  /** It is loading, or being looked at after a save. */
  busy: boolean;
  errors: SiteError[];
  /** All of them, also those not listed. */
  total: number;
  after?: {
    save: string; what: SiteAfter;
    /** 1.1. How it looks now beside before; absent while that is not known, or cannot be. */
    look?: "same" | "changed";
    /** 1.1. The page was in sight, so the part was marked there. */
    sight?: true;
  };
}
export interface SitesState { v: 1; sites: Site[] }

const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** The state to publish: at most four pages, the one used last first, their words cut, and fewer errors if it would not fit the link. */
export function fitSites(sites: readonly Site[]): SitesState {
  for (let max: number = SITE_LIMITS.errors; ; max = Math.floor(max * 0.75)) {
    const state: SitesState = {
      v: 1,
      sites: sites.slice(0, SITE_LIMITS.sites).map((s) => ({
        ...s, address: cut(s.address, SITE_LIMITS.address), title: cut(s.title, SITE_LIMITS.title),
        errors: s.errors.slice(0, max).map((e) => {
          const { path, line, column, ...said } = e, at = path && path.length <= SITE_LIMITS.path ? { path, ...(line ? { line } : {}), ...(line && column ? { column } : {}) } : {};
          return { ...said, words: cut(e.words, SITE_LIMITS.words), ...at };
        }),
      })),
    };
    if (max === 0 || JSON.stringify(state).length <= ROOM) return state;
  }
}

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const text = (v: unknown, max: number): string | null => (typeof v === "string" ? v.replace(/\p{Cc}+/gu, " ").slice(0, max) : null);
const whole = (v: unknown, min: number, max: number): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v >= min ? Math.min(v, max) : null);
const pathIn = (v: unknown): string | null => (typeof v === "string" && v.length > 0 && v.length <= SITE_LIMITS.path && !/\p{Cc}/u.test(v) ? v : null);
const MAX = Number.MAX_SAFE_INTEGER;
const AFTER: readonly SiteAfter[] = ["updated", "loaded", "same", "waits"];

/** A provider's state, as a consumer reads it. Never throws: what cannot be trusted is dropped. */
export function parseSites(v: unknown): Site[] {
  const s = rec(v);
  if (s?.v !== 1 || !Array.isArray(s.sites)) return [];
  return s.sites.slice(0, SITE_LIMITS.sites).flatMap((x): Site[] => {
    const r = rec(x), id = text(r?.id, 80), address = text(r?.address, SITE_LIMITS.address), at = whole(r?.at, 0, MAX);
    if (!r || !id || !address || at === null) return [];
    const errors = (Array.isArray(r.errors) ? r.errors : []).slice(0, SITE_LIMITS.errors).flatMap((y): SiteError[] => {
      const e = rec(y), words = text(e?.words, SITE_LIMITS.words), path = pathIn(e?.path), line = whole(e?.line, 1, MAX), column = whole(e?.column, 1, MAX), times = whole(e?.times, 2, SITE_LIMITS.count);
      return words ? [{ words, ...(path ? { path, ...(line ? { line, ...(column ? { column } : {}) } : {}) } : {}), ...(times ? { times } : {}) }] : [];
    });
    const a = rec(r.after), save = text(a?.save, 80), what = AFTER.find((k) => k === a?.what);
    return [{ id, address, title: text(r.title, SITE_LIMITS.title) ?? "", at, busy: r.busy === true, errors, total: Math.max(errors.length, whole(r.total, 0, SITE_LIMITS.count) ?? 0), ...(save && what ? { after: { save, what, ...(a?.look === "same" || a?.look === "changed" ? { look: a.look } : {}), ...(a?.sight === true ? { sight: true as const } : {}) } } : {}) }];
  });
}

/** What `check` takes. Null when it is not that. */
export function parseSiteCheck(v: unknown): { save: string; files: string[] } | null {
  const a = rec(v), save = text(a?.save, 80);
  const files = Array.isArray(a?.files) ? a.files.slice(0, SITE_LIMITS.files).map(pathIn).filter((f) => f !== null) : [];
  return save && files.length ? { save, files } : null;
}

/** What `picture` answers: the same part of the page before and after, as pictures, and its shape. `all`: most of the page is different. `spot`: where in them the change is, in parts of them. */
export interface SitePicture { before: string; after: string; w: number; h: number; all: boolean; spot?: { x: number; y: number; w: number; h: number } }
export function parseSitePicture(v: unknown): SitePicture | null {
  const p = rec(v), w = whole(p?.w, 1, 10_000), h = whole(p?.h, 1, 10_000);
  const shot = (x: unknown): string | null => (typeof x === "string" && x.length <= SITE_LIMITS.picture && /^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(x) ? x : null);
  const before = shot(p?.before), after = shot(p?.after);
  const at = rec(p?.spot), part = (n: unknown): n is number => typeof n === "number" && n >= 0 && n <= 1;
  const spot = at && part(at.x) && part(at.y) && part(at.w) && part(at.h) ? { x: at.x, y: at.y, w: at.w, h: at.h } : null;
  return w && h && before && after ? { before, after, w, h, all: p?.all === true, ...(spot ? { spot } : {}) } : null;
}
