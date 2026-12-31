// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, assert, describe, expect, it, vi } from "vitest";
import { Composer } from "../src/ui/parts";
import { ProjectDraftChoice } from "../src/ui/ProjectDraftChoice";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));
const textarea = (): HTMLTextAreaElement => {
  const el = root.querySelector("textarea");
  if (!el) throw new Error("missing textarea");
  return el;
};

describe("composer focus", () => {
  const props = () => {
    const c = { followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null, loadSkills: async () => {}, draftOf: async () => "", saveDraft: () => {}, consumePrefill: () => {} };
    const s = { conv: { id: "a" }, session: { running: false, queue: [] }, skills: [], models: [{ id: "m" }], modelsLoaded: true, attachments: [], mode: "ask", thinking: "off" };
    return { c: c as never, s: s as never };
  };

  it("takes focus when its window gets focus with nothing focused, so a first run can type at once", async () => {
    await act(async () => { render(<Composer {...props()} />, root); });
    (document.activeElement as HTMLElement | null)?.blur?.();
    expect(document.activeElement).toBe(document.body);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(document.activeElement).toBe(root.querySelector("textarea"));
  });

  it.each(["Stop", "Continue"])("puts the keyboard in the message box once a pressed %s is gone", async (name) => {
    const { c, s } = props();
    const controls = { ...c as object, stop: vi.fn(), answerBudget: vi.fn(), budgetStep: () => 100 };
    const show = (over: object) => act(async () => { render(<Composer c={controls as never} s={{ ...s as object, ...over } as never} />, root); });
    await show({ runs: {}, session: { running: true, runId: "r", queue: [] }, ...(name === "Continue" ? { budgetAsks: [{ runId: "r", used: 120, limit: 100 }] } : {}) });
    const pressed = [...root.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
    assert(pressed, `Missing ${name}`);
    await act(async () => { pressed.focus(); pressed.click(); });
    await show({ runs: {}, session: { running: name === "Continue", runId: "r", queue: [] } });
    await act(async () => { await Promise.resolve(); });
    expect(pressed.isConnected).toBe(false);
    expect(document.activeElement).toBe(textarea());
  });

  it("says a note and what is attached from lines that were there before", async () => {
    const { c, s } = props();
    await act(async () => { render(<Composer c={c} s={s} />, root); });
    const [note, attached] = root.querySelectorAll('.composer-inner > .visually-hidden[role="status"]');
    expect([note?.textContent, attached?.textContent]).toEqual(["", ""]);
    await act(async () => { render(<Composer c={c} s={{ ...s as object, info: "Goal paused.", attachments: [{ kind: "file", label: "a.csv", text: "a,b" }] } as never} />, root); });
    expect(note?.textContent).toBe("Goal paused.");
    expect(attached?.textContent).toMatch(/^1 attached/);
  });

  it.each(["Mode", "Add to this message"])("returns Escape focus to the exact %s opener only when its menu owns focus", async label => {
    const { c, s } = props();
    const draft = "A private agenda draft";
    const controls = { ...c as object, draftOf: async () => draft, saveDraft: vi.fn(), setMode: vi.fn(), attach: vi.fn(), send: vi.fn() };
    await act(async () => render(<Composer c={controls as never} s={s} />, root));
    await vi.waitFor(() => expect(textarea().value).toBe(draft));
    const opener = [...root.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="menu"]')].find(button =>
      label === "Mode" ? button.getAttribute("aria-label")?.startsWith("Mode:") : button.textContent?.trim() === "Add");
    assert(opener, "Missing composer menu opener");
    const menu = () => root.querySelector(`[role="menu"][aria-label="${label}"]`);
    const open = async () => {
      await act(() => { opener.focus(); opener.click(); });
      expect(menu()?.contains(document.activeElement)).toBe(true);
    };
    const pressEscape = () => act(() => {
      document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    controls.saveDraft.mockClear();

    await open();
    await pressEscape();
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(opener);

    await open();
    textarea().focus();
    await pressEscape();
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(textarea());

    await open();
    textarea().focus();
    const backdrop = menu()?.previousElementSibling;
    assert(backdrop instanceof HTMLElement, "Missing composer menu backdrop");
    await act(() => backdrop.click());
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(textarea());

    expect(textarea().value).toBe(draft);
    expect(controls.saveDraft).not.toHaveBeenCalled();
    expect(controls.setMode).not.toHaveBeenCalled();
    expect(controls.attach).not.toHaveBeenCalled();
    expect(controls.send).not.toHaveBeenCalled();
  });

  it("leaves focus alone when something else in the view already has it", async () => {
    const other = document.createElement("button");
    document.body.append(other);
    await act(async () => { render(<Composer {...props()} />, root); });
    other.focus();
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(document.activeElement).toBe(other);
    other.remove();
  });
});

it.each(["no longer current", "refused"] as const)("recovers the project review in place after confirmation is %s", async failure => {
  const original = { account: "Author", organisation: "Team", project: "Original project", author: "author" };
  const updated = { ...original, project: "Updated project" };
  const review = vi.fn().mockResolvedValueOnce(original).mockResolvedValueOnce(updated);
  const prepare = vi.fn().mockResolvedValue(true);
  if (failure === "refused") prepare.mockRejectedValueOnce(new Error("Fixture temporarily unavailable"));
  else prepare.mockResolvedValueOnce(false);
  const button = (name: string) => [...root.querySelectorAll("button")].find(el => el.textContent?.trim() === name);
  const click = (name: string) => act(async () => {
    const el = button(name);
    if (!el) throw new Error(`Missing ${name}`);
    el.click();
  });
  await act(() => render(<ProjectDraftChoice c={{ reviewCurrentProjectDraft: review, prepareCurrentProjectDraft: prepare }} />, root));
  await click("Use current project…");
  expect(root.textContent).toContain("Team / Original project");
  const firstConfirm = button("Use this project");
  await click("Use this project");
  expect(root.querySelector('[role="alert"]')?.textContent).toContain("Your message was not sent.");
  expect(prepare).toHaveBeenCalledExactlyOnceWith(original);
  expect(button("Use this project")).toBeUndefined();
  await click("Check project again");
  expect(review).toHaveBeenCalledTimes(2);
  expect(root.textContent).toContain("Team / Updated project");
  expect(root.textContent).not.toContain("Original project");
  await act(() => firstConfirm?.click());
  expect(prepare).toHaveBeenCalledTimes(1);
  await click("Use this project");
  expect(prepare.mock.calls).toEqual([[original], [updated]]);
});

it.each(["stay on review", "move to Cancel"] as const)("keeps project Retry keyboard focus in the dialog (%s)", async (visit) => {
  const destination = { account: "Fixture account", organisation: "Team", project: "Recovered project", author: "Sam" };
  let complete!: (value: typeof destination) => void;
  const pending = new Promise<typeof destination>(resolve => { complete = resolve; });
  const read = vi.fn().mockRejectedValueOnce(new Error("Fixture project read unavailable")).mockReturnValueOnce(pending);
  const prepare = vi.fn();
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label)!;
  try {
    await act(() => render(<ProjectDraftChoice c={{ reviewCurrentProjectDraft: read, prepareCurrentProjectDraft: prepare }} />, root));
    await act(() => button("Use current project…").click());
    await vi.waitFor(() => expect(button("Check project again")).toBeDefined());
    const retry = button("Check project again");
    await act(() => { retry.focus(); retry.click(); retry.click(); });
    expect(document.activeElement?.closest('[role="dialog"]')).not.toBeNull();
    const review = root.querySelector('[aria-label="Project draft review"]');
    expect(review?.textContent).toContain("Checking the current project…");
    expect(document.activeElement).toBe(review);
    expect(read).toHaveBeenCalledTimes(2);
    const cancel = button("Cancel");
    if (visit === "move to Cancel") cancel.focus();
    await act(async () => { complete(destination); await pending; });
    await vi.waitFor(() => expect(review?.textContent).toContain("Recovered project"));
    expect(document.activeElement).toBe(visit === "move to Cancel" ? cancel : review);
    expect(button("Use this project")).toBeDefined();
    expect(prepare).not.toHaveBeenCalled();
  } finally { complete(destination); }
});

it.each(["not current", "error", "move later", "not focused"] as const)("preserves focus for the current project confirmation (%s)", async scenario => {
  const destination = { account: "Fixture account", organisation: "Team", project: "Roadmap", author: "Sam" };
  let complete!: (ok: boolean) => void;
  let refuse!: (error: Error) => void;
  const pending = new Promise<boolean>((resolve, reject) => { complete = resolve; refuse = reject; });
  const read = vi.fn().mockResolvedValue(destination);
  const prepare = vi.fn().mockReturnValue(pending);
  const button = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === label || b.getAttribute("aria-label") === label);
  try {
    await act(() => render(<ProjectDraftChoice c={{ reviewCurrentProjectDraft: read, prepareCurrentProjectDraft: prepare }} />, root));
    const opener = button("Use current project…")!;
    await act(() => { opener.focus(); opener.click(); });
    await vi.waitFor(() => expect(button("Use this project")).toBeDefined());
    const confirm = button("Use this project")!;
    const close = button("Close")!;
    const review = root.querySelector('[aria-label="Project draft review"]');
    expect(review?.textContent).toContain("Team / Roadmap");
    await act(() => {
      if (scenario === "not focused") close.focus();
      else confirm.focus();
      confirm.click();
      confirm.click();
    });
    expect(confirm.disabled).toBe(true);
    if (scenario === "move later") close.focus();
    await act(async () => {
      if (scenario === "error") refuse(new Error("Fixture temporarily unavailable"));
      else complete(false);
      await pending.catch(() => undefined);
    });
    expect(review?.querySelector('[role="alert"]')?.textContent).toContain("Your message was not sent.");
    expect(button("Use this project")).toBeUndefined();
    expect(button("Check project again")).toBeDefined();
    expect(document.activeElement).toBe(scenario === "move later" || scenario === "not focused" ? close : review);
    expect(read).toHaveBeenCalledTimes(1);
    expect(prepare).toHaveBeenCalledExactlyOnceWith(destination);
  } finally { complete(false); }
});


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
    const input = textarea();
    await act(() => { input.value = "unfinished"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { render(<Composer c={c as never} s={{ ...state, prefill: { text: "hand-off", n: 1 } } as never} />, root); });
    await act(async () => { await Promise.resolve(); });
    expect(input.value).toBe("unfinished\n\nhand-off");
    expect(draft).toBe("unfinished\n\nhand-off");
    expect(consumed).toEqual([1]);
  });

  it.each(["waiting for saved draft", "typing before repaint"] as const)("checks the current composer before restoring a saved message (%s)", async scenario => {
    let resolveDraft = (_: string) => {};
    const pending = new Promise<string>((resolve) => { resolveDraft = resolve; });
    const c = {
      followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null,
      loadSkills: async () => {}, draftOf: () => pending,
      saveDraft: vi.fn(), restoreFailedSend: vi.fn(async (_: string) => {}), send: vi.fn(),
    };
    const state = { conv: { id: "a" }, session: { running: false, queue: [] }, skills: [], models: [{ id: "fake" }], modelsLoaded: true,
      attachments: [], mode: "ask", thinking: "off", failedSend: { id: "saved", text: "Saved message text", attachments: [] } };
    try {
      await act(() => { render(<Composer c={c as never} s={state as never} />, root); });
      const restore = [...root.querySelectorAll("button")].find(el => el.textContent?.trim() === "Put it back")!;
      const input = textarea();
      expect(input.readOnly).toBe(true);
      if (scenario === "waiting for saved draft") {
        await act(() => restore.click());
        expect(c.restoreFailedSend).not.toHaveBeenCalled();
        expect(c.saveDraft).not.toHaveBeenCalled();
      }
      await act(async () => { resolveDraft(""); await pending; });
      expect(input.readOnly).toBe(false);
      await act(() => {
        input.value = "My newer draft"; input.dispatchEvent(new Event("input", { bubbles: true }));
        restore.click();
      });
      expect(c.restoreFailedSend).toHaveBeenCalledExactlyOnceWith("My newer draft");
      expect(input.value).toBe("My newer draft");
      await act(() => {
        input.value = ""; input.dispatchEvent(new Event("input", { bubbles: true }));
        restore.click();
      });
      expect(c.restoreFailedSend.mock.calls).toEqual([["My newer draft"], [""]]);
      expect(c.send).not.toHaveBeenCalled();
    } finally { resolveDraft(""); }
  });

  it.each(["same chat, newer copy", "different chat, same copy id"] as const)(
    "does not clear a failed message via the older row (%s)",
    async replacement => {
      const first = { id: "failed-a", text: "Identical text", attachments: [] };
      const second = replacement === "same chat, newer copy" ? { ...first, id: "failed-b" } : { ...first };
      const state = { conv: { id: "a" }, session: { running: false, queue: [] }, skills: [], models: [{ id: "fake" }], modelsLoaded: true,
        attachments: [], mode: "ask", thinking: "off", failedSend: first };
      const c = {
        state, followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null,
        loadSkills: async () => {}, draftOf: async () => "", saveDraft: vi.fn(), consumePrefill: vi.fn(),
        discardFailedSend: vi.fn(async () => {}), restoreFailedSend: vi.fn(), send: vi.fn(),
      };
      const show = (s: typeof state) => act(() => render(<Composer c={c as never} s={s as never} />, root));
      const clear = () => [...root.querySelectorAll("button")].find(el => el.textContent?.trim() === "Delete")!;
      await show(state);
      const oldClear = clear();
      await act(() => {
        c.state = { ...state, conv: { id: replacement === "same chat, newer copy" ? "a" : "b" }, failedSend: second };
        oldClear.click();
      });
      expect(c.discardFailedSend).not.toHaveBeenCalled();
      expect(c.state.failedSend).toBe(second);
      await show(c.state);
      await act(() => clear().click());
      expect(c.discardFailedSend).toHaveBeenCalledTimes(1);
      expect(c.restoreFailedSend).not.toHaveBeenCalled();
      expect(c.send).not.toHaveBeenCalled();
    },
  );

  it("does not restore a saved message while an empty composer is starting an IME edit", async () => {
    const c = {
      followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null,
      loadSkills: async () => {}, draftOf: async () => "", saveDraft: vi.fn(),
      restoreFailedSend: vi.fn(async (_: string) => {}), send: vi.fn(),
    };
    const state = { conv: { id: "a" }, session: { running: false, queue: [] }, skills: [], models: [{ id: "fake" }], modelsLoaded: true,
      attachments: [], mode: "ask", thinking: "off", failedSend: { id: "saved", text: "Saved message text", attachments: [] } };
    await act(async () => render(<Composer c={c as never} s={state as never} />, root));
    const input = textarea();
    const restore = () => [...root.querySelectorAll("button")].find(el => el.textContent?.trim() === "Put it back")!;
    await vi.waitFor(() => expect(input.readOnly).toBe(false));
    expect(input.value).toBe("");
    await act(() => {
      const stale = restore();
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      stale.click();
    });
    expect(c.restoreFailedSend).not.toHaveBeenCalled();
    expect(restore().disabled).toBe(true);
    await act(() => {
      input.value = "確";
      input.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
      restore().click();
    });
    expect(c.restoreFailedSend).not.toHaveBeenCalled();
    await act(() => {
      input.value = "確認";
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "確認" }));
      input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    });
    expect(input.value).toBe("確認");
    expect(restore().disabled).toBe(false);
    await act(() => {
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      restore().click();
    });
    expect(c.restoreFailedSend).toHaveBeenCalledExactlyOnceWith("");
    expect(c.send).not.toHaveBeenCalled();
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
    expect(textarea().value).toBe("stored draft\n\nhand-off");
    expect(saved).toBe("stored draft\n\nhand-off");
  });

  it.each(["retry", "outside"] as const)("keeps keyboard focus intentional when a failed saved-draft handoff recovers (%s)", async (focus) => {
    let release = (_: string) => {};
    const pending = new Promise<string>(resolve => { release = resolve; });
    const read = vi.fn(() => pending).mockRejectedValueOnce(new Error("synthetic draft unavailable"));
    const saveDraft = vi.fn();
    const c = {
      followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null,
      loadSkills: async () => {}, draftOf: read, saveDraft, send: vi.fn(), consumePrefill: vi.fn(),
    };
    const state = { conv: { id: "a" }, session: { running: false, queue: [] }, skills: [], models: [{ id: "fake" }], modelsLoaded: true, attachments: [], mode: "ask", thinking: "off", prefill: { text: "hand-off", n: 1 } };
    const outside = document.body.appendChild(document.createElement("button"));
    try {
      await act(async () => { render(<Composer c={c as never} s={state as never} />, root); });
      const retry = await vi.waitFor(() => {
        const control = [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Retry saved draft");
        expect(control).toBeTruthy();
        return control!;
      });
      expect(retry).toBeTruthy();
      retry.focus();
      await act(() => { retry.click(); retry.click(); });
      expect(read).toHaveBeenCalledTimes(2);
      if (focus === "outside") outside.focus();
      else {
        expect(retry.isConnected).toBe(true);
        expect(retry.getAttribute("aria-busy")).toBe("true");
        expect(document.activeElement).toBe(retry);
      }
      await act(async () => { release("stored draft"); await pending; });
      const input = textarea();
      expect(input.value).toBe("stored draft\n\nhand-off");
      expect(document.activeElement).toBe(focus === "retry" ? input : outside);
      expect(saveDraft).toHaveBeenCalledExactlyOnceWith("a", input.value);
      expect(c.send).not.toHaveBeenCalled();
    } finally { release(""); outside.remove(); }
  });

  it("protects the saved draft from input until the composer is editable", async () => {
    let resolveDraft!: (value: string) => void;
    const pending = new Promise<string>((resolve) => { resolveDraft = resolve; });
    const saveDraft = vi.fn();
    const c = {
      followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null,
      loadSkills: async () => {}, draftOf: () => pending, saveDraft, consumePrefill: () => {},
    };
    const state = { conv: { id: "a" }, session: { running: false, queue: [] }, skills: [], models: [{ id: "fake" }], modelsLoaded: true, attachments: [], mode: "ask", thinking: "off", prefill: { text: "hand-off", n: 1 } };
    await act(() => { render(<Composer c={c as never} s={state as never} />, root); });
    const input = textarea();
    expect(input.readOnly).toBe(true);
    // A real user cannot type into this field yet. Force a DOM input event to verify it cannot erase the saved words.
    await act(() => {
      input.value = "typed early"; input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(input.value).toBe("");
    expect(saveDraft).not.toHaveBeenCalled();

    await act(async () => { resolveDraft("kept draft"); await pending; });
    expect(input.readOnly).toBe(false);
    expect(input.value).toBe("kept draft\n\nhand-off");
    expect(saveDraft).toHaveBeenCalledExactlyOnceWith("a", input.value);

    await act(() => { input.value = ""; input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(input.value).toBe("");
    expect(saveDraft).toHaveBeenLastCalledWith("a", "");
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
    let input = textarea();
    await act(() => { input.value = "unfinished"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await show("existing");
    expect(textarea().value).toBe("");
    await show();
    input = textarea();
    expect(input.value).toBe("unfinished");
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); await Promise.resolve(); });
    await show("existing");
    await show();
    expect(textarea().value).toBe("");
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
      let input = textarea();
      await act(() => { input.value = "/com"; input.dispatchEvent(new Event("input", { bubbles: true })); });
      await act(() => {
        if (method === "mouse") root.querySelector('[role="option"]')!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        else input.dispatchEvent(new KeyboardEvent("keydown", { key: method, bubbles: true }));
      });
      expect(input.value).toBe("/compact ");
      await show("b");
      await show("a");
      input = textarea();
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
  const chip = (slug: string) => {
    const starter = [...root.querySelectorAll<HTMLButtonElement>(".hero-chip")].find((b) => b.dataset.slug === slug);
    assert(starter, `Missing starter chip for ${slug}`);
    return starter;
  };
  const type = async (value: string) => {
    const input = textarea();
    await act(() => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
  };
  const click = async (slug: string) => { await act(async () => { chip(slug).click(); await Promise.resolve(); }); };

  it("keeps focus, selection and the first prompt when startup reveals the welcome screen", async () => {
    const t = setup();
    await act(async () => { render(<Composer c={t.c as never} s={t.s as never} />, root); });
    const input = root.querySelector("textarea");
    assert(input, "Missing startup textarea");
    input.focus();
    await type("hello from startup");
    input.setSelectionRange(6, 10);
    await show(t);
    expect(root.querySelector("textarea") === input).toBe(true);
    expect(document.activeElement === input).toBe(true);
    expect([input.selectionStart, input.selectionEnd]).toEqual([6, 10]);
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(t.sent.map(({ text }) => text)).toEqual(["hello from startup"]);
  });

  it("asks a new person \"What should Mini do?\" on the hero, the ordinary prompt off it, and the model notice before either", async () => {
    const t = setup();
    await show(t);
    expect(root.querySelector("textarea")?.getAttribute("placeholder")).toBe("What should Mini do?");
    await act(async () => { render(<Composer c={t.c as never} s={t.s as never} />, root); });
    expect(root.querySelector("textarea")?.getAttribute("placeholder")).toBe("Ask the agent to do something");
    const bare = setup({ models: [] });
    await show(bare);
    expect(root.querySelector("textarea")?.getAttribute("placeholder")).toBe("Write your message. It waits for a model.");
  });

  it("keeps drafts editable and retries only the failed model check once", async () => {
    const fixture = setup({ models:[], modelsError:"Internal fixture diagnostic" });
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish=resolve; });
    const retry = vi.fn(() => pending);
    Object.assign(fixture.c,{ loadModels:retry });
    try {
      await show(fixture);
      const box = root.querySelector("textarea");
      assert(box, "Missing draft textarea");
      expect(box.disabled).toBe(false);
      expect(root.textContent).not.toContain("Internal fixture diagnostic");
      await type("This draft stays here");
      const check = [...root.querySelectorAll("button")].find(b=>b.textContent?.trim()==="Retry model check");
      assert(check, "Missing model retry button");
      check.focus();
      await act(() => { check.click(); check.click(); });
      expect(retry).toHaveBeenCalledTimes(1);
      expect(fixture.sent).toEqual([]);
      expect(box.value).toBe("This draft stays here");
      expect(root.querySelector<HTMLButtonElement>('button[aria-label="Send"]')?.disabled).toBe(true);
      await act(async () => { finish(); await pending; });
      Object.assign(fixture.s,{ models:[{id:"m1",name:"M1"}], modelsError:undefined });
      await show(fixture);
      expect(box.value).toBe("This draft stays here");
      expect(document.activeElement).toBe(box);
      expect(root.querySelector<HTMLButtonElement>('button[aria-label="Send"]')?.disabled).toBe(false);
      expect(fixture.sent).toEqual([]);
    } finally { finish(); }
  });

  it("shows an unavailable selected provider without showing the replacement as chosen", async () => {
    const fixture = setup({ model:"fixture-a::picked", models:[{ id:"alternate",provider:"fixture-b" }] });
    await show(fixture);
    const picker = root.querySelector(".pick-model .pick-label");
    expect(picker?.textContent).toBe("fixture-a::picked · unavailable");
    expect(picker?.textContent).not.toContain("alternate");
  });

  it("opts Agent’s prompt field out of native autocorrection", async () => {
    await show(setup());
    const field = root.querySelector("#ag-input");
    expect(field?.getAttribute("autocorrect")).toBe("off");
  });

  it("sends a starter with Ensemble, turns Ensemble off after, and leaves an unsent draft alone", async () => {
    const t = setup({ ensemble: true });
    await show(t);
    await type("my unfinished thought");
    await click("triage-tasks");
    expect(t.sent).toEqual([{ text: "team: Review open tasks and suggest priorities", opts: { attachments: [] } }]);
    expect(t.c.setEnsemble).toHaveBeenCalledWith(false);
    expect(textarea().value).toBe("my unfinished thought");
    expect(t.drafts.get(undefined)).toBe("my unfinished thought");
  });

  it("marks a typed message as the composer's own draft, and a starter as not", async () => {
    const t = setup();
    await show(t);
    await type("Review open tasks and suggest priorities");
    await act(async () => { textarea().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); await Promise.resolve(); });
    await click("triage-tasks");
    expect(t.sent).toEqual([
      { text: "Review open tasks and suggest priorities", opts: { fromDraft: true } },
      { text: "Review open tasks and suggest priorities", opts: { attachments: [] } },
    ]);
  });

  it("keeps the same words retyped while the send was still going: only the text that was sent is cleared", async () => {
    const t = setup();
    let finish!: (v: boolean) => void;
    t.c.send.mockImplementationOnce(async (text: string, opts: unknown) => { t.sent.push({ text, opts }); return new Promise<boolean>((r) => { finish = r; }); });
    await show(t);
    await type("Tidy my notes");
    await act(async () => { textarea().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); await Promise.resolve(); });
    await type("");
    await type("Tidy my notes");
    await act(async () => { finish(true); await Promise.resolve(); await Promise.resolve(); });
    expect(textarea().value).toBe("Tidy my notes");
    expect(t.drafts.get(undefined)).toBe("Tidy my notes");
  });

  it("clears the typed text once its send goes through when nothing was typed meanwhile", async () => {
    const t = setup();
    await show(t);
    await type("Tidy my notes");
    await act(async () => { textarea().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); await Promise.resolve(); await Promise.resolve(); });
    expect(textarea().value).toBe("");
    expect(t.drafts.get(undefined)).toBe("");
  });

  it.each(["same words", "reopened chat", "unchanged", "failed command"] as const)("clears only the draft used for a delayed slash command (%s)", async (scenario) => {
    const t = setup();
    const versions = new Map<string | undefined, number>();
    let revision = 0;
    let finish!: (ok: boolean) => void;
    const c = {
      ...t.c,
      setInteractionMode: vi.fn(),
      draftRevision: (id?: string) => versions.get(id),
      saveDraft: (id: string | undefined, text: string) => {
        versions.set(id, ++revision);
        t.drafts.set(id, text);
      },
      goalCommand: vi.fn(() => new Promise<boolean>((resolve) => { finish = resolve; })),
    };
    const open = (id: string) => act(async () => {
      render(<Composer key={id} c={c as never} s={{ ...t.s, conv: { id } } as never} />, root);
    });
    await open("a");
    await type("/goal show");
    await act(() => { textarea().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(c.goalCommand).toHaveBeenCalledExactlyOnceWith("show");
    if (scenario === "same words") {
      await type("");
      await type("/goal show");
    }
    if (scenario === "reopened chat") {
      await open("b");
      await type("Another chat's words");
      await open("a");
      await type("Keep this newer draft");
    }
    await act(async () => { finish(scenario !== "failed command"); await Promise.resolve(); await Promise.resolve(); });
    const expected = scenario === "unchanged" ? "" : scenario === "reopened chat" ? "Keep this newer draft" : "/goal show";
    expect(textarea().value).toBe(expected);
    expect(t.drafts.get("a")).toBe(expected);
    if (scenario === "reopened chat") expect(t.drafts.get("b")).toBe("Another chat's words");
    await open("b");
    await open("a");
    await act(async () => { await Promise.resolve(); });
    expect(textarea().value).toBe(expected);
    expect(t.c.send).not.toHaveBeenCalled();
  });

  it.each([true, false])("/skill hands its sentence to the skill draft, not to a run, and empties the box only when the card opened (%s)", async (started) => {
    const t = setup();
    const draftSkillFromSentence = vi.fn(async () => started);
    const c = { ...t.c, setInteractionMode: vi.fn(), draftRevision: () => 0, saveDraft: (id: string | undefined, text: string) => { t.drafts.set(id, text); }, draftSkillFromSentence };
    await act(async () => { render(<Composer c={c as never} s={{ ...t.s, conv: { id: "a" } } as never} />, root); });
    await type("/skill  summarize my open tabs every morning ");
    const box = root.querySelector("textarea");
    assert(box, "Missing textarea after typing the /skill sentence");
    await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); await Promise.resolve(); await Promise.resolve(); });
    expect(draftSkillFromSentence).toHaveBeenCalledExactlyOnceWith("summarize my open tabs every morning");
    expect(box.value).toBe(started ? "" : "/skill  summarize my open tabs every morning ");
    expect(t.c.send).not.toHaveBeenCalled();
  });

  it("queues a starter behind a running turn instead of bypassing the follow-up choice", async () => {
    const t = setup({ ensemble: true, session: { running: true, queue: [] } });
    await show(t);
    await click("triage-tasks");
    expect(t.sent).toEqual([{ text: "team: Review open tasks and suggest priorities", opts: { how: "queue", attachments: [] } }]);
  });

  it("takes a second press on the starter a new chat began with as the same press", async () => {
    const t = setup();
    await show(t);
    await click("triage-tasks");
    // Its run has started, and the card is still up: the chat is not saved yet.
    Object.assign(t.s, { session: { running: true, queue: [] } });
    await show(t);
    await click("triage-tasks");
    expect(t.sent).toHaveLength(1);
    // That run ended without a chat (it could not be saved): the starter can be tried again.
    Object.assign(t.s, { session: { running: false, queue: [] } });
    await show(t);
    await click("triage-tasks");
    expect(t.sent).toHaveLength(2);
  });

  it("does not send a starter while a failed send is held for the person to resolve", async () => {
    const t = setup({ failedSend: { text: "earlier", attachments: [] } });
    await show(t);
    await click("triage-tasks");
    expect(t.c.send).not.toHaveBeenCalled();
  });

  it("keeps the plain starters on screen when Mini ships many skills, and puts the person's own skills first", async () => {
    const shipped = ["recap-my-browsing", "weekly-reading-digest", "improve-writing", "summarize-page", "explain-error", "draft-reply"]
      .map((name) => ({ id: `app:dev.mini.agent:${name}`, name, description: name, source: "app:dev.mini.agent", shadowed: false }));
    const mine = { id: "profile:recap", name: "recap", description: "Recap a thread", source: "profile", shadowed: false };
    const five = ["a", "b", "c", "d", "e"].map((slug) => ({ slug, prompt: `Do ${slug}` }));
    const t = setup({ skills: [...shipped, mine] });
    await act(async () => { render(<Composer c={t.c as never} s={t.s as never} hero={{ tagline: "test", starters: five }} />, root); });
    expect([...root.querySelectorAll<HTMLButtonElement>(".hero-chip")].map((b) => b.dataset.slug)).toEqual(["recap", "a", "b", "c", "d"]);
  });

  it("leaves another app's skills behind \"/\", and gives the person's own at most three places", async () => {
    const skill = (name: string, source: string) => ({ id: `${source}:${name}`, name, description: name, source, shadowed: false });
    const builder = ["design-theme", "design-widget", "draw-app-icon", "draw-picture", "build-full-app"].map((n) => skill(n, "app:dev.mini.builder"));
    const own = ["one", "two", "three", "four"].map((n) => skill(n, "profile"));
    const starters = ["a", "b", "c", "d", "e"].map((slug) => ({ slug, prompt: `Do ${slug}` }));
    const slugs = async (skills: unknown[]) => {
      const t = setup({ skills } as never);
      await act(async () => { render(<Composer key={skills.length} c={t.c as never} s={t.s as never} hero={{ tagline: "test", starters }} />, root); });
      return [...root.querySelectorAll<HTMLButtonElement>(".hero-chip")].map((b) => b.dataset.slug);
    };
    expect(await slugs(builder)).toEqual(["a", "b", "c", "d", "e"]);
    expect(await slugs([...builder, ...own])).toEqual(["one", "two", "three", "a", "b"]);
  });

  it("fills a chip the starters leave free with a skill Mini ships", async () => {
    const shipped = ["recap-my-browsing", "improve-writing"].map((name) => ({ id: `app:dev.mini.agent:${name}`, name, description: name, source: "app:dev.mini.agent", shadowed: false }));
    const t = setup({ skills: shipped, actions: [{ id: "browser.history.v1" }] as never });
    await show(t);
    expect([...root.querySelectorAll<HTMLButtonElement>(".hero-chip")].map((b) => b.dataset.slug)).toEqual(["triage-tasks", "draft-reply", "recap-my-browsing", "improve-writing"]);
  });

  it("offers a skill Mini ships only when this Mini has the apps it reads", async () => {
    const shipped = ["draft-reply", "explain-error", "improve-writing", "recap-my-browsing", "summarize-page", "weekly-reading-digest"]
      .map((name) => ({ id: `app:dev.mini.agent:${name}`, name, description: name, source: "app:dev.mini.agent", shadowed: false }));
    const offered = async (...ids: string[]) => {
      const t = setup({ skills: shipped, actions: ids.map((id) => ({ id })) as never });
      await act(async () => { render(<Composer c={t.c as never} s={t.s as never} hero={{ tagline: "test", starters: [] }} />, root); });
      return [...root.querySelectorAll<HTMLButtonElement>(".hero-chip")].map((b) => b.dataset.slug);
    };
    expect(await offered()).toEqual(["draft-reply", "improve-writing"]);
    expect(await offered("terminal.read.v1")).toEqual(["draft-reply", "explain-error", "improve-writing"]);
    expect(await offered("browser.read.v1")).toEqual(["draft-reply", "improve-writing", "recap-my-browsing", "summarize-page"]);
    expect(await offered("browser.read.v1", "notes.create.v1", "terminal.read.v1")).toHaveLength(5);
  });

  it("names the skills Mini ships in plain words, never as a slash command; the person's own skills keep their /name", async () => {
    const shipped = ["draft-reply", "explain-error", "recap-my-browsing"].map((name) => ({ id: `app:dev.mini.agent:${name}`, name, description: name, source: "app:dev.mini.agent", shadowed: false }));
    const mine = { id: "profile:recap", name: "recap", description: "Recap a thread", source: "profile", shadowed: false };
    const t = setup({ skills: [...shipped, mine], actions: [{ id: "browser.read.v1" }, { id: "terminal.read.v1" }] as never });
    await act(async () => { render(<Composer c={t.c as never} s={t.s as never} hero={{ tagline: "test", starters: [] }} />, root); });
    const label = (slug: string) => chip(slug).textContent;
    expect(label("recap")).toBe("/recap");
    expect(label("draft-reply")).toBe("Draft reply");
    expect(label("explain-error")).toBe("Explain error");
    expect(label("recap-my-browsing")).toBe("Recap my browsing");
    // Only the person's own carry the skill mark.
    expect([chip("recap"), chip("draft-reply")].map((b) => b.querySelector("svg") !== null)).toEqual([true, false]);
    await click("draft-reply");
    expect(textarea().value).toBe("/draft-reply ");
  });

  it("puts a starter to finish in front of an unsent draft, not over it", async () => {
    const t = setup({ skills: [{ id: "profile:recap", name: "recap", description: "Recap a thread", source: "profile", shadowed: false }] });
    await show(t);
    await click("draft-reply");
    expect(textarea().value).toBe("Draft a reply to ");
    const draft = () => {
      const input = root.querySelector("textarea");
      assert(input, "Missing draft textarea after choosing a starter");
      return input.value;
    };
    // Another chip's untouched words are not a draft: the next chip replaces them.
    await click("recap");
    expect(draft()).toBe("/recap ");
    await type("the vendor about pricing");
    await click("recap");
    expect(draft()).toBe("/recap the vendor about pricing");
    expect(t.drafts.get(undefined)).toBe("/recap the vendor about pricing");
    await click("recap");
    expect(draft()).toBe("/recap the vendor about pricing");
    expect(t.c.send).not.toHaveBeenCalled();
  });
});

