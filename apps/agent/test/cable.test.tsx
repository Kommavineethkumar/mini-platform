// @vitest-environment happy-dom
// Patch cables in the Agent: what a cable carries waits in the message box as a draft, after what is already there, and is
// never sent (even if the hand-off says send). Undo takes it back out of the box if it is still there.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { CABLE_MAX, cableText, takeBack } from "../src/core/cable";
import { parseLaunch } from "../src/core/launch";
import type { CompleteRequest } from "../src/core/types";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";
import { Composer } from "../src/ui/parts";

describe("the pure part", () => {
  it("reads the text, without hidden characters, trimmed and cut", () => {
    expect(cableText({ text: "  Design review‮ · Tue 14:00 \n" })).toBe("Design review · Tue 14:00");
    expect(cableText({ text: 3 })).toBe("");
    expect(cableText(undefined)).toBe("");
    expect(cableText({ text: "z".repeat(CABLE_MAX + 5) }).length).toBe(CABLE_MAX);
  });
  it("takes back the last place the text stands, with the blank line before it", () => {
    expect(takeBack("Mine\n\nfrom a cable", "from a cable")).toBe("Mine");
    expect(takeBack("from a cable\n\nMine", "from a cable")).toBe("Mine");
    expect(takeBack("from a cable", "from a cable")).toBe("");
    expect(takeBack("a\n\nx\n\nx", "x")).toBe("a\n\nx");
    expect(takeBack("Mine", "gone")).toBeNull();
    expect(takeBack("Mine", "")).toBeNull();
  });
  it("a cable hand-off is never sent, whatever it says", () => {
    expect(parseLaunch({ prefill: "hi", source: "cable", send: true }).send).toBe(false);
    expect(parseLaunch({ prefill: "hi", source: "cable" })).toMatchObject({ prefill: "hi", send: false, source: "cable" });
  });
});

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

function stubMini() {
  const kv = new Map<string, unknown>();
  const requests: CompleteRequest[] = [];
  const mini = {
    context: { workspace: "local:w" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
    model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
    cap: async (c: string, op: string, arg?: any) => {
      if (c === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(kv.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) kv.set(arg.key, structuredClone(arg.replacement.value)); else kv.delete(arg.key);
        return { swapped: true };
      }
      return c === "actions.invoke" && op === "list" ? { actions: [] } : {};
    },
    capStream: async function* (_c: string, _op: string, req: CompleteRequest) {
      requests.push(structuredClone(req));
      yield { type: "text", text: "Sure." };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    },
    actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, requests };
}

function View({ c }: { c: Controller }) {
  const s = useCtl(c);
  return <Composer key={s.conv?.id ?? "new"} c={c} s={s} />;
}
const settle = async (c: Controller) => { for (let i = 0; i < 5; i++) await act(async () => { await c.session.idle(); await new Promise((r) => setTimeout(r, 0)); }); };
const init = { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" };

describe("the Agent takes a patch cable", () => {
  it("puts it in the message box after what is there, sends nothing, and takes it back on undo", async () => {
    const { mini, requests } = stubMini();
    const c = new Controller(mini as never, init as never);
    await c.load({ openLast: false });
    await act(async () => { render(<View c={c} />, root); });
    const box = () => root.querySelector("textarea")!;
    await act(() => { box().value = "My question"; box().dispatchEvent(new Event("input", { bubbles: true })); });

    expect(c.cableIn({ text: "Design review · Tue 14:00", send: true })).toEqual({ ok: true });
    await settle(c);
    expect(box().value).toBe("My question\n\nDesign review · Tue 14:00");
    expect(requests).toHaveLength(0);
    expect(c.state.session.running).toBeFalsy();

    // Started inside act, answered once the composer's effect has run (act flushes effects when it ends).
    const undo = async () => { let p!: Promise<unknown>; await act(async () => { p = c.cableUndo({ text: "Design review · Tue 14:00" }); }); return p; };
    let out = await undo();
    expect(out).toEqual({ ok: true });
    expect(box().value).toBe("My question");
    out = await undo();
    expect(out).toEqual({ ok: false, reason: "That text is no longer in the Agent's message box." });
    expect(requests).toHaveLength(0);
    c.dispose();
  });

  it("refuses empty text and says when no message box is on screen to take it back from", async () => {
    const { mini } = stubMini();
    const c = new Controller(mini as never, init as never);
    await c.load({ openLast: false });
    expect(c.cableIn({ text: "  " })).toEqual({ ok: false, reason: "Nothing to put in the message box." });
    let out: unknown;
    await act(async () => { const p = c.cableUndo({ text: "x" }); await new Promise((r) => setTimeout(r, 2100)); out = await p; });
    expect(out).toEqual({ ok: false, reason: "The Agent's message box is not on screen." });
    c.dispose();
  });
});
