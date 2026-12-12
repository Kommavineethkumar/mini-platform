// The host as the live board tests give it to the worker: storage, scripted model replies, and action calls.
import type { ActionInfo } from "../src/core/types";
import { action } from "./fake";

export interface Slot { present: boolean; value?: unknown }
/** What the host's caps are called with, as far as these tests read it. */
export interface CapArgs { key: string; value?: unknown; expected: Slot; replacement: Slot; action?: string; input?: unknown; messages?: unknown; tools?: unknown; system?: unknown }
export type Responder = (args: CapArgs, n: number) => unknown[] | Promise<unknown[]>;
export const say = (t: string) => [{ type: "text", text: t }, { type: "done", stopReason: "end_turn", usage: { inputTokens: 5, outputTokens: 2 } }];
export const call = (id: string, name: string, input: unknown) => [{ type: "tool_use", id, name, input }, { type: "done", stopReason: "tool_use" }];
/** The host's answer to one action call (`InvokeResponse`), or a promise of it. */
export type Invoke = (action: string, input: unknown) => unknown;

/** How the host answers a question the run puts to the person (`actions.invoke` ask, then wait): the request's final state. */
export type AskDecision = { status: "allowed"; answer: { choiceId?: string; text?: string } } | { status: "expired" | "denied" };
/** The person's side of a question; it settles when they have decided (or the question has expired). `n` counts the questions so far. */
export type AskHost = (q: { prompt: string; choices: { id: string; label: string }[] }, n: number) => AskDecision | Promise<AskDecision>;

/**
 * A ctx shaped like the host's QuickJS runtime (see worker.test.ts), with model replies from `respond`. `invoke` answers
 * the run's action calls in the host's place (liveboard.join.test.ts in Canvas passes them to the real Canvas).
 */
export function fakeCtx(respond: Responder, settings: Record<string, unknown> = {}, kv = new Map<string, unknown>(), invoke?: Invoke, actions: ActionInfo[] = [action("notes.create.v1", "local"), action("notes.list.v1")], askHost?: AskHost) {
  const calls: { cap: string; op: string; args: CapArgs }[] = [];
  let n = 0;
  const questions = new Map<string, Promise<AskDecision>>();
  const ctx = {
    actor: { kind: "user" as const },
    context: { workspace: "local:ws_1" },
    settings: { defaultMode: "full", maxSteps: 25, memory: false, ...settings },
    log() {},
    async invoke() {
      throw new Error("use actions.invoke cap");
    },
    async cap(cap: string, op: string, args = {} as CapArgs) {
      calls.push({ cap, op, args });
      if (cap === "storage.kv" && op === "compareExchange") {
        const old = kv.get(args.key), expected = args.expected.present ? args.expected.value : undefined;
        if (JSON.stringify(old) !== JSON.stringify(expected)) return { swapped: false };
        if (args.replacement.present) kv.set(args.key, JSON.parse(JSON.stringify(args.replacement.value))); else kv.delete(args.key);
        return { swapped: true };
      }
      if (cap === "storage.kv" && op === "get") return { value: kv.has(args.key) ? JSON.parse(JSON.stringify(kv.get(args.key))) : undefined };
      if (cap === "storage.kv" && op === "set") return void kv.set(args.key, JSON.parse(JSON.stringify(args.value)));
      if (cap === "storage.kv" && op === "delete") return void kv.delete(args.key);
      if (cap === "model" && op === "complete") return respond(args, n++);
      if (cap === "actions.invoke" && op === "list") return { actions };
      if (cap === "actions.invoke" && op === "invoke") return invoke ? invoke(String(args.action), args.input) : args.action === "canvas.liveboard.apply.v1" ? { status: "ok", output: { applied: true, frame: "frame_1" }, invocation: "i" } : { status: "ok", output: { id: "n_1" }, invocation: "i" };
      if (cap === "actions.invoke" && (op === "endTask" || op === "skills")) return {};
      if (cap === "notify") return {};
      if (cap === "actions.invoke" && op === "ask" && askHost) {
        const q = args as unknown as { prompt: string; choices?: { id: string; label: string }[] };
        const id = `req_${questions.size + 1}`;
        questions.set(id, Promise.resolve(askHost({ prompt: q.prompt, choices: q.choices ?? [] }, questions.size)));
        return { request: id };
      }
      if (cap === "actions.invoke" && op === "wait" && askHost) {
        const decided = await questions.get(String((args as unknown as { request: string }).request));
        if (!decided) throw Object.assign(new Error("no such request"), { code: "not_found" });
        return { request: decided };
      }
      throw Object.assign(new Error(`unexpected ${cap}/${op}`), { code: "not_found" });
    },
  };
  const invoked = () => calls.filter((c) => c.cap === "actions.invoke" && c.op === "invoke").map((c) => c.args);
  return { ctx, calls, kv, invoked, models: () => calls.filter((c) => c.cap === "model" && c.op === "complete").map((c) => c.args) };
}
export const runIn = (kv: Map<string, unknown>) => ([...kv.keys()].find((k) => k.startsWith("run:")) ?? "").slice(4);
export const ON = { labsLiveBoard: true, liveBoard: "always" };
