// Deep links: `mini://open?app=<id>&view=<id>&<param>=<value>…` (docs/design/mobile-and-cross-platform.md § 3.2, and
// product-strategy-native-ui-and-integrations.md: "on the desktop `POST /api/v1/views/open`"). A link is text that came
// from outside Mini (a chat message, a mail, a teammate's clipboard), so this file reads it as hostile input:
//
//   - it can only open a view. It never runs an action or picks a slot or a window. It may name the workspace it was
//     copied in (LINK_PLACE): the view then opens there when the reader is in that workspace, and nowhere when not,
//     with one refusal that is the same whether or not the workspace exists. Naming a workspace grants nothing. A teammate's
//     Mini writes it with its own account's id in front, so it is looked up by the Portal's id behind that (`linkContext`);
//   - the app must be installed, switched on and have a UI here, and the view must be one its manifest declares;
//   - it carries only the view params listed for that app in LINK_PARAMS below, each matching its own pattern. An app
//     that lists none still opens from a link that carries none. View params reach an app as its own input, and most
//     apps were not written to take them from a stranger, so nothing is passed that was not listed on purpose;
//   - a link with `item` names a shared item instead (sdk/types/itemLink.ts): its key, and beside it only `ws` and `prj`, the
//     Portal's own ids of where it is. No other param goes with it, whatever the app lists. The key reaches the app as
//     `{ sharedItem: key }` through `openShared`, the way any teammate's key does, and only in a view the app lists;
//   - every size is bounded, a name appears once, and nothing is guessed: a link Mini cannot use says why and opens
//     nothing.
//
// Two shorter spellings are read by the same parser, under the same rules:
//
//   - `ai://chat/<chat id>` opens that chat in the Agent, and `ai://` (or `ai://chat`) the Agent as it is (D92). It is
//     another way to write a `mini://open?app=dev.mini.agent&view=main…` link (`agentLink`) and can do nothing that one
//     cannot: it never writes in the message box, never sends and never starts work;
//   - `mini://settings` and `mini://settings/<section>` open Settings, as the desktop already does on a Mac.
//
// parseOpenLink is pure (no DOM, no store); openLink hands a good link to the store's openView, which is the same path
// the launcher and `mini.ui.openView` take (CONTRACT § 5): a view already open is focused and gets `view.params`.

import * as MINI from "@mini/types/appIds";
import type { Context, ContextsTree } from "@mini/types";
import { ITEM_LINK_PARAM, ITEM_LINK_PLACE, LINK_APP_ID as APP_ID, LINK_MAX_LENGTH, LINK_UNSEEN as UNSEEN, LINK_VIEW_ID as VIEW_ID, parseItemLink, parseLinkKey } from "@mini/types/itemLink";
import { formOfKey } from "@mini/types/requestForm";
import { isPersonalWorkspaceId, PERSONAL_ACCOUNT_ID } from "@mini/types/workspace";
import { resolveContext } from "./contextSwitch";

/** The longest text read as a link. Canvas's longest (24 shapes, a board, a workspace and a project) is under 1000 characters. */
export { LINK_MAX_LENGTH, LINK_NOT_YOURS } from "@mini/types/itemLink";
/** No more params than this beside `app` and `view`. */
export const LINK_MAX_PARAMS = 8;
/** The longest value of one param, after decoding. */
export const LINK_MAX_VALUE = 1024;

const PREFIX = /^mini:\/\/open\/?\?/i;
/** `ai:` alone is ordinary typing ("ai: sum this up"), so only `ai://` claims to be a link. */
const LOOKS_LIKE = /^(?:mini:|ai:\/\/)/i;
const SETTINGS = /^mini:\/\/settings(?:\/([a-z-]{1,32}))?\/?$/i;
/** The sections `mini://settings/<section>` may name: the ones Settings has (openLink.test.ts holds the two together). */
export const LINK_SETTINGS_SECTIONS: readonly string[] = [
  "about", "accounts", "agent", "agents", "appearance", "apps", "changes", "channels", "developer", "diagnostics", "engine", "general", "handoff", "labs", "lasso",
  "mcp-servers", "menubar", "models", "notifications", "privacy", "relay", "running", "shortcuts", "tabs", "vault", "voice", "workspaces",
];

