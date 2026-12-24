// "Ask in another project…" on a message of the person's own (ui/AskElsewhere.tsx): the person's other projects and workspaces,
// which messages may go, what goes along, and the hand-off that opens the Agent there with the words in a new chat. Pure.
//
// The person carries their own words, as they would by hand. Of what the message carried, only a web page goes, as its title and
// address, which anybody can open; notes, tasks, events, files, other chats, memory and what a page said stay. Nothing the
// agent answered goes. It arrives as a draft: `source: "elsewhere"` is never sent by itself (core/launch.ts).
import { sourceUrl } from "@mini/sdk";
import { MAX_ATTACHMENTS, MAX_PREFILL, type Elsewhere } from "./launch";
import { roomFromShell, writeRoom } from "./memory/rooms";
import { cardLine, runMayShare } from "./run-card";
import { kindRefusal } from "./team/shared";
import type { Conversation, ConvItem, Run } from "./types";
import { bareId as bare, lacksAccount, workspaceIn } from "./workspaceId";

const MAX_ID = 200, MAX_NAME = 80, MAX_PLACES = 500;

/** A place as `openView`'s `context` names it. */
export interface PlaceContext { workspace: string; account?: string; org?: string; project?: string }
/** A project, or a workspace outside its projects. */
export interface AskPlace {
  key: string;
  name: string;
  /** The quiet line under the name. */
  line: string;
  kind: "project" | "workspace";
  context: PlaceContext;
}
export interface Here { workspace?: string | undefined; project?: string | undefined }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.slice(0, MAX_PLACES).filter(isRecord) : []);
const idOf = (v: unknown): string => (typeof v === "string" && v.length <= MAX_ID && /^[\x21-\x7e]+$/.test(v) ? v : "");

/**
 * Every place the host lists (`storage.person/contexts`, the list the project picker reads): each workspace, then its projects. One
 * that has no id or no name is dropped. The host gives a team's workspace by its bare id and its account; Mini's context has both.
 */
export function readPlaces(raw: unknown): AskPlace[] {
  const out: AskPlace[] = [];
  for (const w of list(isRecord(raw) ? raw.workspaces : undefined)) {
    const id = idOf(w.id), name = cardLine(w.name, MAX_NAME), account = idOf(w.account), org = isRecord(w.org) ? w.org : {}, orgId = idOf(org.id);
    if (!id || !name) continue;
    const at: PlaceContext = { workspace: workspaceIn(id, account), ...(account ? { account } : {}), ...(orgId ? { org: orgId } : {}) };
    const team = cardLine(org.name, MAX_NAME);
    out.push({ key: at.workspace, name, line: team ? `Workspace · ${team}` : "Workspace", kind: "workspace", context: at });
    for (const p of list(w.projects)) {
      const project = idOf(p.id), called = cardLine(p.name, MAX_NAME);
      if (project && called) out.push({ key: `${at.workspace} ${bare(project)}`, name: called, line: team && team !== name ? `${name} · ${team}` : name, kind: "project", context: { ...at, project } });
    }
  }
  return out;
}

// A chat put in a project from the chat list kept the workspace's bare id once.
const sameWorkspace = (p: AskPlace, here: Here): boolean => !!here.workspace && (p.context.workspace === here.workspace || (!here.workspace.includes("/") && bare(p.context.workspace) === here.workspace));
const isHere = (p: AskPlace, here: Here): boolean => sameWorkspace(p, here) && bare(p.context.project) === bare(here.project);

/** The place `here` is, when the list has it. */
export const placeAt = (places: readonly AskPlace[], here: Here): AskPlace | undefined => places.find((p) => isHere(p, here));

/** Where else it can be asked: the projects of this workspace, the workspace itself, then the other workspaces, each with its projects. */
export function otherPlaces(places: readonly AskPlace[], here: Here): AskPlace[] {
  const else_ = places.filter((p) => !isHere(p, here)), near = else_.filter((p) => sameWorkspace(p, here));
  return [...near.filter((p) => p.kind === "project"), ...near.filter((p) => p.kind === "workspace"), ...else_.filter((p) => !near.includes(p))];
}

/** Those whose name or line has every word typed. */
export function findPlaces(places: readonly AskPlace[], typed: string): AskPlace[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  return places.filter((p) => { const text = `${p.name} ${p.line}`.toLowerCase(); return words.every((w) => text.includes(w)); });
}

/**
 * The whole id of the workspace of a chat that holds only the bare one (core/workspaceId.ts), or undefined when it needs none, no
 * place the person has fits it, or two do: the same bare id in two accounts.
 */
export function wholeWorkspace(places: readonly AskPlace[], chat: Pick<Conversation, "projectId" | "projectWorkspace">): string | undefined {
  if (!chat.projectId || !lacksAccount(chat.projectWorkspace)) return undefined;
  const fits = places.filter((p) => p.kind === "project" && isHere(p, { workspace: chat.projectWorkspace, project: chat.projectId }));
  return fits.length === 1 ? fits[0]?.context.workspace : undefined;
}

