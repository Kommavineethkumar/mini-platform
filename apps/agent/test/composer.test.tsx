// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Composer } from "../src/ui/parts";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

describe("composer drafts", () => {
  it("restores an unsent new-chat draft after visiting another chat and clears it on send", async () => {
    const drafts = new Map<string | undefined, string>();
    const c = {
      followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null,
      loadSkills: async () => {}, draftOf: async (id: string | undefined) => drafts.get(id) ?? "",
      saveDraft: (id: string | undefined, text: string) => drafts.set(id, text), send: async () => true,
    };
    const state = (id?: string) => ({ conv: id ? { id } : undefined, session: { running: false, queue: [] }, skills: [], models: [], modelsLoaded: false, attachments: [], mode: "ask", thinking: "off" });
    const show = async (id?: string) => { await act(async () => { render(<Composer key={id ?? "new"} c={c as never} s={state(id) as never} />, root); }); };
    await show();
    let input = root.querySelector("textarea")!;
    await act(() => { input.value = "unfinished"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await show("existing");
    expect(root.querySelector("textarea")!.value).toBe("");
    await show();
    input = root.querySelector("textarea")!;
    expect(input.value).toBe("unfinished");
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); await Promise.resolve(); });
    await show("existing");
    await show();
    expect(root.querySelector("textarea")!.value).toBe("");
  });
  for (const method of ["Tab", "Enter", "mouse"] as const) {
    it(`keeps slash completion after switching chats (${method})`, async () => {
      const drafts = new Map<string, string>();
      const c = {
        followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null,
        loadSkills: async () => {}, draftOf: async (id: string) => drafts.get(id) ?? "",
        saveDraft: (id: string, text: string) => drafts.set(id, text),
      };
      const state = (id: string) => ({ conv: { id }, session: { running: false, queue: [] }, skills: [], models: [], modelsLoaded: false, attachments: [], mode: "ask", thinking: "off" });
      const show = async (id: string) => { await act(async () => { render(<Composer key={id} c={c as never} s={state(id) as never} />, root); }); };
      await show("a");
      let input = root.querySelector("textarea")!;
      await act(() => { input.value = "/com"; input.dispatchEvent(new Event("input", { bubbles: true })); });
      await act(() => {
        if (method === "mouse") root.querySelector('[role="option"]')!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        else input.dispatchEvent(new KeyboardEvent("keydown", { key: method, bubbles: true }));
      });
      expect(input.value).toBe("/compact ");
      await show("b");
      await show("a");
      input = root.querySelector("textarea")!;
      expect(input.value).toBe("/compact ");
    });
  }
});

describe("hero starters go through the composer's own submission", () => {
  const starters = [{ slug: "triage-tasks", prompt: "Review open tasks and suggest priorities" }, { slug: "draft-reply", prompt: "Draft a reply to " }];
  const setup = (over: Record<string, unknown> = {}) => {
    const drafts = new Map<string | undefined, string>();
    const sent: { text: string; opts: unknown }[] = [];
    const c = {
      followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null,
      loadSkills: async () => {}, draftOf: async (id: string | undefined) => drafts.get(id) ?? "",
      saveDraft: (id: string | undefined, text: string) => drafts.set(id, text),
      send: vi.fn(async (text: string, opts: unknown) => { sent.push({ text, opts }); return true; }),
      setEnsemble: vi.fn(), setResearch: () => {},
    };
    const s = {
      conv: undefined, session: { running: false, queue: [] }, skills: [], models: [{ id: "m1", name: "M1" }], modelsLoaded: true,
      attachments: [], mode: "ask", thinking: "off", ...over,
    };
    return { c, s, drafts, sent };
  };
  const show = async ({ c, s }: { c: unknown; s: unknown }) => {
    await act(async () => { render(<Composer c={c as never} s={s as never} hero={{ tagline: "test", starters }} />, root); });
  };
  const chip = (slug: string) => [...root.querySelectorAll<HTMLButtonElement>(".hero-chip")].find((b) => b.textContent === `/${slug}`)!;
  const type = async (value: string) => {
    const input = root.querySelector("textarea")!;
    await act(() => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
  };
  const click = async (slug: string) => { await act(async () => { chip(slug).click(); await Promise.resolve(); }); };

  it("sends a starter with Ensemble, turns Ensemble off after, and leaves an unsent draft alone", async () => {
    const t = setup({ ensemble: true });
    await show(t);
    await type("my unfinished thought");
    await click("triage-tasks");
    expect(t.sent).toEqual([{ text: "team: Review open tasks and suggest priorities", opts: {} }]);
    expect(t.c.setEnsemble).toHaveBeenCalledWith(false);
    expect(root.querySelector("textarea")!.value).toBe("my unfinished thought");
    expect(t.drafts.get(undefined)).toBe("my unfinished thought");
  });

  it("queues a starter behind a running turn instead of bypassing the follow-up choice", async () => {
    const t = setup({ ensemble: true, session: { running: true, queue: [] } });
    await show(t);
    await click("triage-tasks");
    expect(t.sent).toEqual([{ text: "team: Review open tasks and suggest priorities", opts: { how: "queue" } }]);
  });

  it("does not send a starter while a failed send is held for the person to resolve", async () => {
    const t = setup({ failedSend: { text: "earlier", attachments: [] } });
    await show(t);
    await click("triage-tasks");
    expect(t.c.send).not.toHaveBeenCalled();
  });

  it("puts a starter to finish in front of an unsent draft, not over it", async () => {
    const t = setup();
    await show(t);
    await click("draft-reply");
    expect(root.querySelector("textarea")!.value).toBe("Draft a reply to ");
    // Another chip's untouched words are not a draft: the next chip replaces them.
    await click("compact");
    expect(root.querySelector("textarea")!.value).toBe("/compact ");
    await type("the vendor about pricing");
    await click("compact");
    expect(root.querySelector("textarea")!.value).toBe("/compact the vendor about pricing");
    expect(t.drafts.get(undefined)).toBe("/compact the vendor about pricing");
    await click("compact");
    expect(root.querySelector("textarea")!.value).toBe("/compact the vendor about pricing");
    expect(t.c.send).not.toHaveBeenCalled();
  });
});