export const AGENT_LINK_APP = MINI.agent;
const AGENT_LINK = /^ai:\/\/(?:chat(?:\/([A-Za-z0-9_-]{1,64}))?\/?)?(?:\?([^?]*))?$/i;
/** An `ai://` link in the one spelling the parser below reads, or null when it is not one. */
function agentLink(text: string): string | null {
  const m = AGENT_LINK.exec(text);
  if (!m) return null;
  return `mini://open?app=${AGENT_LINK_APP}&view=main${m[1] ? `&conversationId=${m[1]}` : ""}${m[2] ? `&${m[2]}` : ""}`;
}
const PARAM_NAME = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
/** `%` not followed by two hex digits: URLSearchParams would keep it as text, which hides what the sender meant. */
const BAD_ESCAPE = /%(?![0-9A-Fa-f]{2})/;

const CANVAS_SHAPE = "[a-z0-9]{1,16}:\\d{1,9}";
/**
 * The view params a link may carry, per app, and the shape each must have. Canvas (`LINK_RULES`,
 * apps/canvas/src/links.ts): `go` is up to LINK_MAX_TARGETS shape ids, `board` a copy board on this device, `ws` and
 * `prj` the workspace and project the link was copied in. The right home for this list is the app's own manifest; the
 * contract has no field for it yet, so it lives here and an app is added on purpose. openLink.canvas.test.ts fails
 * when this copy and the Canvas's list differ in a name or a pattern. Browser (`TAB_LINK_PARAM`,
 * apps/browser/src/core/outsideTab.ts): `tab` is the id of one open tab to bring forward; the Browser applies its own
 * rule to it again (openLink.test.ts fails when the two differ).
 * Agent (`CHAT_LINK_RULES`, apps/agent/src/core/chatLink.ts): `conversationId` is the chat to show and `ws` the workspace
 * it is in. Nothing the Agent would write or send (`prefill`, `send`, `source`, `mode` …) is listed, so a link cannot put
 * words in the message box or start a run (openLink.agent.test.ts).
 * Creative (`INVITE_RULES`, apps/creative/src/
 * invite.ts): `session` is the session an invite opens, `ws` and `prj` where it lives; a link carries no title or
 * cards, so it cannot rename a session or put words into one (openLink.creative.test.ts ties the two).
 */
export const LINK_PARAMS: Readonly<Record<string, Readonly<Record<string, RegExp>>>> = {
  [MINI.canvas]: {
    go: new RegExp(`^${CANVAS_SHAPE}(?:,${CANVAS_SHAPE}){0,23}$`),
    board: /^[A-Za-z0-9._-]{1,64}$/,
    ws: /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,95}$/,
    prj: /^[A-Za-z0-9][A-Za-z0-9_./-]{0,63}$/,
  },
  [MINI.browser]: {
    tab: /^[A-Za-z0-9_-]{1,64}$/,
  },
  [MINI.agent]: {
    conversationId: /^[A-Za-z0-9_-]{1,64}$/,
    ws: /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,95}$/,
  },
  [MINI.creative]: {
    session: /^[a-z0-9][a-z0-9._-]{0,60}$/,
    ws: /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,95}$/,
    prj: /^[A-Za-z0-9][A-Za-z0-9_./-]{0,63}$/,
  },
};

/**
 * Which of an app's link params say where the link was copied: the workspace, and the project inside it. They are
 * ordinary listed params (bounded, matched, refused when repeated) that the shell also reads itself, to open the view
 * in that workspace. An app with no entry here opens in the workspace the reader is in.
 */