describe("an unsent message whose outcome is unknown", () => {
  const show = async (rec: Record<string, unknown>, catalog: Record<string, unknown> = {}, others: Record<string, unknown>[] = []) => {
    const c = {
      followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null,
      loadSkills: async () => {}, draftOf: async () => "", saveDraft: () => {}, send: async () => true,
      discardRecovered: vi.fn(async () => {}), restoreRecovered: vi.fn(async () => {}),
    };
    const s = { session: { running: false, queue: [] }, skills: [], models: [], modelsLoaded: false, attachments: [], mode: "ask", thinking: "off", convs: [], recovered: [rec, ...others], ...catalog };
    const draw = (next: Record<string, unknown>, rest: Record<string, unknown>[] = []) => act(() => render(<Composer c={c as never}
      s={{ ...s, recovered: [next, ...rest] } as never} />, root));
    await draw(rec);
    const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === label);
    return { c, button, draw };
  };
  const base = { id: "kept_1", kind: "sending", text: "Ship it", attachments: [], at: 1, dispatch: 5 };

  it("does not confuse a same-name replacement or unreadable catalog with the original queued route", async () => {
    const rec = { ...base, kind:"failed", dispatch:undefined, reviewedModelRoute:"first::same" };
    const text = () => {
      const messages = root.querySelector('[aria-label="Unsent messages"]');
      assert(messages, "Missing unsent messages");
      return messages.textContent;
    };
    await show(rec, { models: [{ id:"same", provider:"second" }], modelsLoaded:true });
    expect(text()).toContain("This was set to use a model that isn't available now.");
    expect(text()).not.toContain("first::same");
    await show(rec, { models: [{ id:"same", provider:"first" }], modelProviders:[{ id:"first", available:false }], modelsLoaded:true });
    expect(text()).toContain("This was set to use a model that isn't available now.");
    await show(rec, { models: [{ id:"same", provider:"first" }], modelsLoaded:true, modelsError:"fixture catalog failure" });
    expect(text()).toContain("Model availability could not be checked.");
    expect(text()).not.toContain("isn't available now");
    await show(rec);
    expect(text()).toContain("Checking whether that model is available.");
    await show(rec, { models: [{ id:"same", provider:"first" }], modelsLoaded:true });
    expect(text()).not.toContain("model");
    expect(text()).not.toContain("first::same");
    await show(base, { models: [{ id:"same", provider:"first" }], modelsLoaded:true });
    expect(text()).not.toContain("Originally queued with");
  });

  it("chooses a replacement on the recovered draft without changing the ordinary model", async () => {
    const review = { original:"first::old" };
    const c = {
      followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null,
      loadSkills: async () => {}, draftOf: async () => "", saveDraft: () => {},
      setModel: vi.fn(), chooseRecoveredDraftModel: vi.fn(), send: vi.fn(),
    };
    const s = { session: { running: false, queue: [] }, skills: [], models: [{ id:"new", provider:"second", name:"Replacement" }],
      model:"second::new", modelsLoaded:true, attachments: [], mode:"ask", thinking:"off", convs:[], recovered:[],
      recoveredDraftModel: review };
    await act(async () => { render(<Composer c={c as never} s={s as never} />, root); });
    const pick = root.querySelector<HTMLButtonElement>('button[aria-label^="Model: first::old"]');
    assert(pick, "Missing recovered model picker");
    expect(pick.textContent).toContain("unavailable");
    await act(() => pick.click());
    const replacement = [...root.querySelectorAll("button")].find(b => b.textContent?.includes("Replacement"));
    assert(replacement, "Missing replacement model");
    await act(() => replacement.click());
    expect(c.chooseRecoveredDraftModel).toHaveBeenCalledWith("second::new",review);
    expect(c.setModel).not.toHaveBeenCalled();
    expect(c.send).not.toHaveBeenCalled();
  });

  it("left by a view that let it go: the person resolves it with a plain choice", async () => {
    const { c, button } = await show(base);
    expect(root.querySelector('[aria-label="Unsent messages"] [role="alert"]')).toBeNull();
    expect(root.querySelector('[aria-label="Unsent messages"]')?.textContent).toContain("This may already have been sent: check your chats first.");
    button("Not sent: restore")!.click();
    expect(c.restoreRecovered).toHaveBeenCalledWith("kept_1", { resolve: true });
  });

  it("does not discard an exact kept message while its Restore is still opening the saved chat", async () => {
    const rec = { ...base, fromConv: "original-chat" };
    const { c, button, draw } = await show(rec, { conv: { id: "original-chat" } });
    let finish!: () => void;
    let finishOther!: () => void;
    const restore = new Promise<void>(resolve => { finish = resolve; });
    const discardOther = new Promise<void>(resolve => { finishOther = resolve; });
    c.restoreRecovered.mockReturnValueOnce(restore);
    c.discardRecovered.mockReturnValueOnce(discardOther);
    const restoreButton = button("Not sent: restore")!;
    const discardButton = button("It was sent")!;
    const card = () => root.querySelector('[aria-label="Unsent messages"]')?.textContent ?? "";
    try {
      await act(() => { restoreButton.click(); discardButton.click(); restoreButton.click(); });
      expect(c.discardRecovered).not.toHaveBeenCalled();
      expect(c.restoreRecovered.mock.calls).toEqual([["kept_1", { resolve: true }]]);
      expect(card()).toContain("Restoring kept message…");
      expect(restoreButton.disabled).toBe(true);
      expect(discardButton.disabled).toBe(true);

      await draw({ ...rec, id: "kept_2", text: "Another kept message" });
      expect(card()).not.toContain("Restoring kept message…");
      expect(button("It was sent")?.disabled).toBe(false);
      await act(() => { button("It was sent")!.click(); });
      expect(c.discardRecovered.mock.calls).toEqual([["kept_2", { resolve: true }]]);
      expect(card()).toContain("Removing kept message…");
      await act(async () => { finish(); await restore; });
      expect(card()).toContain("Removing kept message…");
      expect(button("Not sent: restore")?.disabled).toBe(true);
      await act(async () => { finishOther(); await discardOther; });
      expect(button("Not sent: restore")?.disabled).toBe(false);
      await act(() => { button("Not sent: restore")!.click(); });
      expect(c.restoreRecovered.mock.calls).toEqual([["kept_1", { resolve: true }], ["kept_2", { resolve: true }]]);
    } finally { finish(); finishOther(); }
  });

  it("still held by a view that stopped responding: both choices come only under an explicit warning", async () => {
    const { c, button } = await show({ ...base, owner: "view_b", leaseUntil: 1 });
    expect(root.querySelector('[aria-label="Unsent messages"] [role="alert"]')!.textContent).toContain("may still be running it");
    expect(button("Not sent: restore")).toBeUndefined();
    await act(async () => { button("Restore anyway")!.click(); });
    expect(c.restoreRecovered).toHaveBeenCalledWith("kept_1", { resolve: true, unresponsive: true });
    await vi.waitFor(() => expect(button("It was sent")?.disabled).toBe(false));
    await act(async () => { button("It was sent")!.click(); });
    expect(c.discardRecovered).toHaveBeenCalledWith("kept_1", { resolve: true, unresponsive: true });
  });
});

