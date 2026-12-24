// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const NOTE = { id: "n_1", text: "Plan\nnow text", title: "Plan", pinned: false, createdAt: 1, updatedAt: 3_000 };
const REVS = [
  { id: "r_b", text: "Plan\nsecond draft", at: 2_000, savedAt: 2_500, title: "Plan", words: 3 },
  { id: "r_a", text: "Plan\nfirst", at: 1_000, savedAt: 1_500, title: "Plan", words: 2 },
];
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]),
  search: vi.fn(async () => []),
  create: vi.fn(),
  update: vi.fn(async (id: string, patch: { text?: string }) => ({ id, text: patch.text ?? "", title: "Plan", pinned: false, createdAt: 1, updatedAt: 4_000 })),
  remove: vi.fn(),
  revisions: vi.fn(async (_id: string) => [] as unknown[]),
  restoreRevision: vi.fn(async (id: string, revisionId: string, _ws?: string) => ({ id, text: revisionId === "r_a" ? "Plan\nfirst" : "Plan\nsecond draft", title: "Plan", pinned: false, createdAt: 1, updatedAt: 5_000 })),
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
const commands = vi.hoisted(() => new Set<(cmd: { name: string; args?: unknown }) => void>());
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { params: { noteId: "n_1" }, slot: "pane" },
    on: (ev: string, fn: (cmd: { name: string; args?: unknown }) => void) => {
      if (ev !== "command") return () => {};
      commands.add(fn); return () => { commands.delete(fn); };
    },
    handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn() },
  },
}));
import { mini } from "@mini/sdk";
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as never;
const host = document.createElement("div");
document.body.append(host);
afterEach(() => render(null, host));
const tick = async (n = 4) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const button = (re: RegExp) => [...host.querySelectorAll("button")].find((b) => re.test(b.textContent ?? "") || re.test(b.getAttribute("aria-label") ?? "")) as HTMLButtonElement | undefined;
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