/** Where a chat works: its project, or else where the window is. */
export const chatIsAt = (conv: Pick<Conversation, "projectId" | "projectWorkspace">, context: Here | undefined): Here =>
  conv.projectId ? { workspace: conv.projectWorkspace ?? context?.workspace, project: conv.projectId } : { workspace: context?.workspace, project: context?.project };

/** Whether words of this chat may go elsewhere: every run in it is on record and may share (no private tab, no Room). */
export function chatMayBeNamed(conv: Pick<Conversation, "items"> | undefined, runs: Readonly<Record<string, Run | undefined>> | undefined): boolean {
  return !!conv && (conv.items ?? []).every((i) => { const r = i.kind === "run" ? runs?.[i.runId] : undefined; return i.kind !== "run" || (!!r && runMayShare(r)); });
}

type UserItem = Extract<ConvItem, { kind: "user" }>;

/**
 * The message, when its words are the person's own and may leave its chat: not in a bot's, a mail's or a task's chat, not in a Room,
 * not in a chat with a run that used a private tab, ran Incognito or is walled in a Room, and not one that a worker or a mail sent.
 */
export function askableMessage(conv: Conversation | undefined, runs: Readonly<Record<string, Run | undefined>>, room: unknown, itemId: string): UserItem | undefined {
  if (!conv || kindRefusal(conv) || writeRoom(roomFromShell(room)) || !chatMayBeNamed(conv, runs)) return undefined;
  const items = conv.items ?? [], at = items.findIndex((i) => i.id === itemId), item = items[at];
  if (item?.kind !== "user" || !item.text.trim()) return undefined;
  const next = items.slice(at + 1).find((i) => i.kind !== "note"), run = next?.kind === "run" ? runs[next.runId] : undefined;
  return run && (run.origin !== "ui" || run.parentRunId || run.mail) ? undefined : item;
}

export interface Carried {
  prefill: string;
  /** Web pages, as a title and an address with nothing in it that signs anyone in. */
  pages: { kind: "page"; title: string; url: string }[];
  /** How many of the things on the message stay. */
  stays: number;
  /** The words are longer than a draft holds. */
  cut: boolean;
}

export function carriedOf(item: Pick<UserItem, "text" | "attachments">): Carried {
  const words = item.text.trim(), all = item.attachments ?? [], pages: Carried["pages"] = [];
  for (const a of all) {
    const url = a.kind === "page" && pages.length < MAX_ATTACHMENTS ? sourceUrl(a.from?.kind === "page" ? a.from.url : a.url) : null;
    if (url) pages.push({ kind: "page", title: cardLine((a.from?.kind === "page" && a.from.title) || a.label) || "Web page", url });
  }
  return { prefill: words.slice(0, MAX_PREFILL).replace(/[\ud800-\udbff]$/, ""), pages, stays: all.length - pages.length, cut: words.length > MAX_PREFILL };
}

/** The one line that says what else goes, or stays. Nothing when the message is only words. */
export function carriedLine({ pages, stays, cut }: Carried): string {
  const go = pages.length ? `The web ${pages.length === 1 ? "page goes" : "pages go"} along.` : "", stay = stays ? `${go ? "Other attached" : "Attached"} items stay here.` : "";
  return [cut ? "Only the start of it fits." : "", go, stay].filter(Boolean).join(" ");
}

/** An id that is used once, as the shell makes one for a question taken to another Room. */
const onceId = (): string => `cx_${[...crypto.getRandomValues(new Uint8Array(16))].map((b) => (b % 36).toString(36)).join("")}`;

/** `mini.ui.openView`: the Agent in that place. Mini goes there first, and says so itself when the workspace is not the person's any more. */
export const askThere = (place: AskPlace, c: Carried, id = onceId()) => ({
  view: "main", slot: "pane" as const, context: place.context,
  params: { source: "elsewhere", crossing: id, prefill: c.prefill, ...(c.pages.length ? { attachments: c.pages } : {}), data: { project: place.context.project ?? "" } },
});

// ---------------------------------------------------------------- the other side

/** The chat it waits in, kept in the project it is in, as "Use this project" in the message box keeps it. */
export const chatFor = (id: string, now: number, context: Here | undefined, places: readonly AskPlace[]): Conversation => {
  const at = context?.project ? placeAt(places, context) : undefined;
  return { id, title: "New chat", createdAt: now, updatedAt: now, items: [], history: [], ...(at && context?.project ? { project: at.name.slice(0, 40), projectId: context.project, projectWorkspace: context.workspace } : {}) };
};
/** Mini opens the workspace when the project in it is gone. */
export const projectGone = (e: Elsewhere, context: Here | undefined): boolean => !!e.project && bare(e.project) !== bare(context?.project);
export const PROJECT_GONE = "The project you picked is not there any more, so this chat is in its workspace. Nothing was sent.";
