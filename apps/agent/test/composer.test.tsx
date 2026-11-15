// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { Composer } from "../src/ui/parts";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

describe("composer drafts", () => {
  it("appends a hand-off to the current draft and saves both", async () => {
    let draft = "";
    const consumed: number[] = [];
    const c = {
      followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null,
      loadSkills: async () => {}, draftOf: async () => draft,
      saveDraft: (_id: string, text: string) => { draft = text; }, consumePrefill: (n: number) => consumed.push(n),
    };
    const state = { conv: { id: "a" }, session: { running: false, queue: [] }, skills: [], models: [], modelsLoaded: false, attachments: [], mode: "ask", thinking: "off" };
    await act(async () => { render(<Composer c={c as never} s={state as never} />, root); });
    const input = root.querySelector("textarea")!;
    await act(() => { input.value = "unfinished"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { render(<Composer c={c as never} s={{ ...state, prefill: { text: "hand-off", n: 1 } } as never} />, root); });
    await act(async () => { await Promise.resolve(); });
    expect(input.value).toBe("unfinished\n\nhand-off");
    expect(draft).toBe("unfinished\n\nhand-off");
    expect(consumed).toEqual([1]);
  });

  it("preserves a stored draft when a hand-off arrives before the draft loads", async () => {
    let resolveDraft!: (value: string) => void;
    const pending = new Promise<string>((resolve) => { resolveDraft = resolve; });
    let saved = "";
    const c = {
      followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null,
      loadSkills: async () => {}, draftOf: () => pending,
      saveDraft: (_id: string, text: string) => { saved = text; }, consumePrefill: () => {},
    };
    const state = { conv: { id: "a" }, session: { running: false, queue: [] }, skills: [], models: [], modelsLoaded: false, attachments: [], mode: "ask", thinking: "off", prefill: { text: "hand-off", n: 1 } };
    await act(() => { render(<Composer c={c as never} s={state as never} />, root); });
    await act(async () => { resolveDraft("stored draft"); await pending; });
    expect(root.querySelector("textarea")!.value).toBe("stored draft\n\nhand-off");
    expect(saved).toBe("stored draft\n\nhand-off");
  });

  it("does not restore a stale draft after the user clears text while it loads", async () => {
    let resolveDraft!: (value: string) => void;
    const pending = new Promise<string>((resolve) => { resolveDraft = resolve; });
    const c = {
      followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null,
      loadSkills: async () => {}, draftOf: () => pending, saveDraft: () => {}, consumePrefill: () => {},
    };
    const state = { conv: { id: "a" }, session: { running: false, queue: [] }, skills: [], models: [], modelsLoaded: false, attachments: [], mode: "ask", thinking: "off", prefill: { text: "hand-off", n: 1 } };
    await act(() => { render(<Composer c={c as never} s={state as never} />, root); });
    const input = root.querySelector("textarea")!;
    await act(() => {
      input.value = "typed"; input.dispatchEvent(new Event("input", { bubbles: true }));
      input.value = ""; input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { resolveDraft("stale draft"); await pending; });
    expect(input.value).toBe("hand-off");
  });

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
