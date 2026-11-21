// @vitest-environment happy-dom
// Reopening the Agent: the chat that was in front and its unsent text come back per workspace; nothing is sent or resumed.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { parseLaunch } from "../src/core/launch";
import type { CompleteRequest } from "../src/core/types";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";
import { selectionKey } from "../src/ui/restore";
import { Composer } from "../src/ui/parts";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

/** One kv namespace per workspace, like the host's; `switchTo` changes the context and tells the views. */
function world() {
  const spaces = new Map<string, Map<string, unknown>>();
  const listeners = new Set<(v: any) => void>();
  const requests: CompleteRequest[] = [];
  const ctx = { workspace: "local:a" };
  const ns = () => { if (!spaces.has(ctx.workspace)) spaces.set(ctx.workspace, new Map()); return spaces.get(ctx.workspace)!; };
  const mini = {
    context: ctx,
    settings: {},
    on: (ev: string, cb: (v: any) => void) => { if (ev === "context") listeners.add(cb); return () => listeners.delete(cb); },
    kv: {
      get: async (k: string) => ns().get(k),
      set: async (k: string, v: unknown) => void ns().set(k, structuredClone(v)),
      delete: async (k: string) => void ns().delete(k),
      list: async () => [...ns().keys()],
    },
    model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
    cap: async (c: string, op: string, arg?: any) => {
      if (c === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(ns().get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) ns().set(arg.key, structuredClone(arg.replacement.value)); else ns().delete(arg.key);
        return { swapped: true };
      }
      return c === "actions.invoke" && op === "list" ? { actions: [] } : {};
    },
    capStream: async function* (_c: string, _op: string, req: CompleteRequest) {
      requests.push(structuredClone(req));
      yield { type: "text", text: "Sure." };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    },
    actions: { list: async () => [] },
    ui: { setTitle() {}, island() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  const switchTo = async (workspace: string) => {
    ctx.workspace = workspace;
    await act(async () => { for (const cb of [...listeners]) cb({ context: { ...ctx } }); await new Promise((r) => setTimeout(r, 20)); });
  };
  return { mini, requests, ns, switchTo };
}

const init = { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main" } } as never;
const mk = (w: ReturnType<typeof world>) => new Controller(w.mini as never, init);
function View({ c }: { c: Controller }) {
  const s = useCtl(c);
  return <Composer key={s.conv?.id ?? "new"} c={c} s={s} />;
}
const settle = async (c: Controller) => { for (let i = 0; i < 5; i++) await act(async () => { await c.session.idle(); await new Promise((r) => setTimeout(r, 0)); }); };

/** Make a chat in the current workspace by sending `text`, then leave `draft` unsent in its composer. */
async function chatWith(c: Controller, text: string, draft: string): Promise<string> {
  await act(async () => { render(<View c={c} />, root); });
  await act(async () => { c.applyLaunch(parseLaunch({ prefill: text, source: "palette" })); });
  const box = () => root.querySelector("textarea")!;
  await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  await settle(c);
  const id = c.state.conv!.id;
  c.saveDraft(id, draft);
  await c.flushDrafts();
  return id;
}

describe("reopening the Agent", () => {
  it("brings back the chat in front and its unsent text, keyed by workspace, without sending or resuming", async () => {
    const w = world();
    const first = mk(w);
    await first.load({ openLast: false });
    const id = await chatWith(first, "hello there", "half typed");
    expect(w.ns().get(selectionKey("local:a"))).toBe(id);
    await first.dispose();
    render(null, root);
    const sent = w.requests.length;

    const second = mk(w);
    await second.load({ openLast: true });
    await act(async () => { render(<View c={second} />, root); });
    await settle(second);
    expect(second.state.conv?.id).toBe(id);
    expect(root.querySelector("textarea")!.value).toBe("half typed");
    // Nothing was sent or resumed by restoring it.
    expect(w.requests).toHaveLength(sent);
    expect(second.state.conv?.lastStatus).not.toBe("running");
    expect(second.state.session?.running ?? false).toBeFalsy();
    second.dispose();
  });

  it("falls back to the list, without an error, when that chat was deleted", async () => {
    const w = world();
    const first = mk(w);
    await first.load({ openLast: false });
    const id = await chatWith(first, "to be removed", "");
    await first.dispose();
    render(null, root);
    const gone = mk(w);
    await gone.load({ openLast: true });
    await gone.remove(id);
    gone.dispose();

    const again = mk(w);
    await again.load({ openLast: true });
    expect(again.state.conv).toBeUndefined();
    expect(again.state.error).toBeUndefined();
    expect(again.state.ready).toBe(true);
    again.dispose();
  });

  it("saves the old workspace's choice and loads the new one's when the context changes", async () => {
    const w = world();
    const c = mk(w);
    await c.load({ openLast: false });
    const a = await chatWith(c, "in a", "draft a");
    await w.switchTo("local:b");
    expect(c.state.conv).toBeUndefined();
    const b = await chatWith(c, "in b", "draft b");
    expect(b).not.toBe(a);
    await w.switchTo("local:a");
    await settle(c);
    expect(c.state.conv?.id).toBe(a);
    expect(await c.draftOf(a)).toBe("draft a");
    await w.switchTo("local:b");
    expect(c.state.conv?.id).toBe(b);
    expect(await c.draftOf(b)).toBe("draft b");
    c.dispose();
  });
});