export const LINK_PLACE: Readonly<Record<string, { workspace: string; project?: string }>> = {
  [MINI.agent]: { workspace: "ws" },
  [MINI.canvas]: { workspace: "ws", project: "prj" },
  [MINI.creative]: { workspace: "ws", project: "prj" },
};

/** Where a link says it was copied. */
export interface LinkPlace { workspace: string; project?: string }

/** What the parser needs to know about an installed app (a ShellApp fits). */
export interface LinkApp {
  id: string;
  enabled: boolean;
  manifest: { name?: string; views?: readonly { id: string; outsideLinks?: boolean; unlisted?: boolean }[]; entry?: { ui?: string } };
}

/**
 * Where a link's text reached the shell from. `outside`: the operating system handed it to Mini after a click in
 * another program (a browser, mail, a chat), so nobody in Mini chose it. `inside`: the person pasted or picked it in
 * Mini. A link from outside opens a view only when that view's manifest says `outsideLinks: true` (CONTRACT § 5,
 * "Links from outside Mini"); the host applies the same rule before it carries the link (`mini_host::links::admit`).
 */
export type LinkOrigin = "inside" | "outside";

export type LinkRefusal =
  | "too_long" | "not_a_link" | "malformed" | "repeated" | "no_app" | "bad_app" | "bad_view" | "too_many"
  | "unknown_app" | "app_off" | "no_ui" | "unknown_view" | "param_refused" | "bad_value" | "no_workspace"
  | "not_from_outside" | "bad_section";

export type OpenLink =
  | { ok: true; appId: string; appName: string; viewId: string; params: Record<string, string>; place?: LinkPlace; /** The shared item it names. `place` then holds the Portal's own ids. */ item?: string }
  | { ok: false; code: LinkRefusal; reason: string };

const no = (code: LinkRefusal, reason: string): OpenLink => ({ ok: false, code, reason });

/** Text that claims to be a Mini link (so the shell answers it itself rather than searching for it). */
export const looksLikeMiniLink = (text: string): boolean => LOOKS_LIKE.test(text.trim());

/** The request form of an app made in Builder that a link names, or null. Mini fills one in itself, so the app need not be here. */
export function madeFormLink(text: string): { app: string; form: string; workspace: string } | null {
  const l = looksLikeMiniLink(text) ? parseItemLink(text) : null;
  return l?.workspace && formOfKey(l.key) && l.app !== "core" && !l.app.startsWith("dev.mini.") ? { app: l.app, form: l.key, workspace: l.workspace } : null;
}

