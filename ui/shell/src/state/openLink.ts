// Deep links: `mini://open?app=<id>&view=<id>&<param>=<value>…` (docs/design/mobile-and-cross-platform.md § 3.2, and
// product-strategy-native-ui-and-integrations.md: "on the desktop `POST /api/v1/views/open`"). A link is text that came
// from outside Mini (a chat message, a mail, a teammate's clipboard), so this file reads it as hostile input:
//
//   - it can only open a view. It never runs an action, picks a slot, a window or a workspace;
//   - the app must be installed, switched on and have a UI here, and the view must be one its manifest declares;
//   - it carries only the view params listed for that app in LINK_PARAMS below, each matching its own pattern. An app
//     that lists none still opens from a link that carries none. View params reach an app as its own input, and most
//     apps were not written to take them from a stranger, so nothing is passed that was not listed on purpose;
//   - every size is bounded, a name appears once, and nothing is guessed: a link Mini cannot use says why and opens
//     nothing.
//
// parseOpenLink is pure (no DOM, no store); openLink hands a good link to the store's openView, which is the same path
// the launcher and `mini.ui.openView` take (CONTRACT § 5): a view already open is focused and gets `view.params`.

/** The longest text read as a link. Canvas's longest (24 shapes and a board) is under 800 characters. */
export const LINK_MAX_LENGTH = 2048;
/** No more params than this beside `app` and `view`. */
export const LINK_MAX_PARAMS = 8;
/** The longest value of one param, after decoding. */
export const LINK_MAX_VALUE = 1024;

const PREFIX = /^mini:\/\/open\/?\?/i;
const LOOKS_LIKE = /^mini:/i;
const APP_ID = /^[a-z0-9]+(?:[.-][a-z0-9]+){1,7}$/;
const VIEW_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const PARAM_NAME = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
/** `%` not followed by two hex digits: URLSearchParams would keep it as text, which hides what the sender meant. */
const BAD_ESCAPE = /%(?![0-9A-Fa-f]{2})/;
/** Control characters, and the ones that reorder or hide text on screen. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: refusing them is the point
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/;

const CANVAS_SHAPE = "[a-z0-9]{1,16}:\\d{1,9}";
/**
 * The view params a link may carry, per app, and the shape each must have. Canvas (apps/canvas/src/links.ts): `go` is
 * up to LINK_MAX_TARGETS shape ids, `board` a copy board on this device. The right home for this list is the app's own
 * manifest; the contract has no field for it yet, so it lives here and an app is added on purpose.
 */
export const LINK_PARAMS: Readonly<Record<string, Readonly<Record<string, RegExp>>>> = {
  "dev.mini.canvas": {
    go: new RegExp(`^${CANVAS_SHAPE}(?:,${CANVAS_SHAPE}){0,23}$`),
    board: /^[A-Za-z0-9._-]{1,64}$/,
  },
};

/** What the parser needs to know about an installed app (a ShellApp fits). */
export interface LinkApp {
  id: string;
  enabled: boolean;
  manifest: { name?: string; views?: readonly { id: string }[]; entry?: { ui?: string } };
}

export type LinkRefusal =
  | "too_long" | "not_a_link" | "malformed" | "repeated" | "no_app" | "bad_app" | "bad_view" | "too_many"
  | "unknown_app" | "app_off" | "no_ui" | "unknown_view" | "param_refused" | "bad_value";

export type OpenLink =
  | { ok: true; appId: string; appName: string; viewId: string; params: Record<string, string> }
  | { ok: false; code: LinkRefusal; reason: string };

const no = (code: LinkRefusal, reason: string): OpenLink => ({ ok: false, code, reason });

/** Text that claims to be a Mini link (so the shell answers it itself rather than searching for it). */
export const looksLikeMiniLink = (text: string): boolean => LOOKS_LIKE.test(text.trim());

/** Read `text` as a deep link against the installed apps. Never throws. */
export function parseOpenLink(text: unknown, installed: ReadonlyMap<string, LinkApp>): OpenLink {
  if (typeof text !== "string") return no("not_a_link", "That is not a Mini link.");
  if (text.length > LINK_MAX_LENGTH * 2) return no("too_long", "That link is too long to be a Mini link.");
  const t = text.trim();
  if (t.length > LINK_MAX_LENGTH) return no("too_long", "That link is too long to be a Mini link.");
  const m = PREFIX.exec(t);
  if (!m) return no("not_a_link", "Mini links start with mini://open?app=");
  const query = t.slice(m[0].length);
  if (!query || /[\s#]/.test(query) || UNSEEN.test(query) || BAD_ESCAPE.test(query)) return no("malformed", "That link is damaged. Copy it again.");

  const seen = new Map<string, string>();
  let pairs: [string, string][];
  try { pairs = [...new URLSearchParams(query)]; } catch { return no("malformed", "That link is damaged. Copy it again."); }
  if (pairs.length > LINK_MAX_PARAMS + 2) return no("too_many", "That link carries more than Mini reads from a link.");
  for (const [k, v] of pairs) {
    if (seen.has(k)) return no("repeated", `That link says "${show(k)}" twice.`);
    if (!PARAM_NAME.test(k)) return no("malformed", "That link is damaged. Copy it again.");
    if (v.length > LINK_MAX_VALUE || UNSEEN.test(v)) return no("bad_value", `That link's "${k}" is not something Mini can pass on.`);
    seen.set(k, v);
  }

  const appId = seen.get("app");
  if (appId === undefined) return no("no_app", "That link does not name an app.");
  if (!APP_ID.test(appId)) return no("bad_app", "That link does not name an app.");
  const view = seen.get("view");
  if (view !== undefined && !VIEW_ID.test(view)) return no("bad_view", "That link names a view that cannot exist.");
  seen.delete("app");
  seen.delete("view");
  if (seen.size > LINK_MAX_PARAMS) return no("too_many", "That link carries more than Mini reads from a link.");

  const app = installed.get(appId);
  if (!app) return no("unknown_app", `No app here is called ${appId}. Get it in the Library, then open the link again.`);
  const appName = app.manifest.name || app.id;
  if (!app.enabled) return no("app_off", `${appName} is switched off here.`);
  const views = app.manifest.views ?? [];
  const first = views[0];
  if (!first || !app.manifest.entry?.ui) return no("no_ui", `${appName} has nothing to open.`);
  const viewId = view ?? first.id;
  if (!views.some((v) => v.id === viewId)) return no("unknown_view", `${appName} has no view called ${viewId}.`);

  // Own keys only: "constructor" and the like are names a link may say, and never ones an app listed.
  const allowed = (Object.hasOwn(LINK_PARAMS, appId) ? LINK_PARAMS[appId] : undefined) ?? {};
  const params: Record<string, string> = {};
  for (const [k, v] of seen) {
    const shape = Object.hasOwn(allowed, k) ? allowed[k] : undefined;
    if (!shape) return no("param_refused", `${appName} does not take "${k}" from a link.`);
    if (!shape.test(v)) return no("bad_value", `That link's "${k}" is not something ${appName} can open.`);
    params[k] = v;
  }
  return { ok: true, appId, appName, viewId, params };
}

/** A name from the link, short enough and plain enough to say back. */
function show(name: string): string {
  const plain = name.replace(/[^A-Za-z0-9_.-]/g, "?");
  return plain.length > 24 ? `${plain.slice(0, 24)}…` : plain;
}
