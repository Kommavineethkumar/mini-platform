// Invite people to a session (Labs, `labsInvite`): one press in a session's header gives a link and a QR code that bring
// someone straight into this session, a message to paste into a chat, and a "Show to the room" card for a shared screen.
//
// From the reference ("Apps made together", a live room you hop into from a tile): joining should be one step. What is
// Mini's own:
// - the invite is the platform's own deep link, `mini://open?app=dev.mini.creative&view=main&session=…&ws=…&prj=…`
//   (CONTRACT § 5, "Deep links"). It names only the session and the place it lives, never its title or cards: the title
//   is read from the list of the reader's own workspace, so a link cannot rename a session or carry words into it;
// - the link opens only for someone in that workspace or project; the shell refuses it for anyone else, with the same
//   words whether or not the place exists. The sheet says in one line who can join, from the room's own scope;
// - opening a session by link never writes: it does not add or change the session in the list (the promise a linked
//   view makes, CONTRACT § 5). A session that is no longer in the list is said so, and nothing opens.
// Pure: the sheet and the tests share these functions.
import { SESSION_ID } from "./model";

/** Creative's own Labs switch, in its manifest (default off). */
export const INVITE_SETTING = "labsInvite";
/** The lab is on only when the setting is exactly `true`. */
export function inviteLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[INVITE_SETTING] === true;
}

export const INVITE_APP = "dev.mini.creative";
export const INVITE_VIEW = "main";

/**
 * Everything an invite carries: the session, and the workspace and project it was copied in. The shell refuses a link
 * before Creative sees it by its own copy of this list (`LINK_PARAMS`, ui/shell/src/state/openLink.ts); a shell test
 * holds the two together, pattern for pattern.
 */
export const INVITE_RULES: Readonly<Record<"session" | "ws" | "prj", RegExp>> = {
  session: SESSION_ID,
  ws: /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,95}$/,
  prj: /^[A-Za-z0-9][A-Za-z0-9_./-]{0,63}$/,
};

/** Where a session lives: the workspace, and the project when it is a project's session. */
export interface InvitePlace { workspace: string; project: string | null }

const tail = (id: string) => id.slice(id.lastIndexOf("/") + 1);

/** The place a view's context names, or null when it cannot be written into a link (the link then names none). */
export function invitePlaceOf(context: unknown): InvitePlace | null {
  if (!context || typeof context !== "object") return null;
  const c = context as { workspace?: unknown; project?: unknown };
  if (typeof c.workspace !== "string" || !INVITE_RULES.ws.test(c.workspace)) return null;
  if (c.project === undefined || c.project === null || c.project === "") return { workspace: c.workspace, project: null };
  const project = typeof c.project === "string" ? tail(c.project) : "";
  return INVITE_RULES.prj.test(project) ? { workspace: c.workspace, project } : null;
}

/** The view params of an invite, or null when the session id cannot go in a link. */
export function inviteParams(session: string, place: InvitePlace | null): Record<string, string> | null {
  if (!INVITE_RULES.session.test(session)) return null;
  const at = place && INVITE_RULES.ws.test(place.workspace) && (place.project === null || INVITE_RULES.prj.test(place.project)) ? place : null;
  return { session, ...(at ? { ws: at.workspace, ...(at.project ? { prj: at.project } : {}) } : {}) };
}

/** The invite as text: the platform's deep link. Null when the session id cannot go in a link. */
export function inviteLink(session: string, place: InvitePlace | null): string | null {
  const params = inviteParams(session, place);
  if (!params) return null;
  const q = new URLSearchParams({ app: INVITE_APP, view: INVITE_VIEW, ...params });
  // A workspace is `account/workspace` (or `local:<id>`): the colon and slash are legal in a query and read better as is.
  return `mini://open?${q.toString().replace(/%3A/gi, ":").replace(/%2F/gi, "/")}`;
}

/**
 * The session an opening by link asks for, or null when the params are not an invite. An invite names a session and
 * nothing that describes it: params with a title or a kind are a hand-over from another app (Schedule's Join in Mini),
 * which keeps its own way in. Strict, as the shell is: a session, workspace or project out of shape is no invite.
 */
export function readInvite(params: unknown): { session: string; place: InvitePlace | null } | null {
  if (!params || typeof params !== "object" || Array.isArray(params)) return null;
  const p = params as Record<string, unknown>;
  if (typeof p.session !== "string" || !INVITE_RULES.session.test(p.session)) return null;
  if ("title" in p || "kind" in p || "starts" in p || "ends" in p) return null;
  const opt = (k: "ws" | "prj"): string | null | undefined => {
    const v = p[k];
    if (v === undefined) return null;
    return typeof v === "string" && INVITE_RULES[k].test(v) ? v : undefined;
  };
  const ws = opt("ws"), prj = opt("prj");
  if (ws === undefined || prj === undefined || (prj !== null && ws === null)) return null;
  return { session: p.session, place: ws === null ? null : { workspace: ws, project: prj } };
}

/** What is said when an invite names a session this workspace's list no longer has. */
export const INVITE_GONE = "That invite is for a session that is not in this list any more. Ask whoever sent it for a new one.";

/** What is said while there is no connection and the list on this device does not have the session a link names. */
export const LINK_WAITS = "You're offline, and this session is not on this device yet. It opens by itself when you're back online.";

/** The part of a room's scope the sheet reads: what kind of place it is, and its names. */
export interface InviteScope { kind: "personal" | "workspace" | "project"; label: { workspace: string; project?: string } }

/**
 * Who can join, in one line, from the room's own scope. A personal session lives on this device, so nobody else can:
 * then there is no link to give, and the line says how to bring people in instead.
 */
export function whoCanJoin(scope: InviteScope): { can: boolean; line: string } {
  if (scope.kind === "personal") return { can: false, line: "This session is on this device only, so nobody else can join it. Start it in a shared workspace or project to bring people in." };
  if (scope.kind === "project") {
    const name = scope.label.project?.trim();
    return { can: true, line: name ? `Anyone in the ${name} project can join with this link.` : "Anyone in this project can join with this link." };
  }
  const name = scope.label.workspace.trim();
  return { can: true, line: name ? `Anyone in ${name} can join with this link.` : "Anyone in this workspace can join with this link." };
}

/** How a link is opened today: links clicked outside Mini do not open Creative, so it is pasted into Mini's search. */
export const HOW_TO_OPEN = "They paste it into Mini's search to come straight in.";

/** The message "Copy invite" puts on the clipboard: the title, how to open it, and the link on its own line. */
export function inviteMessage(title: string, link: string): string {
  const t = title.trim() || "a session";
  return `Join “${t}” in Creative. Paste this into Mini's search:\n${link}`;
}

/**
 * When each module of a QR code appears as the code draws itself, as a share of the drawing time (0 to 1): a ripple out
 * from the middle, so the code opens like a door rather than printing line by line. The sheet multiplies it by a motion
 * token, so the drawing follows Mini's own pace and stops for reduced motion. The three corner eyes land last, together.
 */
export function rippleAt(x: number, y: number, size: number): number {
  const c = (size - 1) / 2;
  const far = Math.hypot(c, c) || 1;
  return Math.round((Math.hypot(x - c, y - c) / far) * 100) / 100;
}

/** Whether a module belongs to one of the three finder eyes (7 by 7 in three corners), which are drawn whole. */
export function inEye(x: number, y: number, size: number): boolean {
  const near = (v: number) => v < 7;
  const farEdge = (v: number) => v >= size - 7;
  return (near(x) && near(y)) || (farEdge(x) && near(y)) || (near(x) && farEdge(y));
}
