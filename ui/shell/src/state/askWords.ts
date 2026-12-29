// Who asks for something, and what, in words. The host writes a request's summary with the asking app's name ("Check-ins wants to
// create a team board task (Board)", crates/mini-host/src/app_words.rs; an older host wrote its id); every line the shell shows
// of it reads it through here: "Check-ins wants to add a task to your Board: “Ask Priya for the contract”" (summaryShown.ts,
// glanceSafe.ts's callers, trustModel.ts `cardFor`).
//
// The words must stay exactly true, since the person decides by them:
// - the asker is the app the host says it is (`actor.appId`), never what the call says about itself; its name is the installed
//   manifest's, and an app Mini did not make always carries its publisher, so one called "Notes" can't pass for Notes;
// - what it wants is Mini's own phrase only for Mini's own actions, else the host's sentence as it is;
// - the title in quotes is the one in the call, left out when it reads as a secret.
// Only for what is shown: the request, what is decided and what is sent never read through this.
import type { ApprovalRequest } from "@mini/types";
import { looksLikeSecret } from "./secretWords";
import { NOT_FROM_MINI, appNameFromId, isMiniAppId } from "@mini/types/appNames";
import { ownName, type Told } from "./toldApart";

/** What this file reads of an installed app. `firstParty` is the host's word (an older host sends none), `source` where it came from. */
export interface KnownApp extends Told { firstParty?: boolean; source?: string; manifest: { name: string; publisher?: { name?: string } } }

let lookup: (id: string) => KnownApp | undefined = () => undefined;
/** The store names itself as where the installed apps are; read on each call, so a line follows an app that arrives or changes. */
export const setAppLookup = (f: (id: string) => KnownApp | undefined): void => { lookup = f; };

/** A name as one short line of ordinary characters: a name with a line break or a mark that turns the text round could rewrite the sentence around it. */
const plain = (s: string | undefined, max: number): string => {
  const t = (s ?? "").replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, " ").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1), gap = cut.lastIndexOf(" ");
  return `${(gap > max * 0.6 ? cut.slice(0, gap) : cut).replace(/[\s,;:.\uD800-\uDBFF]+$/, "")}…`;
};

/** Whether an app is Mini's own: the host says so, or its id is in the namespace the host keeps and nothing says otherwise. An app
 *  a developer links from their own computer keeps its name (the host's own rule, `apps::violates_namespace`). */
const ours = (id: string, a: KnownApp | undefined): boolean =>
  a?.firstParty === true || (isMiniAppId(id) && (a?.firstParty === undefined || a.source === "dev"));

/** The installed app's name, or a readable form of its id. For lines where nothing is decided; `askingApp` says who asks. */
export const appWords = (id: string): string => plain(lookup(id)?.manifest.name, 60) || appNameFromId(id);

/** The app that asks, by name: with its publisher when Mini did not make it ("Notes by Acme"; for an app made in Builder who shares it,
 *  since every one of those has Builder's name for its publisher), and a publisher that calls itself
 *  Mini is not believed ("Notes (not from Mini)"). `known` is the name a page has for an app this window does not list. */
export function askingApp(id: string, known?: string): string {
  if (!id) return known || "An app";
  const a = lookup(id);
  const name = plain(a && ownName(a), 60);
  if (!a || !name) return known && known !== id ? known : appNameFromId(id);
  if (ours(id, a)) return name;
  const by = plain(a.sharedBy || a.manifest.publisher?.name, 40);
  if (by && !/\bmini\b/i.test(by.normalize("NFKC"))) return `${name} by ${by}`;
  return a.firstParty === undefined && !by ? name : `${name} ${NOT_FROM_MINI}`;
}

/** What Mini's own actions do, after "{app} wants to". Any other action keeps the words its app gave it. */
const DOES: Readonly<Record<string, string>> = {
  "teamboard.task.create.v1": "add a task to your Board",
  "teamboard.task.update.v1": "change a task on your Board",
  "teamboard.task.comment.v1": "comment on a task on your Board",
  "notes.create.v1": "make a note in Notes",
  "notes.meeting.start.v1": "make a meeting note in Notes",
  "focus.session.start.v1": "start a focus block in Focus",
  "focus.session.pause.v1": "pause your focus block in Focus",
  "focus.session.resume.v1": "resume your focus block in Focus",
  "focus.session.complete.v1": "finish your focus block in Focus",
  "focus.session.cancel.v1": "cancel your focus block in Focus",
  "schedule.event.create.v1": "add an event to your Schedule",
};

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** A title in the sentence: short enough that the line names the app, the thing and the risk in a notice's three lines. The whole call is in the card's details. */
const TITLE_MAX = 48;

/** What `askSentence` reads of a request. */
export type Asked = { summary?: string | null } & Partial<Pick<ApprovalRequest, "actor" | "action" | "appId" | "detail">>;

/** The app that raised a request, by name; nothing when a person, an agent or Mini did. */
export const askerOf = (r: Pick<Asked, "actor">): string | undefined => (r.actor?.kind === "app" ? askingApp(r.actor.appId) : undefined);

/** A request's summary with the asking app by name. A request nobody's app raised, and any other summary, is as the host wrote it. */
export function askSentence(r: Asked): string {
  const s = typeof r.summary === "string" ? r.summary : "";
  if (r.actor?.kind !== "app") return s;
  const id = r.actor.appId;
  const who = askingApp(id), app = lookup(id), named = app && ownName(app);
  // The whole name before the bare one: "Notes by Acme" starts with "Notes" too.
  const lead = [id, who, named].find((x) => !!x && s.startsWith(`${x} `));
  if (!lead) return s;
  const rest = s.slice(lead.length);
  if (!rest.startsWith(" wants to ") || !r.action) return who + rest;
  const does = r.appId && ours(r.appId, lookup(r.appId)) && isMiniAppId(r.appId) && Object.hasOwn(DOES, r.action) ? DOES[r.action] : undefined;
  const input = isRecord(r.detail) && isRecord(r.detail.input) ? r.detail.input : {};
  // Quotes inside a title are written straight, so a title can't seem to end early and go on in Mini's voice.
  const title = typeof input.title === "string" ? plain(input.title, TITLE_MAX).replace(/[“”]/g, "\"") : "";
  return `${who}${does ? ` wants to ${does}` : rest}${title && !looksLikeSecret(title) ? `: “${title}”` : ""}`;
}
