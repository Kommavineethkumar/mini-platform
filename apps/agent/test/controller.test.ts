// Hand-offs into the Agent composer: Browser (B4), Terminal (SA8), the palette. Real Controller and session, stub Mini.
import { describe, expect, it } from "vitest";
import { parseLaunch } from "../src/core/launch";
import type { CompleteRequest } from "../src/core/types";
import { Controller } from "../src/ui/controller";

function stub(opts: { models?: boolean } = {}) {
  const kv = new Map<string, unknown>();
  const listeners = new Map<string, Set<(v: any) => void>>();
  const requests: CompleteRequest[] = [];
  const mini = {
    context: { workspace: "local:w" },
    settings: {},
    on(ev: string, cb: (v: any) => void) {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev)!.add(cb);
      return () => listeners.get(ev)!.delete(cb);
    },
    kv: {
      get: async (k: string) => kv.get(k),
      set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)),
      delete: async (k: string) => void kv.delete(k),
    },
    model: { models: async () => (opts.models === false ? [] : [{ id: "m1", provider: "p", default: true }]) },
    cap: async (c: string, op: string) => (c === "actions.invoke" && op === "list" ? { actions: [] } : {}),
    capStream: async function* (_c: string, _op: string, req: CompleteRequest) {
      requests.push(structuredClone(req));
      yield { type: "text", text: "Sure." };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    },
    actions: { list: async () => [] },
    ui: { setTitle() {}, island() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  const emit = (ev: string, v: unknown) => listeners.get(ev)?.forEach((cb) => cb(v));
  return { mini, requests, emit };
}

async function make(opts?: { models?: boolean }) {
  const s = stub(opts);
  const c = new Controller(s.mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never);
  await c.load({ openLast: false });
  return { c, ...s, done: async () => { await c.session.idle(); c.dispose(); } };
}

const lastUser = (r: CompleteRequest) => {
  const m = r.messages[r.messages.length - 1];
  return typeof m.content === "string" ? m.content : JSON.stringify(m.content);
};

describe("Browser hand-off (B4)", () => {
  it("prefills the prompt and shows the page as a chip, without sending; the page text goes with the first message", async () => {
    const { c, requests, done } = await make();
    c.applyLaunch(parseLaunch({ prompt: 'Summarise "Calm"', page: { url: "https://a.example/post", title: "Calm", text: "The body of the article." } }));
    expect(c.state.prefill?.text).toBe('Summarise "Calm"');
    expect(c.state.attachments).toHaveLength(1);
    expect(c.state.attachments[0]).toMatchObject({ kind: "page", label: "Calm" });
    expect(requests).toHaveLength(0);

    c.send(c.state.prefill!.text);
    await c.session.idle();
    expect(requests).toHaveLength(1);
    const sent = lastUser(requests[0]);
    expect(sent).toContain('Summarise "Calm"');
    expect(sent).toContain('<context kind="page" label="Calm">');
    expect(sent).toContain("URL: https://a.example/post");
    expect(sent).toContain("The body of the article.");
    expect(c.state.attachments).toHaveLength(0); // consumed by the send
    await done();
  });
});

describe("Terminal hand-off (SA8)", () => {
  it("shows terminal output as a chip and includes it in the run context", async () => {
    const { c, requests, done } = await make();
    c.applyLaunch(parseLaunch({ prefill: "Why did this fail?", attachments: [{ kind: "terminal", label: "zsh", text: "$ make\nerror: missing x" }], source: "terminal" }));
    expect(c.state.attachments).toEqual([{ kind: "terminal", label: "zsh", text: "$ make\nerror: missing x" }]);
    expect(c.state.prefill?.text).toBe("Why did this fail?");
    c.send("Why did this fail?");
    await c.session.idle();
    expect(lastUser(requests[0])).toContain("error: missing x");
    const conv = c.state.conv ?? (await c.store.listConversations().then((l) => c.store.getConversation(l[0].id)));
    expect(conv?.items.find((i) => i.kind === "user")).toMatchObject({ attachments: [{ kind: "terminal", label: "zsh" }] });
    await done();
  });

  it("consumePrefill clears only the hand-off it was given, and a second hand-off replaces the first", async () => {
    const { c, done } = await make();
    c.applyLaunch(parseLaunch({ prefill: "one" }));
    const n1 = c.state.prefill!.n;
    c.applyLaunch(parseLaunch({ prefill: "two" }));
    expect(c.state.prefill).toMatchObject({ text: "two" });
    c.consumePrefill(n1);
    expect(c.state.prefill?.text).toBe("two");
    c.consumePrefill(c.state.prefill!.n);
    expect(c.state.prefill).toBeUndefined();
    await done();
  });

  it("re-asking about the same page replaces its chip", async () => {
    const { c, done } = await make();
    c.applyLaunch(parseLaunch({ prompt: "a", page: { url: "https://a.example/", title: "Same", text: "v1" } }));
    c.applyLaunch(parseLaunch({ prompt: "b", page: { url: "https://a.example/", title: "Same", text: "v2" } }));
    expect(c.state.attachments).toHaveLength(1);
    expect(c.state.attachments[0].text).toContain("v2");
    await done();
  });
});

describe("send on request", () => {
  it("send: true sends right away with the context and leaves the composer empty", async () => {
    const { c, requests, done } = await make();
    c.applyLaunch(parseLaunch({ prompt: "Summarise", send: true, page: { url: "https://a.example/", title: "T", text: "page text" } }));
    await c.session.idle();
    expect(requests).toHaveLength(1);
    expect(lastUser(requests[0])).toContain("page text");
    expect(c.state.prefill).toBeUndefined();
    await done();
  });

  it("with no model it keeps the prompt in the composer instead of losing it", async () => {
    const { c, requests, done } = await make({ models: false });
    c.applyLaunch(parseLaunch({ prompt: "Summarise", send: true, page: { url: "https://a.example/", title: "T", text: "x" } }));
    expect(requests).toHaveLength(0);
    expect(c.state.prefill?.text).toBe("Summarise");
    expect(c.state.attachments).toHaveLength(1);
    await done();
  });

  it("does nothing for an empty hand-off", async () => {
    const { c, done } = await make();
    c.applyLaunch(parseLaunch({}));
    expect(c.state.prefill).toBeUndefined();
    expect(c.state.attachments).toEqual([]);
    await done();
  });
});

describe("hand-offs to an open view", () => {
  it("palette.ask sends the text; view.params prefills", async () => {
    const { c, requests, emit, done } = await make();
    const off = c.watchHandoffs();
    emit("command", { name: "palette.ask", args: { text: "what is on my calendar?" } });
    await c.session.idle();
    expect(requests).toHaveLength(1);
    expect(lastUser(requests[0])).toContain("what is on my calendar?");

    emit("command", { name: "view.params", args: { params: { prefill: "Explain", attachments: [{ kind: "terminal", label: "zsh", text: "boom" }] } } });
    expect(c.state.prefill?.text).toBe("Explain");
    expect(c.state.attachments[0]).toMatchObject({ kind: "terminal", text: "boom" });

    emit("command", { name: "browser.read.v1", args: {} });
    expect(c.state.prefill?.text).toBe("Explain");
    off();
    emit("command", { name: "palette.ask", args: { text: "ignored" } });
    await c.session.idle();
    expect(requests).toHaveLength(1);
    await done();
  });
});