describe("Notes history", () => {
  it("reports a blocked history load when saving the open draft fails", async () => {
    apiMocks.list.mockResolvedValue([NOTE]);
    apiMocks.revisions.mockClear().mockResolvedValue(REVS);
    apiMocks.update.mockClear().mockRejectedValueOnce(new Error("Temporary save refusal"));
    apiMocks.restoreRevision.mockClear();
    const edited = "Plan\nCurrent unsaved wording";
    await act(() => render(<App />, host));
    await tick();
    const field=must(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note text"]'));
    await act(async () => {
      field.value = edited;
      field.dispatchEvent(new Event("input", {bubbles:true}));
      button(/^History$/)?.click();
    });
    await vi.waitFor(() => expect(host.textContent).toContain("Temporary save refusal"));
    const panel=host.querySelector('[aria-label="Note history"]');
    expect(panel?.textContent).toContain("Save your edits to see earlier versions");
    expect(panel?.textContent).not.toContain("Loading earlier versions");
    expect(apiMocks.revisions).not.toHaveBeenCalled();
    expect(apiMocks.update).toHaveBeenCalledTimes(1);
    expect(field.value).toBe(edited);
    const retry = button(/^Retry$/);
    expect(retry).toBeDefined();
    // The button goes while it saves: the keyboard is back in the note, not nowhere.
    retry?.focus();
    await act(async () => { retry?.click(); });
    expect(document.activeElement).toBe(field);
    await vi.waitFor(() => expect(panel?.querySelector(".mk-rewind")).not.toBeNull());
    expect(apiMocks.update).toHaveBeenCalledTimes(2);
    expect(apiMocks.revisions).toHaveBeenCalledExactlyOnceWith(NOTE.id);
    expect(apiMocks.restoreRevision).not.toHaveBeenCalled();
    expect(field.value).toBe(edited);
  });

  it.each([false,true])("reports unreadable history and retries only the selected note (incomplete response: %s)", async incomplete => {
    apiMocks.list.mockResolvedValue([NOTE]);
    const error = incomplete ? "Notes received an incomplete history list." : "Temporary history read failure";
    apiMocks.revisions.mockClear();
    if (incomplete) apiMocks.revisions.mockResolvedValue(null as unknown as Awaited<ReturnType<typeof apiMocks.revisions>>);
    else apiMocks.revisions.mockRejectedValue(new Error(error));
    apiMocks.restoreRevision.mockClear();
    try {
      await act(() => render(<App />, host));
      await tick();
      await act(() => button(/^History$/)?.click());
      await tick();
      const panel = host.querySelector('[aria-label="Note history"]');
      await vi.waitFor(() => expect(panel?.textContent).toContain(error));
      expect(panel?.textContent).not.toContain("No earlier versions yet.");
      const reads = apiMocks.revisions.mock.calls.length;
      const retry = button(/^Retry history$/);
      expect(retry).toBeDefined();
      apiMocks.revisions.mockResolvedValue(REVS);
      await act(() => { retry?.click(); retry?.click(); });
      await vi.waitFor(() => expect(panel?.querySelector(".mk-rewind")).not.toBeNull());
      expect(apiMocks.revisions.mock.calls.slice(reads)).toEqual([[NOTE.id]]);
      expect(apiMocks.restoreRevision).not.toHaveBeenCalled();
      expect(host.querySelector<HTMLTextAreaElement>("textarea[aria-label='Note text']")?.value).toBe(NOTE.text);
    } finally {
      apiMocks.revisions.mockResolvedValue([]);
    }
  });


  it.each(["keyboard", "different focus", "unfocused pane", "pointer", "read fails again"] as const)(
    "keeps History Retry owned by the selected note: %s",
    async mode => {
      apiMocks.list.mockResolvedValue([NOTE]);
      apiMocks.revisions.mockReset().mockRejectedValue(new Error("Fixture history interruption"));
      apiMocks.restoreRevision.mockClear(); apiMocks.update.mockClear();
      try {
        await act(() => render(<App />, host));
        await tick();
        await act(() => must(button(/^History$/), "History").click());
        const panel = must(host.querySelector<HTMLElement>('[aria-label="Note history"]'), "History panel");
        await vi.waitFor(() => expect(panel.textContent).toContain("Fixture history interruption"));
        const initial = apiMocks.revisions.mock.calls.length;
        let release!: (value: typeof REVS) => void, reject!: (error: Error) => void;
        const held = new Promise<typeof REVS>((resolve, fail) => { release = resolve; reject = fail; });
        apiMocks.revisions.mockReturnValueOnce(held);
        const retry = must(button(/^Retry history$/), "Retry history");
        const field = must(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note text"]'), "current note");
        retry.focus();
        const docFocus = mode === "unfocused pane" ? vi.spyOn(document, "hasFocus").mockReturnValue(false) : undefined;
        try {
          await act(() => {
            retry.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: mode === "pointer" ? 1 : 0 }));
            retry.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: mode === "pointer" ? 1 : 0 }));
          }); await tick();
          expect(panel.textContent).toContain("Loading earlier versions");
          const expectsPanel = mode !== "unfocused pane" && mode !== "pointer";
          expect(document.activeElement).toBe(expectsPanel ? panel : document.body);
          if (mode === "different focus") field.focus();
          if (mode === "read fails again") {
            await act(async () => { reject(new Error("Fixture still unavailable")); await held.catch(() => {}); });
            await vi.waitFor(() => expect(panel.textContent).toContain("Fixture still unavailable"));
            expect(button(/^Retry history$/)).toBeDefined();
          } else {
            await act(async () => { release(REVS); await held; });
            await vi.waitFor(() => expect(panel.querySelector(".mk-rewind")).not.toBeNull());
          }
          expect(document.activeElement).toBe(mode === "different focus" ? field : expectsPanel ? panel : document.body);
          expect(apiMocks.revisions.mock.calls.slice(initial)).toEqual([[NOTE.id]]);
          expect(apiMocks.restoreRevision).not.toHaveBeenCalled();
          expect(apiMocks.update).not.toHaveBeenCalled();
          expect(field.value).toBe(NOTE.text);
        } finally { docFocus?.mockRestore(); }
      } finally { apiMocks.revisions.mockResolvedValue([]); }
    },
  );

  it("draws an earlier version like the note while Preview is on, and as it is written otherwise", async () => {
    apiMocks.list.mockResolvedValue([NOTE]);
    apiMocks.revisions.mockResolvedValue([{ ...must(REVS[0]), text: "Plan\n- [ ] first" }]);
    await act(async () => { render(<App />, host); });
    await tick();
    await act(async () => { must(button(/^History$/)).click(); });
    await tick();
    await act(async () => { host.querySelector('.mk-rewind [role="slider"]')?.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })); });
    expect(host.querySelector(".rev-preview")?.textContent).toBe("Plan\n- [ ] first");
    await act(async () => { [...host.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent === "Preview")?.click(); });
    expect(host.querySelector(".rev-preview h1")?.textContent).toBe("Plan");
    expect(host.querySelector<HTMLInputElement>('.rev-preview input[type="checkbox"]')?.disabled).toBe(true);
  });

  it("toggles a RewindScrubber, previews an earlier version read-only, and restores it", async () => {
    apiMocks.list.mockResolvedValue([NOTE]);
    apiMocks.revisions.mockResolvedValue(REVS);
    await act(async () => { render(<App />, host); });
    await tick();
    expect((host.querySelector('textarea[aria-label="Note text"]') as HTMLTextAreaElement).value).toBe(NOTE.text);
    expect(host.querySelector('.editor .bar [aria-label="More"]')).toBeTruthy();

    const toggle = must(button(/^History$/));
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    await act(async () => { toggle.click(); });
    await tick();
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(apiMocks.revisions).toHaveBeenCalledWith("n_1");
    const slider = host.querySelector('.mk-rewind [role="slider"]') as HTMLElement;
    expect(slider.getAttribute("aria-valuemax")).toBe("2");
    expect(slider.getAttribute("aria-valuenow")).toBe("2");

    await act(async () => { slider.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })); });
    expect(slider.getAttribute("aria-valuenow")).toBe("0");
    expect(host.querySelector(".rev-preview")?.textContent).toBe("Plan\nfirst");
    expect(host.querySelector('textarea[aria-label="Note text"]')).toBeNull();
    expect(host.textContent).toContain("read only");
    // The status bar speaks of the version shown, its words included, and not of the note's own save.
    const foot = host.querySelector(".foot")?.textContent ?? "";
    expect(foot).toContain("2 words");
    expect(foot).not.toContain("Saved");

    const restore = [...host.querySelectorAll(".mk-rewind button")].find((b) => /Restore/.test(b.textContent ?? "")) as HTMLButtonElement;
    await act(async () => { restore.click(); });
    await tick();
    expect(apiMocks.restoreRevision).toHaveBeenCalledWith("n_1", "r_a", "local:ws_1");
    expect((host.querySelector('textarea[aria-label="Note text"]') as HTMLTextAreaElement).value).toBe("Plan\nfirst");

    await act(async () => { toggle.click(); });
    expect(host.querySelector(".mk-rewind")).toBeNull();
  });

  it("takes a restore back from its message, unless the note was changed since", async () => {
    const press = async () => { await act(async () => { for (const f of [...commands]) f({ name: "toast.action", args: { action: "Undo restore" } }); }); await tick(); };
    const text = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note text"]')?.value;
    apiMocks.list.mockResolvedValue([NOTE]);
    apiMocks.revisions.mockResolvedValue([{ id: "r_c", text: NOTE.text, at: 3_000, savedAt: 5_000, title: "Plan", words: 3 }, ...REVS]);
    const restore = async () => {
      await act(async () => { must(button(/^History$/)).click(); });
      await tick();
      await act(async () => { must(host.querySelector<HTMLElement>('.mk-rewind [role="slider"]')).dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })); });
      await act(async () => { must([...host.querySelectorAll<HTMLButtonElement>(".mk-rewind button")].find((b) => /Restore/.test(b.textContent ?? ""))).click(); });
      await tick();
    };
    await act(async () => { render(<App />, host); });
    await tick();
    apiMocks.restoreRevision.mockClear(); vi.mocked(mini.ui.toast).mockClear();
    await restore();
    expect(mini.ui.toast).toHaveBeenLastCalledWith("Earlier version restored", "Undo restore");
    expect(text()).toBe("Plan\nfirst");
    apiMocks.restoreRevision.mockResolvedValueOnce({ ...NOTE, updatedAt: 6_000 });
    await press();
    expect(apiMocks.restoreRevision).toHaveBeenLastCalledWith("n_1", "r_c", "local:ws_1", 5_000);
    expect(text()).toBe(NOTE.text);
    expect(mini.ui.toast).toHaveBeenLastCalledWith("Your version is back");
    await press();
    expect(apiMocks.restoreRevision).toHaveBeenCalledTimes(2);

    render(null, host);
    await act(async () => { render(<App />, host); });
    await tick();
    await restore();
    apiMocks.restoreRevision.mockRejectedValueOnce(new Error("That note changed since, so it was left as it is."));
    await press();
    expect(host.textContent).toContain("That note changed since, so it was left as it is.");
    expect(text()).toBe("Plan\nfirst");
  });

  it.each(["close", "choose another version"] as const)("does not restore a stale Notes revision after %s", async action => {
    apiMocks.list.mockResolvedValue([NOTE]);
    apiMocks.revisions.mockResolvedValue(REVS);
    apiMocks.restoreRevision.mockClear();
    await act(() => render(<App />, host));
    await tick();
    const history = () => {
      const toggle = button(/^History$/);
      if (!toggle) throw new Error("Missing History");
      return toggle;
    };
    const select = (key: string) => host.querySelector('.mk-rewind [role="slider"]')
      ?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    await act(() => history().click());
    await tick();
    await act(() => { select("Home"); });
    expect(host.querySelector(".rev-preview")?.textContent).toBe(REVS[1]?.text);
    const oldRestore = button(/^Restore$/);
    if (!oldRestore) throw new Error("Missing Restore");
    await act(async () => {
      if (action === "close") history().click();
      else select("ArrowRight");
      oldRestore.click();
    });
    await tick();
    expect(apiMocks.restoreRevision).not.toHaveBeenCalled();
    if (action === "close") {
      await act(() => history().click());
      await tick();
      await act(() => { select("Home"); });
      await act(() => { select("ArrowRight"); });
    }
    expect(host.querySelector(".rev-preview")?.textContent).toBe(REVS[0]?.text);
    await act(() => { button(/^Restore$/)?.click(); });
    await tick();
    expect(apiMocks.restoreRevision).toHaveBeenCalledExactlyOnceWith("n_1", "r_b", "local:ws_1");
  });

  it("restores an earlier version only once and requires a fresh click after refusal", async () => {
    let refuse!: (error: Error) => void;
    const pending = new Promise<never>((_, reject) => { refuse = reject; });
    void pending.catch(() => {});
    apiMocks.list.mockResolvedValue([NOTE]);
    apiMocks.revisions.mockResolvedValue(REVS);
    apiMocks.restoreRevision.mockClear().mockReturnValueOnce(pending);
    await act(async () => { render(<App />, host); });
    await tick();
    await act(async () => { must(button(/^History$/)).click(); });
    await tick();
    const slider = must(host.querySelector('.mk-rewind [role="slider"]'));
    await act(async () => { slider.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })); });
    const restore = () => must(button(/^Restore$/));
    try {
      await act(async () => { const press = restore(); press.click(); press.click(); });
      await tick();
      expect(apiMocks.restoreRevision).toHaveBeenCalledExactlyOnceWith("n_1", "r_a", "local:ws_1");
      await act(async () => { refuse(new Error("Fixture restore failed")); await pending.catch(() => {}); });
      await tick();
      expect(host.textContent).toContain("Fixture restore failed");
      expect(host.querySelector(".rev-preview")?.textContent).toBe("Plan\nfirst");
      expect(apiMocks.restoreRevision).toHaveBeenCalledTimes(1);
      await act(async () => { restore().click(); });
      await tick();
      expect(apiMocks.restoreRevision).toHaveBeenCalledTimes(2);
      expect(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note text"]')?.value).toBe("Plan\nfirst");
    } finally { refuse(new Error("Fixture cleanup")); }
  });

  it.each(["n_other", "n_1"])("does not replace the note with text that does not match reviewed History (id: %s)", async receiptId => {
    apiMocks.list.mockResolvedValue([NOTE]);
    apiMocks.revisions.mockClear().mockResolvedValue(REVS);
    apiMocks.restoreRevision.mockClear().mockResolvedValueOnce({
      ...NOTE, id:receiptId, title:"Unrelated note", text:"Text from another note", updatedAt:5_000,
    });
    vi.mocked(mini.ui.toast).mockClear();
    await act(() => render(<App />, host));
    await tick();
    await act(() => button(/^History$/)?.click());
    await tick();
    const slider = must(host.querySelector('.mk-rewind [role="slider"]'));
    await act(() => { slider.dispatchEvent(new KeyboardEvent("keydown", {key:"Home", bubbles:true})); });
    const reads = apiMocks.revisions.mock.calls.length;
    await act(() => button(/^Restore$/)?.click());
    await tick();
    expect(apiMocks.restoreRevision).toHaveBeenCalledExactlyOnceWith("n_1", "r_a", "local:ws_1");
    expect(host.querySelector(".rev-preview")?.textContent).toBe("Plan\nfirst");
    expect(host.textContent).toContain("Notes could not confirm this restore.");
    expect(host.textContent).not.toContain("Unrelated note");
    expect(apiMocks.revisions.mock.calls).toHaveLength(reads);
    expect(mini.ui.toast).not.toHaveBeenCalled();
    await act(() => button(/^History$/)?.click());
    expect(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note text"]')?.value).toBe(NOTE.text);
  });

  it("keeps a different revision preview selected after an earlier restore finishes", async () => {
    let complete!: (note: typeof NOTE) => void;
    const pending = new Promise<typeof NOTE>((resolve) => { complete = resolve; });
    apiMocks.list.mockResolvedValue([NOTE]);
    apiMocks.revisions.mockResolvedValue(REVS);
    apiMocks.restoreRevision.mockClear().mockReturnValueOnce(pending);
    await act(async () => { render(<App />, host); });
    await tick();
    await act(async () => { must(button(/^History$/)).click(); });
    await tick();
    const slider = must(host.querySelector('.mk-rewind [role="slider"]'));
    const pick = (key: string) => act(async () => {
      slider.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    });
    await pick("Home");
    await act(async () => { must(button(/^Restore$/)).click(); });
    await tick();
    expect(apiMocks.restoreRevision).toHaveBeenCalledExactlyOnceWith("n_1", "r_a", "local:ws_1");
    await pick("ArrowRight");
    expect(host.querySelector(".rev-preview")?.textContent).toBe("Plan\nsecond draft");
    await act(async () => { complete({ ...NOTE, text: "Plan\nfirst", updatedAt: 5_000 }); await pending; });
    await tick();
    expect(host.querySelector(".rev-preview")?.textContent).toBe("Plan\nsecond draft");
  });

  it("saves unsaved typing before restoring, so it is never lost", async () => {
    apiMocks.list.mockResolvedValue([NOTE]);
    apiMocks.revisions.mockResolvedValue(REVS);
    apiMocks.update.mockClear();
    await act(async () => { render(<App />, host); });
    await tick();
    const ta = host.querySelector('textarea[aria-label="Note text"]') as HTMLTextAreaElement;
    ta.value = "Plan\nunsaved words";
    await act(async () => { ta.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { must(button(/^History$/)).click(); });
    await tick();
    expect(apiMocks.update).toHaveBeenCalledWith("n_1", { text: "Plan\nunsaved words" }, "local:ws_1", expect.any(Number));
  });

  it.each(["older result", "older error"])("does not replace a newer revision list after History reopens (%s)", async (late) => {
    apiMocks.list.mockResolvedValue([NOTE]);
    let finish!: (data: typeof REVS) => void, fail!: (err: Error) => void;
    const old = new Promise<typeof REVS>((resolve, reject) => { finish = resolve; fail = reject; });
    apiMocks.revisions.mockReset().mockReturnValueOnce(old).mockResolvedValue(REVS);
    await act(async () => { render(<App />, host); });
    await tick();
    const toggle = must(button(/^History$/));
    await act(async () => { toggle.click(); });
    await tick();
    expect(apiMocks.revisions).toHaveBeenCalledWith("n_1");
    await act(async () => { toggle.click(); });
    await act(async () => { toggle.click(); });
    await tick();
    const count = () => host.querySelector('.mk-rewind [role="slider"]')?.getAttribute("aria-valuemax");
    expect(count()).toBe("2");
    await act(async () => {
      if (late === "older result") finish([must(REVS[1])]);
      else fail(new Error("The old History request failed."));
      await old.catch(() => {});
    });
    await tick();
    expect(count()).toBe("2");
    expect(host.textContent).not.toContain("The old History request failed.");
  });

  it("says so when a note has no earlier versions", async () => {
    apiMocks.list.mockResolvedValue([NOTE]);
    apiMocks.revisions.mockResolvedValue([]);
    await act(async () => { render(<App />, host); });
    await tick();
    await act(async () => { must(button(/^History$/)).click(); });
    await tick();
    expect(host.textContent).toContain("No earlier versions yet");
    expect(host.querySelector(".mk-rewind")).toBeNull();
  });
});