describe("the notes above the composer", () => {
  const need = <T,>(found: T | null | undefined, what: string): T => {
    if (found === null || found === undefined) throw new Error(`Missing ${what}`);
    return found;
  };
  const draw = async (state: Record<string, unknown>) => {
    const c = {
      followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null,
      loadSkills: async () => {}, draftOf: async () => "", saveDraft: () => {}, send: async () => true, state: undefined as unknown,
      discardRecovered: vi.fn(async () => {}), restoreRecovered: vi.fn(async () => {}),
      discardFailedSend: vi.fn(async () => {}), restoreFailedSend: vi.fn(async () => {}),
    };
    const s = { session: { running: false, queue: [] }, skills: [], models: [], modelsLoaded: false, attachments: [], mode: "ask", thinking: "off", convs: [], recovered: [], ...state };
    c.state = s;
    await act(async () => { render(<Composer c={c as never} s={s as never} />, root); });
    await vi.waitFor(() => expect(textarea().readOnly).toBe(false));
    const button = (label: string) => need([...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label), `${label} button`);
    return { c, button };
  };
  const kept = (id: string, text: string, more: Record<string, unknown> = {}) => ({ id, kind: "draft", text, attachments: [], at: 1, ...more });
  const noteText = () => root.querySelector('[role="alert"].queue')?.textContent ?? "";
  const keptCard = () => root.querySelector<HTMLElement>('[aria-label="Unsent messages"]');
  const keptCardEl = () => need(keptCard(), "unsent messages note");
  const didntGoThrough = "Your last message didn't go through.";

  describe("a saved copy of a message that did not go through", () => {
    it("is one plain line with the message, Put it back and Delete, and the reassurance behind Details", async () => {
      const { c, button } = await draw({ conv: { id: "a" }, failedSend: { id: "q1", text: "Please book the room", attachments: [] } });
      const note = need(root.querySelector<HTMLElement>('[role="alert"].queue'), "saved-copy note");
      expect(note.textContent).toContain(didntGoThrough);
      expect(note.textContent).toContain("“Please book the room”");
      expect(note.textContent).not.toMatch(/attachment|not retried|outcome|Saved message/);
      const details = need(note.querySelector("details"), "details");
      expect(need(details.querySelector("summary"), "summary").textContent).toBe("Details");
      expect(details.open).toBe(false);
      expect(details.textContent).toContain("Mini kept a copy and won't send it again by itself. It may have arrived, so check the chat before you send it again.");
      await act(() => button("Put it back").click());
      expect(c.restoreFailedSend).toHaveBeenCalledWith("");
      await act(() => button("Delete").click());
      expect(c.discardFailedSend).toHaveBeenCalledTimes(1);
    });

    it("clamps a long message to its first 80 characters and keeps the whole of it in the tooltip", async () => {
      const long = `${"word ".repeat(40)}end`;
      await draw({ conv: { id: "a" }, failedSend: { id: "q1", text: long, attachments: [] } });
      const quote = need(root.querySelector<HTMLElement>('[role="alert"].queue [title]'), "quote");
      expect(quote.getAttribute("title")).toBe(long);
      expect(quote.textContent).toBe(`“${long.slice(0, 80)}…”`);
    });

    it("counts attachments only when there are some", async () => {
      const file = { kind: "file", label: "Note" };
      await draw({ conv: { id: "a" }, failedSend: { id: "q1", text: "Look", attachments: [file] } });
      expect(noteText()).toContain("1 attachment");
      expect(noteText()).not.toContain("1 attachments");
      await draw({ conv: { id: "a" }, failedSend: { id: "q1", text: "Look", attachments: [file, file] } });
      expect(noteText()).toContain("2 attachments");
      await draw({ conv: { id: "a" }, failedSend: { id: "q1", text: "", attachments: [file] } });
      expect(noteText()).toContain("1 attachment, no text");
    });
  });

  describe("an unsent message kept from earlier", () => {
    it("is shown in a new chat as one line, with Put it back and Delete by the record's id", async () => {
      const { c, button } = await draw({ recovered: [kept("k1", "Draft one")] });
      expect(keptCardEl().textContent).toContain("You have an unsent message from earlier: “Draft one”");
      expect(keptCardEl().querySelector("details")).toBeNull();
      await act(() => button("Put it back").click());
      expect(c.restoreRecovered).toHaveBeenCalledWith("k1");
      await vi.waitFor(() => expect(button("Delete").disabled).toBe(false));
      await act(() => button("Delete").click());
      expect(c.discardRecovered).toHaveBeenCalledWith("k1");
    });

    it("is not shown in a chat that is not its own, but is in the chat it was kept for", async () => {
      const fromNew = kept("k1", "From a new chat");
      const forChat = kept("k2", "For chat A", { fromConv: "a" });
      await draw({ conv: { id: "b" }, recovered: [fromNew, forChat] });
      expect(keptCard()).toBeNull();
      await draw({ conv: { id: "a" }, recovered: [fromNew, forChat] });
      expect(keptCardEl().textContent).toContain("“For chat A”");
      expect(keptCardEl().textContent).not.toContain("From a new chat");
      await draw({ recovered: [fromNew, forChat] });
      expect(keptCardEl().textContent).toContain("“From a new chat”");
      expect(keptCardEl().textContent).not.toContain("For chat A");
    });

    it("lists the others behind “{n} more”, each with its own Put it back and Delete", async () => {
      const { c } = await draw({ recovered: [kept("k1", "First"), kept("k2", "Second"), kept("k3", "Third", { kind: "failed" })] });
      const more = need(keptCardEl().querySelector("details"), "more list");
      expect(need(more.querySelector("summary"), "summary").textContent).toBe("2 more");
      expect(more.open).toBe(false);
      const rows = [...more.querySelectorAll("li")];
      expect(rows.map((li) => li.textContent)).toEqual([expect.stringContaining("Second"), expect.stringContaining("Third")]);
      expect(rows[0].textContent).toContain("You didn't finish typing this");
      expect(rows[1].textContent).toContain("This didn't start");
      const inRow = (i: number, label: string) => need([...rows[i].querySelectorAll("button")].find((b) => b.textContent?.trim() === label), label);
      await act(() => inRow(1, "Put it back").click());
      expect(c.restoreRecovered).toHaveBeenCalledWith("k3");
      await act(() => inRow(0, "Delete").click());
      expect(c.discardRecovered).toHaveBeenCalledWith("k2");
    });

    it("keeps saying a message caught mid-send may already have been sent", async () => {
      await draw({ recovered: [kept("k1", "On its way", { kind: "sending" })] });
      expect(keptCardEl().textContent).toContain("This may already have been sent: check your chats first.");
    });

    it("never shows a raw model route, nor ‘(0 attachments)’", async () => {
      await draw({ recovered: [kept("k1", "Go", { reviewedModelRoute: "first::same" })], models: [], modelsLoaded: true });
      expect(keptCardEl().textContent).not.toContain("first::same");
      expect(keptCardEl().textContent).not.toMatch(/\(\d+ attachments\)/);
    });
  });

  it("shows at most one note: the one that blocks sending, with the kept count behind its Details", async () => {
    await draw({ conv: { id: "a" }, failedSend: { id: "q1", text: "Please book", attachments: [] }, recovered: [kept("k1", "Mine", { fromConv: "a" }), kept("k2", "Also mine", { fromConv: "a" })] });
    expect(keptCard()).toBeNull();
    expect(root.querySelectorAll(".queue").length).toBe(1);
    expect(noteText()).toContain(didntGoThrough);
    expect(need(root.querySelector('[role="alert"].queue details'), "details").textContent).toContain("2 unsent messages from earlier");
  });
});

