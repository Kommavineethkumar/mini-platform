// @vitest-environment happy-dom
// A hand-off's draft in a new chat survives a starter sent from the hero: real Controller and session, stub Mini,
// and the composer keyed by the chat the way Chat renders it (so the new chat's composer is replaced when its chat exists).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { parseLaunch } from "../src/core/launch";
import type { CompleteRequest } from "../src/core/types";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";
import { Composer } from "../src/ui/parts";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

function stubMini() {
  const kv = new Map<string, unknown>();
  const requests: CompleteRequest[] = [];
  const mini = {
    context: { workspace: "local:w" },
    settings: {},
    on: () => () => {},
    kv: {
      get: async (k: string) => kv.get(k),
      set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)),
      delete: async (k: string) => void kv.delete(k),
    },
    model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
    // Chats and unsent messages are kept with compare-and-swap, like the real storage.kv.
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
    actions: { list: async () => [] },
    ui: { setTitle() {}, island() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, requests };
}

const lastUser = (r: CompleteRequest) => {
  const m = r.messages[r.messages.length - 1];
  return typeof m.content === "string" ? m.content : JSON.stringify(m.content);
};

const starters = [{ slug: "triage-tasks", prompt: "Review open tasks and suggest priorities" }];

function View({ c }: { c: Controller }) {
  const s = useCtl(c);
  const convId = s.conv?.id;
  return <Composer key={convId ?? "new"} c={c} s={s} hero={convId ? undefined : { tagline: "test", starters }} />;
}

/** Let the run, storage and the composer's draft lookup settle, drawing as they go. */
const settle = async (c: Controller) => {
  for (let i = 0; i < 5; i++) await act(async () => { await c.session.idle(); await new Promise((r) => setTimeout(r, 0)); });
};

describe("a hand-off draft in a new chat and a starter", () => {
  it("keeps the hand-off text and chips visible when the starter creates the chat, and sends them later", async () => {
    const { mini, requests } = stubMini();
    const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never);
    await c.load({ openLast: false });
    await act(async () => { render(<View c={c} />, root); });
    await act(async () => { c.applyLaunch(parseLaunch({ prefill: "Why did this fail?", attachments: [{ kind: "terminal", label: "zsh", text: "$ make\nerror: missing x" }], source: "terminal" })); });
    await settle(c);
    const box = () => root.querySelector("textarea")!;
    expect(box().value).toBe("Why did this fail?");
    expect(c.state.attachments).toHaveLength(1);

    const chip = [...root.querySelectorAll<HTMLButtonElement>(".hero-chip")].find((b) => b.textContent === "/triage-tasks")!;
    await act(async () => { chip.click(); });
    await settle(c);

    // The starter made the chat and went out alone.
    const convId = c.state.conv?.id;
    expect(convId).toBeTruthy();
    expect(requests).toHaveLength(1);
    expect(lastUser(requests[0])).toContain("Review open tasks and suggest priorities");
    expect(lastUser(requests[0])).not.toContain("error: missing x");
    // The hand-off is still there, in the new chat's composer, and kept as that chat's draft (not the next new chat's).
    expect(box().value).toBe("Why did this fail?");
    expect(c.state.attachments).toEqual([{ kind: "terminal", label: "zsh", text: "$ make\nerror: missing x" }]);
    expect(root.textContent).toContain("zsh");
    expect(await c.draftOf(convId)).toBe("Why did this fail?");
    expect(await c.draftOf(undefined)).toBe("");

    // Sending it later takes the text and the chips together, and clears both.
    await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await settle(c);
    expect(requests).toHaveLength(2);
    expect(lastUser(requests[1])).toContain("Why did this fail?");
    expect(lastUser(requests[1])).toContain("error: missing x");
    expect(c.state.conv?.id).toBe(convId);
    expect(box().value).toBe("");
    expect(c.state.attachments).toHaveLength(0);
    expect(await c.draftOf(convId)).toBe("");
    c.dispose();
  });

  it("does not show a typed first message again once its chat exists", async () => {
    const { mini, requests } = stubMini();
    const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never);
    await c.load({ openLast: false });
    await act(async () => { render(<View c={c} />, root); });
    const box = () => root.querySelector("textarea")!;
    await act(() => { box().value = "hello there"; box().dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await settle(c);
    expect(requests).toHaveLength(1);
    expect(c.state.conv?.id).toBeTruthy();
    expect(box().value).toBe("");
    expect(await c.draftOf(c.state.conv!.id)).toBe("");
    c.dispose();
  });
});


it("can remove just one of two same-URL excerpts before sending the draft", async () => {
  const { mini, requests } = stubMini();
  const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never);
  try {
    await c.load({ openLast: false });
    await act(async () => { render(<View c={c} />, root); });
    const handoff = (excerpt: string) => c.applyLaunch(parseLaunch({ prompt: "Compare evidence", page: { url: "https://fixture.invalid/notes", title: "Release notes", text: excerpt } }));
    await act(async () => {
      handoff("ALPHA-PASSAGE");
      handoff("BRAVO-PASSAGE");
      handoff("ALPHA-PASSAGE");
    });
    await settle(c);
    expect(requests).toHaveLength(0);
    expect(c.state.attachments.map((a) => a.excerpt)).toEqual(["ALPHA-PASSAGE", "BRAVO-PASSAGE"]);
    const names = [...root.querySelectorAll<HTMLButtonElement>("button[aria-label]")];
    const remove = names.find((b) => /^Remove Release notes.*ALPHA-PASSAGE/.test(b.getAttribute("aria-label") ?? ""));
    expect(remove).toBeDefined();
    expect(root.textContent).toContain("BRAVO-PASSAGE");
    await act(async () => { remove?.click(); });
    expect(c.state.attachments.map((a) => a.excerpt)).toEqual(["BRAVO-PASSAGE"]);
    await act(async () => { root.querySelector("textarea")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await settle(c);
    expect(requests).toHaveLength(1);
    expect(lastUser(requests[0])).toContain("URL: https://fixture.invalid/notes");
    expect(lastUser(requests[0])).toContain("BRAVO-PASSAGE");
    expect(lastUser(requests[0])).not.toContain("ALPHA-PASSAGE");
  } finally { c.dispose(); }
});
