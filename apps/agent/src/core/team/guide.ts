// Team guidelines: one text a workspace or project keeps about how its people work. An agent follows it only after its own person
// has read it and turned it on, and then follows the words that were read. Those are kept on the device, so a teammate's change
// does nothing until the person has seen it. docs/design/agent-shared-chats.md
import { projectInstructionBodies, joinProjectInstructions } from "../project-context";
import type { Conversation, KvStore, ProjectContextInfo } from "../types";
import { bare, cleanText, isPerson, type Person, type Row, whole } from "./shared";

export const GUIDE_ROOM = "chat-guide";
/** The room holds this one entry. */
export const GUIDE_ID = "guidelines";
/** Every message of everyone who follows them carries these words, so they stay short. */
export const GUIDE_CHARS = 3000;
/** What a run calls them, in its context and its review. */
export const GUIDE_NAME = "Team guidelines";
const LATEST = 7_258_118_400_000;

export interface Guide { v: 1; by: Person; at: number; text: string }
/** The words one person read and turned on, with who wrote them and when. */
export interface Kept extends Guide { /** When they were turned on. */ on: number }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const goodWords = (v: Record<string, unknown>) => isPerson(v.by) && whole(v.at, 1, LATEST) && typeof v.text === "string" && v.text !== "" && v.text.length <= GUIDE_CHARS && cleanText(v.text) === v.text;

/** Nothing when `value` is a team's guidelines, otherwise what is wrong (for the SDK, never for the screen). */
export function checkGuide(id: string, value: unknown): string | null {
  if (id !== GUIDE_ID || !isRecord(value) || value.v !== 1 || !Object.keys(value).every((k) => ["v", "by", "at", "text"].includes(k))) return "not guidelines";
  return goodWords(value) ? null : "words not allowed";
}

/** The team's guidelines with their revision. Left out when the name on them is not the account that wrote them. */
export function guideOf(rows: readonly Row[]): { guide: Guide; seq: number } | undefined {
  const row = rows.find((r) => r.id === GUIDE_ID && checkGuide(r.id, r.value) === null && (r.value as Guide).by.id === r.by);
  return row && { guide: row.value as Guide, seq: row.seq ?? 0 };
}

// ------------------------------------------------------------------ what this device follows

export interface GuidePlace { workspace?: string; project?: string }
/** Where the words a person turned on are kept: one for each workspace and each project. */
export const guideKey = (place: GuidePlace): string | undefined => place.workspace ? `teamguide/${bare(place.workspace)}/${bare(place.project) ?? "-"}` : undefined;

const isKept = (v: unknown): v is Kept => isRecord(v) && v.v === 1 && goodWords(v) && whole(v.on, 1, LATEST);

export async function keptGuide(store: Pick<KvStore, "get">, place: GuidePlace): Promise<Kept | undefined> {
  const key = guideKey(place);
  const saved = key === undefined ? undefined : await store.get(key).catch(() => undefined);
  return isKept(saved) ? saved : undefined;
}

/** Whether a chat is one of the person's own that runs in this place. A bot, a mail and a task work for others too. */
export const guideCovers = (conv: Pick<Conversation, "bot" | "mailOf" | "workOf" | "projectId"> | undefined, place: GuidePlace): boolean =>
  !conv || (!conv.bot && !conv.mailOf && !conv.workOf && (!conv.projectId || bare(conv.projectId) === bare(place.project)));

/**
 * A run's instructions with the guidelines its person turned on for where it runs. The chat's cached instructions are left as they are, so turning them off counts from the next message.
 */
export async function withGuide(store: Pick<KvStore, "get">, info: ProjectContextInfo | undefined, conv: Pick<Conversation, "bot" | "mailOf" | "workOf" | "projectId">, place: GuidePlace): Promise<ProjectContextInfo | undefined> {
  if (!guideCovers(conv, place)) return info;
  const kept = await keptGuide(store, place);
  if (!kept) return info;
  const part = { path: GUIDE_NAME, body: kept.text };
  return {
    ...info,
    files: [...(info?.files ?? []), { path: GUIDE_NAME, bytes: new TextEncoder().encode(kept.text).byteLength, loadedAt: kept.on }],
    text: joinProjectInstructions([...projectInstructionBodies(info), part]),
  };
}
