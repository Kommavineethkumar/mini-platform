// `coding.look` v1 (docs/INTEGRATION.md): what became of the page a person is building, after somebody else changed its code. A frame
// link relayed by the shell: the Browser provides, the Agent consumes, for the person's eyes: nothing it carries is for a model.
//
//   // the consumer, as a run begins, and once it ended and had changed files
//   await link.call(LOOK_HOLD, { key: chat });
//   await link.call(LOOK_TURN, { key: chat, files: ["src/App.tsx"] });
//   link.on("state", (v) => parseLooks(v).find((l) => l.key === chat));
//   parseLookPicture(await link.call(LOOK_PICTURE, { key: chat }));
//
// `hold` keeps how the pages from this computer that are open in the Browser look, in memory. `turn` looks at them again. The state
// says for each key which page it is about and whether it looks otherwise, never what is on it: that is in the picture, which only
// the asking app gets, and only for a key it gave.
import { LINK_LIMITS } from "./link";
import { parseSitePicture, SITE_LIMITS, type SitePicture } from "./site";

export const LOOK_LINK = "coding.look";
export const LOOK_VERSION = "1.0.0";
export const LOOK_RANGE = "^1.0.0";
export const LOOK_HOLD = "hold";
export const LOOK_TURN = "turn";
export const LOOK_PICTURE = "picture";
export const LOOK_SHOW = "show";
/** How many are kept at once; the oldest goes first. */
export const LOOK_KEYS = 6;

export interface Look {
  key: string;
  /** Host and path. */
  address: string;
  /** "changed": it looks otherwise. "same": it took the code in and looks as before. */
  look: "changed" | "same";
  /** The errors the page has now. */
  errors: number;
  /** Unix ms. */
  at: number;
}
export interface LooksState { v: 1; looks: Look[] }

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.length > 0 && v.length <= max && !/\p{Cc}/u.test(v) ? v : null);
const whole = (v: unknown, max: number): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? Math.min(v, max) : null);

/** The state to publish: the newest, as many as fit the link. */
export function fitLooks(looks: readonly Look[]): LooksState {
  let kept = looks.slice(-LOOK_KEYS).map((l) => ({ ...l, address: l.address.slice(0, SITE_LIMITS.address) }));
  while (kept.length && JSON.stringify(kept).length > LINK_LIMITS.stateChars - 200) kept = kept.slice(1);
  return { v: 1, looks: kept };
}
/** A provider's state, as a consumer reads it. Never throws. */
export function parseLooks(v: unknown): Look[] {
  const s = rec(v);
  if (s?.v !== 1 || !Array.isArray(s.looks)) return [];
  return s.looks.slice(0, LOOK_KEYS).flatMap((x): Look[] => {
    const r = rec(x), key = text(r?.key, 200), address = text(r?.address, SITE_LIMITS.address), at = whole(r?.at, Number.MAX_SAFE_INTEGER), errors = whole(r?.errors, SITE_LIMITS.count);
    return key && address && at !== null && (r?.look === "changed" || r?.look === "same") ? [{ key, address, look: r.look, errors: errors ?? 0, at }] : [];
  });
}
/** What a call takes: a key, and for `turn` the files that were written. */
export function parseLookAsk(v: unknown): { key: string; files: string[] } | null {
  const a = rec(v), key = text(a?.key, 200);
  return key ? { key, files: (Array.isArray(a?.files) ? a.files : []).slice(0, 200).map((f) => text(f, SITE_LIMITS.path)).filter((f) => f !== null) } : null;
}
export const parseLookPicture = (v: unknown): SitePicture | null => parseSitePicture(v);
