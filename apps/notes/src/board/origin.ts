// Where a decision on Board came from: the person's own note it was added from, answered from the record Notes keeps of what
// it sent (`board:<note id>`, send.ts). A note's title is private, so only Board, as the host names it, and the person get an
// answer, one task at a time, and only for a decision that was added from here. Nothing about any other note, and nothing
// that the note says.
import type { WorkerCtx } from "@mini/sdk/worker";
import { KEY_PREFIX, isTrashed, type Note, wrongInput } from "../core";
import { noteName, plainWords } from "../todos/model";
import { ID, sentOf } from "./model";
import { sentKey } from "./send";

const BOARD = "dev.mini.teamboard";
export interface OriginInput { task: string; expectedWorkspace?: string }
export interface OriginOutput { note?: { noteId: string; title: string } }

export async function decisionOrigin(input: OriginInput, ctx: WorkerCtx, readMany: (keys: string[]) => Promise<Map<string, unknown>>): Promise<OriginOutput> {
  const { actor } = ctx;
  if (ctx.task || !(actor?.kind === "user" || (actor?.kind === "app" && actor.appId === BOARD))) throw Object.assign(new Error("Only Board and you can ask which note a decision is from."), { code: "forbidden" });
  if (input?.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw Object.assign(new Error("Workspace changed; return to the original workspace."), { code: "conflict" });
  if (typeof input?.task !== "string" || !ID.test(input.task)) throw wrongInput('"task" must be the id of a task on Board');
  const start = sentKey(""), keys = (await ctx.cap<{ keys?: unknown }>("storage.kv", "list", { prefix: start }))?.keys;
  const records = await readMany(Array.isArray(keys) ? keys.filter((k): k is string => typeof k === "string") : []);
  const from = [...records].find(([, v]) => sentOf(v).some((s) => s.decision && s.id === input.task))?.[0].slice(start.length);
  const note = from && (await readMany([KEY_PREFIX + from])).get(KEY_PREFIX + from) as Note | undefined;
  return note && typeof note.text === "string" && !isTrashed(note) ? { note: { noteId: note.id, title: plainWords(noteName(note.text)).slice(0, 200) } } : {};
}