it("leaves composing shortcut keys to the input method and sends only on a separate Enter", async () => {
  const send = vi.fn(async () => true);
  const c = {
    followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null,
    loadSkills: async () => {}, draftOf: async () => "", saveDraft: () => {}, send,
  };
  const state = { conv: { id: "a" }, session: { running: false, queue: [] }, skills: [], models: [], modelsLoaded: false, attachments: [], mode: "ask", thinking: "off" };
  await act(async () => { render(<Composer c={c as never} s={state as never} />, root); });
  const input = textarea();
  const draft = (value: string) => act(() => {
    input.value = value; input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const press = async (key: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", { key, ...init, bubbles: true, cancelable: true });
    await act(() => { input.dispatchEvent(event); });
    return event.defaultPrevented;
  };
  await draft("/com");
  expect(await press("Tab", { isComposing: true })).toBe(false);
  expect(input.value).toBe("/com");
  await act(() => { input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
  await draft("候補を確認");
  await act(() => { input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: input.value })); });
  expect(await press("Enter", { isComposing: false, keyCode: 229 })).toBe(false);
  expect(await press("Enter", { repeat: true })).toBe(true);
  expect(send).not.toHaveBeenCalled();
  expect(input.value).toBe("候補を確認");
  await press("Enter");
  expect(send).toHaveBeenCalledExactlyOnceWith("候補を確認", expect.any(Object));
});

describe("a message that is only a skill's name", () => {
  const skill = (name: string) => ({ id: `profile:${name}`, name, description: "", source: "profile" });
  const setup = (over: Record<string, unknown> = {}, names = ["triage"]) => {
    const drafts = new Map<string | undefined, string>();
    const sent: { text: string; opts: unknown }[] = [];
    const c = {
      followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null,
      loadSkills: async () => {}, draftOf: async (id: string | undefined) => drafts.get(id) ?? "",
      saveDraft: (id: string | undefined, text: string) => drafts.set(id, text), draftRevision: () => 0,
      send: vi.fn(async (text: string, opts: unknown) => { sent.push({ text, opts }); return true; }),
      setEnsemble: vi.fn(), setResearch: () => {},
      setInteractionMode: vi.fn(), applyCommandOptions: vi.fn(), draftSkillFromSentence: vi.fn(),
    };
    const s = {
      conv: undefined, session: { running: false, queue: [] }, skills: names.map(skill), models: [{ id: "m1", name: "M1" }], modelsLoaded: true,
      attachments: [], mode: "ask", thinking: "off", ...over,
    };
    return { c, s, drafts, sent };
  };
  const show = async ({ c, s }: { c: unknown; s: unknown }) => { await act(async () => { render(<Composer c={c as never} s={s as never} />, root); }); };
  const box = () => {
    const input = root.querySelector("textarea");
    assert(input, "Missing composer box");
    return input;
  };
  const type = async (value: string) => {
    const input = box();
    await act(() => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
  };
  const row = () => root.querySelector(".ag-skill-run");
  const runButton = () => [...root.querySelectorAll<HTMLButtonElement>(".ag-skill-run button")].find((b) => b.textContent === "Run skill");

  it("offers to run the skill when the box holds only its name, and for no other word or sentence", async () => {
    const t = setup();
    await show(t);
    await type("triage");
    expect(row()?.textContent).toBe("triage is a skill you can run.Run skill");
    await type("  Triage ");
    expect(row()).not.toBeNull();
    for (const other of ["weekly", "tri", "triage the inbox", "/triage", ""]) { await type(other); expect(row(), other).toBeNull(); }
  });

  it("goes away as soon as the box no longer holds exactly the name", async () => {
    const t = setup();
    await show(t);
    await type("triage");
    expect(row()).not.toBeNull();
    await type("triage ");
    expect(row()).not.toBeNull();
    await type("triage the");
    expect(row()).toBeNull();
  });

  it("sends the plain word on Enter: nothing runs by itself", async () => {
    const t = setup();
    await show(t);
    await type("triage");
    await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); await Promise.resolve(); });
    expect(t.c.send).toHaveBeenCalledExactlyOnceWith("triage", expect.objectContaining({ fromDraft: true }));
  });

  it("runs the skill the way /triage does when the button is pressed, then clears the box and the draft", async () => {
    const t = setup();
    await show(t);
    await type("triage");
    const button = runButton();
    assert(button, "Missing Run skill button");
    await act(async () => { button.click(); await Promise.resolve(); });
    expect(t.c.send).toHaveBeenCalledExactlyOnceWith("/triage", { fromDraft: true });
    expect(box().value).toBe("");
    expect(t.drafts.get(undefined)).toBe("");
    expect(row()).toBeNull();
  });

  it("sends a skill that shares a name with a composer command as the skill, not the command", async () => {
    const t = setup({}, ["plan"]);
    await show(t);
    await type("plan");
    const button = runButton();
    assert(button, "Missing Run skill button");
    await act(async () => { button.click(); await Promise.resolve(); });
    expect(t.c.send).toHaveBeenCalledExactlyOnceWith("/plan", { fromDraft: true });
    expect(t.c.setInteractionMode).not.toHaveBeenCalled();
  });

  it("shows nothing for words the composer handles first, even when a skill has that name", async () => {
    const t = setup({}, ["schedule", "compact", "goal", "resume", "triage"]);
    await show(t);
    for (const word of ["schedule", "compact", "goal", "resume"]) { await type(word); expect(row(), word).toBeNull(); }
    await type("triage");
    expect(row()).not.toBeNull();
  });

  it("shows nothing for a word that is also a prompt template", async () => {
    const t = setup({ templates: [{ id: "t1", name: "triage", description: "", body: "Sort the inbox" }] });
    await show(t);
    await type("triage");
    expect(row()).toBeNull();
  });

  const hidden: [string, Record<string, unknown>][] = [
    ["a run is going", { session: { running: true, queue: [] } }],
    ["a failed send is held", { failedSend: { text: "earlier", attachments: [] } }],
    ["no models are available", { models: [], modelsLoaded: true }],
    ["a recovered draft's model is under review", { recoveredDraftModel: { original: "m1" } }],
  ];
  for (const [when, over] of hidden) {
    it(`is hidden while ${when}`, async () => {
      const t = setup(over);
      await show(t);
      await type("triage");
      expect(box().value).toBe("triage");
      expect(row()).toBeNull();
    });
  }
});
