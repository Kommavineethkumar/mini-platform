// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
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