/** Read `text` as a deep link against the installed apps. Never throws. */
export function parseOpenLink(text: unknown, installed: ReadonlyMap<string, LinkApp>, from: LinkOrigin = "inside"): OpenLink {
  if (typeof text !== "string") return no("not_a_link", "That is not a Mini link.");
  if (text.length > LINK_MAX_LENGTH * 2) return no("too_long", "That link is too long to be a Mini link.");
  const t = text.trim();
  if (t.length > LINK_MAX_LENGTH) return no("too_long", "That link is too long to be a Mini link.");
  const settings = SETTINGS.exec(t);
  if (settings) {
    const section = settings[1]?.toLowerCase();
    if (section && !LINK_SETTINGS_SECTIONS.includes(section)) return no("bad_section", `Settings has no section called ${show(section)}.`);
    return { ok: true, appId: "core", appName: "Settings", viewId: "settings", params: section ? { section } : {} };
  }
  const plain = /^ai:/i.test(t) ? agentLink(t) : t;
  if (plain === null) return no("not_a_link", "Agent links look like ai://chat/ and the chat's id. Copy it again.");
  const m = PREFIX.exec(plain);
  if (!m) return no("not_a_link", "Mini links start with mini://open?app=");
  const query = plain.slice(m[0].length);
  if (!query || /[\s#]/.test(query) || UNSEEN.test(query) || BAD_ESCAPE.test(query)) return no("malformed", "That link is damaged. Copy it again.");

  const seen = new Map<string, string>();
  let pairs: [string, string][];
  try { pairs = [...new URLSearchParams(query)]; } catch { return no("malformed", "That link is damaged. Copy it again."); }
  if (pairs.length > LINK_MAX_PARAMS + 2) return no("too_many", "That link carries more than Mini reads from a link.");
  for (const [k, v] of pairs) {
    if (seen.has(k)) return no("repeated", `That link says "${show(k)}" twice.`);
    if (!PARAM_NAME.test(k)) return no("malformed", "That link is damaged. Copy it again.");
    // An item's key may hold a character people do not see (a joined emoji in a file's name): nobody is shown it, and it has a check of its own.
    if (v.length > LINK_MAX_VALUE || (k !== ITEM_LINK_PARAM && UNSEEN.test(v))) return no("bad_value", `That link's "${k}" is not something Mini can pass on.`);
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
  const target = views.find((v) => v.id === viewId);
  if (!target) return no("unknown_view", `${appName} has no view called ${viewId}.`);
  // Strictly `true`: a manifest is the app's own text, and anything else there is not a yes.
  if (from === "outside" && target.outsideLinks !== true) {
    return no("not_from_outside", `${appName} does not open this view from a link clicked outside Mini. Paste the link into Mini's search to open it.`);
  }

  const said = seen.get(ITEM_LINK_PARAM);
  if (said !== undefined) return itemOf(said, seen, { appId, appName, viewId, unlisted: target.unlisted === true });

  // Own keys only: "constructor" and the like are names a link may say, and never ones an app listed.
  const allowed = (Object.hasOwn(LINK_PARAMS, appId) ? LINK_PARAMS[appId] : undefined) ?? {};
  const params: Record<string, string> = {};
  for (const [k, v] of seen) {
    const shape = Object.hasOwn(allowed, k) ? allowed[k] : undefined;
    if (!shape) return no("param_refused", `${appName} does not take "${k}" from a link.`);
    if (!shape.test(v)) return no("bad_value", `That link's "${k}" is not something ${appName} can open.`);
    params[k] = v;
  }
  const names = Object.hasOwn(LINK_PLACE, appId) ? LINK_PLACE[appId] : undefined;
  const workspace = names ? params[names.workspace] : undefined;
  const project = names?.project ? params[names.project] : undefined;
  if (project !== undefined && workspace === undefined) return no("no_workspace", "That link names a project without its workspace. Copy it again.");
  const place = workspace === undefined ? undefined : { workspace, ...(project === undefined ? {} : { project }) };
  return { ok: true, appId, appName, viewId, params, ...(place ? { place } : {}) };
}

/** The rest of a link that names a shared item. */
function itemOf(said: string, seen: ReadonlyMap<string, string>, at: { appId: string; appName: string; viewId: string; unlisted: boolean }): OpenLink {
  const { appId, appName, viewId } = at, item = parseLinkKey(said);
  if (!item) return no("bad_value", `That link's "${ITEM_LINK_PARAM}" is not something ${appName} can open.`);
  // `openShared` would show another view in its place, which nobody asked for and the check for links from outside did not see.
  if (at.unlisted) return no("unknown_view", `${appName} has no view called ${viewId}.`);
  for (const [k, v] of seen) {
    if (k === ITEM_LINK_PARAM) continue;
    const shape = k === "ws" || k === "prj" ? ITEM_LINK_PLACE[k] : undefined;
    if (!shape) return no("param_refused", `${appName} does not take "${k}" from a link.`);
    if (!shape.test(v)) return no("bad_value", `That link's "${k}" is not something ${appName} can open.`);
  }
  const workspace = seen.get("ws"), project = seen.get("prj");
  if (project !== undefined && workspace === undefined) return no("no_workspace", "That link names a project without its workspace. Copy it again.");
  return { ok: true, appId, appName, viewId, params: {}, item, ...(workspace === undefined ? {} : { place: { workspace, ...(project === undefined ? {} : { project }) } }) };
}

const tail = (id: string) => id.slice(id.lastIndexOf("/") + 1);

/** A team's workspace as a link writes it: the Portal's id, alone or with the id the sender's Mini gave the account in front. */
const TEAM_PLACE = /^(?:([A-Za-z0-9][A-Za-z0-9_.-]*)\/)?([A-Za-z0-9][A-Za-z0-9_.-]*)$/;

/**
 * The reader's own context that a link's place names, or null when it is not one of theirs: the workspace is not in
 * their tree, or the project is not one they see in it. A link is never moved to the workspace's own board when its
 * project is missing. With no tree to look in, only the place the reader is already in is theirs.
 *
 * A place exactly as this computer writes it comes first. One written on another computer has another account id in front of
 * the same workspace, so it is found by the Portal's own ids (`itemLinkContext`). A personal workspace is on one computer only
 * and is never found this way.
 */
export function linkContext(tree: ContextsTree | null | undefined, active: Context | null | undefined, place: LinkPlace): Context | null {
  const isPlace = (c: Context | null | undefined): c is Context => !!c && c.workspace === place.workspace && (c.project ? tail(c.project) : "") === (place.project ?? "");
  const own = resolveContext(tree, { workspace: place.workspace, ...(place.project ? { project: place.project } : {}) });
  if (isPlace(own)) return own;
  if (!tree && isPlace(active)) return active;
  const [, account, workspace] = TEAM_PLACE.exec(place.workspace) ?? [];
  return workspace && account !== PERSONAL_ACCOUNT_ID ? itemLinkContext(tree, active, { ...place, workspace }) : null;
}

/**
 * The same for a place written with the Portal's own ids, as a link to a shared item has it: a teammate's Mini has another account id
 * in front of the same workspace. For someone with two accounts in one workspace, the place they are in comes first, then the
 * account they work in.
 */
export function itemLinkContext(tree: ContextsTree | null | undefined, active: Context | null | undefined, place: LinkPlace): Context | null {
  // One of the person's own, on this computer: what was moved out of it still leads back there.
  if (isPersonalWorkspaceId(place.workspace)) return resolveContext(tree, { workspace: place.workspace, ...(place.project ? { project: place.project } : {}) });
  if (active?.account && active.account !== PERSONAL_ACCOUNT_ID && tail(active.workspace) === place.workspace && (active.project ? tail(active.project) : "") === (place.project ?? "")) return active;
  const accounts = (tree?.accounts ?? []).filter((a) => a.id !== PERSONAL_ACCOUNT_ID);
  for (const a of [...accounts.filter((x) => x.id === active?.account), ...accounts.filter((x) => x.id !== active?.account)]) {
    for (const o of a.orgs) {
      const w = o.workspaces.find((x) => tail(x.id) === place.workspace);
      const p = place.project ? w?.projects.find((x) => tail(x.id) === place.project) : undefined;
      if (w && (p || !place.project)) return { account: a.id, org: o.id, workspace: w.id, ...(p ? { project: p.id } : {}) };
    }
  }
  return null;
}

/**
 * A link's params with the place in them as this computer writes it: an app compares it with the place it is open in, and would
 * turn away a link that still had the sender's account id.
 */
export function placeParams(appId: string, params: Readonly<Record<string, string>>, at: Context): Record<string, string> {
  const names = Object.hasOwn(LINK_PLACE, appId) ? LINK_PLACE[appId] : undefined;
  if (!names) return { ...params };
  return { ...params, [names.workspace]: at.workspace, ...(names.project && at.project ? { [names.project]: tail(at.project) } : {}) };
}

/** A name from the link, short enough and plain enough to say back. */
function show(name: string): string {
  const plain = name.replace(/[^A-Za-z0-9_.-]/g, "?");
  return plain.length > 24 ? `${plain.slice(0, 24)}…` : plain;
}