it("keeps the newer title in the note list when an earlier restore reply arrives after another save", async () => {
  const restored = { ...NOTE, title: "Old title", text: "Old title\nFirst draft", updatedAt: 5_000 };
  const newer = { ...NOTE, title: "Newer title", text: "Newer title\nLatest edit", updatedAt: 6_000 };
  let finish = () => {};
  const held = new Promise<typeof NOTE>(resolve => { finish = () => resolve(restored); });
  apiMocks.list.mockResolvedValue([NOTE]);
  apiMocks.revisions.mockResolvedValue(REVS);
  apiMocks.restoreRevision.mockClear().mockReturnValueOnce(held);
  apiMocks.update.mockClear().mockResolvedValueOnce(newer);
  const rowTitle = () => host.querySelector(".item .title")?.textContent;
  try {
    await act(() => render(<App />, host));
    await tick();
    await act(() => button(/^History$/)?.click());
    await tick();
    const slider = host.querySelector('.mk-rewind [role="slider"]');
    if (!slider) throw new Error("Missing history scrubber");
    await act(() => { slider.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })); });
    await act(() => button(/^Restore$/)?.click());
    await vi.waitFor(() => expect(apiMocks.restoreRevision).toHaveBeenCalledOnce());
    await act(() => button(/^History$/)?.click());
    const current = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note text"]');
    if (!current) throw new Error("Missing current note");
    await act(() => {
      current.focus();
      current.value = newer.text;
      current.dispatchEvent(new Event("input", { bubbles: true }));
      current.blur();
    });
    await vi.waitFor(() => expect(rowTitle()).toBe(newer.title));
    await act(async () => { finish(); await held; });
    await tick();
    expect(current.value).toBe(newer.text);
    expect(rowTitle()).toBe(newer.title);
    expect(apiMocks.update).toHaveBeenCalledExactlyOnceWith(NOTE.id, { text: newer.text }, "local:ws_1", expect.any(Number));
  } finally { finish(); }
});
