// The host as People meets it: `storage.person` with the host's limits, its owner check (crates/mini-host/src/personscope.rs),
// and `ctx.invoke` that calls People's own actions as People, as the runtime does for anyone but an agent.
import { createTestHost, type TestCaller } from "@mini/sdk/testing";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { WorkerCtx } from "@mini/sdk/worker";
import type { Contact, Draft, PeopleActions } from "../src/types";

export const manifest = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../manifest.json"), "utf8"));
export const APP = "dev.mini.people";
type Json = Record<string, unknown>;
type Worker = Record<string, (input: unknown, ctx: unknown) => unknown>;

export const APP_CALLER = { actor: { kind: "app", appId: APP } } as TestCaller;

export interface FakeOptions {
  /** The host has no `getMany` here, as a Mini from before it. */
  old?: boolean;
  /**
   * The host lends People's store, for reading, to a lookup that Mini's Agent asked for. The host of today does not: this is
   * the change that docs/design/people.md, "Asked by the Agent", asks of it.
   */
  lends?: boolean;
  /** Other apps' actions. One that is not here is of an app that is not installed. */
  others?: Record<string, (input: never, ctx: WorkerCtx) => unknown>;
  /** Throw to make a write fail. */
  onWrite?: (op: string, key: string) => void;
}

const bytes = (s: string) => new TextEncoder().encode(s).byteLength;
const no = (code: string, message: string) => Object.assign(new Error(message), { code });

export function fakeHost(worker: object, options: FakeOptions = {}) {
  const store = new Map<string, unknown>();
  const actions = worker as Worker;
  const host = createTestHost({
    manifest, ...APP_CALLER,
    caps: {
      "storage.person": (op, args: Json, ctx) => {
        const actor = ctx.actor as { kind: string; appId?: string };
        const lent = options.lends && actor.kind === "agent" && actor.appId === "dev.mini.agent" && ["get", "getMany", "list"].includes(op);
        if (!lent && (!(actor.kind === "app" || actor.kind === "agent") || actor.appId !== APP)) throw no("forbidden", "Only the app itself can use its person-wide storage.");
        if (options.old && op === "getMany") throw no("not_found", "storage.person has no operation getMany.");
        const key = String(args.key ?? "");
        if (["get", "set", "delete"].includes(op) && (!key || bytes(key) > 512)) throw no("invalid_input", "bad key");
        switch (op) {
          case "get": return { value: structuredClone(store.get(key) ?? null) };
          case "getMany": {
            const keys = args.keys as string[];
            if (keys.length > 500) throw no("invalid_input", "`keys` may contain at most 500 items");
            return { values: Object.fromEntries(keys.filter((k) => store.has(k)).map((k) => [k, structuredClone(store.get(k))])) };
          }
          case "set": {
            if (ctx.context.org && args.aboutMe !== true) throw no("forbidden", "Mark it as about you.");
            if (bytes(JSON.stringify(args.value)) > 1024 * 1024) throw no("invalid_input", "value is larger than 1 MB");
            options.onWrite?.(op, key);
            store.set(key, JSON.parse(JSON.stringify(args.value)));
            return { ok: true };
          }
          case "delete": options.onWrite?.(op, key); store.delete(key); return { ok: true };
          case "list": return { keys: [...store.keys()].filter((k) => k.startsWith(String(args.prefix ?? ""))).sort() };
        }
        throw no("not_found", `storage.person has no operation ${op}.`);
      },
    },
    actions: { ...(options.others as Record<string, (input: unknown, ctx: WorkerCtx) => unknown>), ...Object.fromEntries(Object.keys(actions).map((id) => [id, (input, ctx) => {
      const actor = ctx.actor as { kind: string };
      const as = actor.kind === "agent" || actor.kind === "external" ? { actor: ctx.actor } : APP_CALLER;
      return actions[id]?.(input, host.ctxFor({ ...as, context: ctx.context }));
    }])) },
  });
  const run = <K extends keyof PeopleActions>(id: K, input?: PeopleActions[K]["input"], caller?: TestCaller): Promise<PeopleActions[K]["output"]> =>
    host.run(worker, id, input, caller);
  return { host, store, run, options };
}

export const draft = (name: string, more: Partial<Draft> = {}): Draft => ({ name, emails: [], phones: [], links: [], addresses: [], tags: [], dates: [], ...more });
export const contact = (id: string, name: string, more: Partial<Contact> = {}): Contact => ({ ...draft(name), id, createdAt: 1, updatedAt: 1, ...more });
/** What was thrown, so that its code and words can both be checked. */
export const thrown = (p: Promise<unknown>): Promise<{ code?: string; message: string; detail?: { reason?: string } }> => p.then(() => { throw new Error("nothing was thrown"); }, (e) => e);
