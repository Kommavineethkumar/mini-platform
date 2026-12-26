// Prompts a team shares: words someone wrote once, for anyone in the workspace to use. Picking one puts its words in the message
// box and nothing more, so what a teammate wrote is read before it is sent. What the room hands out passes `checkPrompt` and
// `promptsOf` before it is shown. docs/design/agent-shared-chats.md
import { cleanLine, cleanText, isPerson, type Person, type Row, TOKEN, whole } from "./shared";

export const PROMPTS_ROOM = "chat-prompts";
export const PROMPT_NAME_CHARS = 60;
/** At four bytes a character this still fits the 32 KB one entry may hold. */
export const PROMPT_CHARS = 6000;
/** Past this the list is not one anybody reads through. */
export const MAX_PROMPTS = 100;
const LATEST = 7_258_118_400_000;

export interface TeamPrompt { v: 1; id: string; by: Person; at: number; name: string; text: string }
/** One as "/" lists it. */
export interface SlashPrompt { /** What is typed after "/". */ name: string; description: string; text: string }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Nothing when `value` is a shared prompt, otherwise what is wrong (for the SDK, never for the screen). */
export function checkPrompt(id: string, value: unknown): string | null {
  if (!isRecord(value) || value.v !== 1 || value.id !== id || !TOKEN.test(id)) return "not a prompt";
  if (!Object.keys(value).every((k) => ["v", "id", "by", "at", "name", "text"].includes(k))) return "not a prompt";
  if (!isPerson(value.by) || !whole(value.at, 1, LATEST)) return "no one shared it";
  if (typeof value.name !== "string" || !value.name || cleanLine(value.name, PROMPT_NAME_CHARS) !== value.name) return "name not allowed";
  return typeof value.text === "string" && value.text !== "" && value.text.length <= PROMPT_CHARS && cleanText(value.text) === value.text ? null : "text not allowed";
}

/** The prompts to show, by name. One whose name is not the account that wrote it is left out. */
export function promptsOf(rows: readonly Row[]): TeamPrompt[] {
  return rows.filter((r) => checkPrompt(r.id, r.value) === null && (r.value as TeamPrompt).by.id === r.by).map((r) => r.value as TeamPrompt)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }) || a.at - b.at || (a.id < b.id ? -1 : 1)).slice(0, MAX_PROMPTS);
}

/** Workspace owners and admins may take down what someone else shared. In a project they are its managers. */
export const mayRemove = (prompt: Pick<TeamPrompt, "by">, me: string | undefined, role: string | undefined): boolean =>
  prompt.by.id === me || role === "owner" || role === "admin" || role === "manager";

const slug = (words: string) => words.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().match(/[a-z0-9]+/g)?.join("-").slice(0, 34).replace(/-+$/, "") || "team-prompt";

/** The prompts as "/" lists them, each under its own name in letters a command can have. `taken` keep theirs. */
export function slashPrompts(prompts: readonly TeamPrompt[], taken: readonly string[]): SlashPrompt[] {
  const used = new Set(taken.map((n) => n.toLowerCase()));
  return prompts.map((p) => {
    const base = slug(p.name);
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base}-${n}`;
    used.add(name);
    const line = cleanLine(p.text.slice(0, 400), 400);
    return { name, description: `${p.by.name}: ${line.length > 100 ? `${line.slice(0, 99).trimEnd()}…` : line}`, text: p.text };
  });
}
