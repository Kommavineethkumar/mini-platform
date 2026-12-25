// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const PLAN_TEXT = "Plan\n#work stuff\n\n## Tasks\n- [ ] one\n- [ ] one\n- [x] done\n\nSee [[Roadmap]] and [[Missing Note]]\n\n[ok](https://example.com) [bad](javascript:alert(1))\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n> quote\n\n```js\nconst a = `x`;\n```";
const PLAN = { id: "n_1", text: PLAN_TEXT, title: "Plan", pinned: false, createdAt: 1, updatedAt: 3_000 };
const ROAD = { id: "n_2", text: "Roadmap\nback to [[Plan]] #home", title: "Roadmap", pinned: false, createdAt: 1, updatedAt: 2_000 };
const GONE = { id: "n_9", text: "Old idea\n- [ ] never", title: "Old idea", pinned: false, createdAt: 1, updatedAt: 1_000, trashedAt: 1_500 };

const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]),
  search: vi.fn(async () => []),
  create: vi.fn(async (text: string) => ({ id: "n_new", note: { id: "n_new", text, title: text.trim(), pinned: false, createdAt: 9, updatedAt: 9 } })),
  update: vi.fn(async (id: string, patch: { text?: string }) => ({ id, text: patch.text ?? "", title: "Plan", pinned: false, createdAt: 1, updatedAt: 4_000 })),
  remove: vi.fn(async (_id: string, _ws?: string, _permanent?: boolean, _expectedTrashedAt?: number): Promise<boolean | undefined> => true),
  restore: vi.fn(async (id: string, _ws?: string) => ({ id, text: "Plan\nrestored", title: "Plan", pinned: false, createdAt: 1, updatedAt: 3_000 })),
  trash: vi.fn(async () => [] as unknown[]),
  revisions: vi.fn(async () => [] as unknown[]),
  restoreRevision: vi.fn(),
}));
const sdk = vi.hoisted(() => ({ listeners: new Map<string, (a: unknown) => void>(), toast: vi.fn(), did: vi.fn(() => true), context: { workspace: "local:ws_1" }, params: { noteId: "n_1" } as Record<string, unknown> }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: sdk.context, settings: {}, view: { get params() { return sdk.params; }, slot: "pane" },
    on: (name: string, cb: (a: unknown) => void) => { sdk.listeners.set(name, cb); return () => {}; }, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: sdk.toast, openView: vi.fn() },
    actions: { did: sdk.did },
  },
}));
import { App } from "../src/App";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as never;
const host = document.createElement("div");
document.body.append(host);
beforeEach(() => {
  vi.clearAllMocks(); sdk.listeners.clear(); sdk.params = { noteId: "n_1" }; sdk.context.workspace = "local:ws_1";
  apiMocks.list.mockResolvedValue([PLAN, ROAD]); apiMocks.trash.mockResolvedValue([]);
});
afterEach(() => render(null, host));
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const buttons = (re: RegExp) => [...document.querySelectorAll("button")].filter((b) => re.test((b.textContent ?? "").trim()) || re.test(b.getAttribute("aria-label") ?? "")) as HTMLButtonElement[];
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const click = async (el: Element | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await tick(); };
const mount = async () => { await act(async () => { render(<App />, host); }); await tick(); };
/** Opens the note toolbar's More menu, where "Delete note" is a row. */
const more = () => click(host.querySelector<HTMLButtonElement>('.editor .bar [aria-label="More"]') ?? undefined);
const tab = (name: string) => [...host.querySelectorAll('[role="tab"]')].find((t) => t.textContent === name);

describe("Write / Split / Preview", () => {
  it("renders Markdown as elements, with only safe links, and no editor in Preview", async () => {
    await mount();
    expect(host.querySelector('[role="tablist"]')?.getAttribute("aria-label")).toBe("Editor mode");
    expect(host.querySelector("textarea")).toBeTruthy();
    expect(host.querySelector(".md")).toBeNull();
    await click(tab("Split"));
    expect(host.querySelector("textarea")).toBeTruthy();
    expect(host.querySelector(".md")).toBeTruthy();
    await click(tab("Preview"));
    expect(host.querySelector("textarea")).toBeNull();
    const md = must(host.querySelector(".md"));
    expect(md.querySelector("h2")?.textContent).toBe("Tasks");
    expect([...md.querySelectorAll("th")].map((c) => c.textContent)).toEqual(["A", "B"]);
    expect([...md.querySelectorAll("td")].map((c) => c.textContent)).toEqual(["1", "2"]);
    expect(md.querySelector("blockquote")?.textContent).toBe("quote");
    expect(md.querySelector("pre code")?.textContent).toBe("const a = `x`;");
    const links = [...md.querySelectorAll("a")];
    expect(links.map((a) => [a.getAttribute("href"), a.getAttribute("rel"), a.textContent])).toEqual([["https://example.com", "noopener noreferrer", "ok"]]);
    expect(md.textContent).toContain("bad");
    expect(md.innerHTML).not.toContain("javascript:");
  });

  it("ticking a box rewrites exactly that line of the note and saves it", async () => {
    await mount();
    await click(tab("Preview"));
    const boxes = () => [...host.querySelectorAll<HTMLInputElement>('.md input[type="checkbox"]')];
    expect(boxes().map((b) => b.checked)).toEqual([false, false, true]);
    await click(boxes()[1]);
    const lines = PLAN_TEXT.split("\n"); lines[5] = "- [x] one";
    expect(apiMocks.update).toHaveBeenCalledWith("n_1", { text: lines.join("\n") }, "local:ws_1", expect.any(Number));
    expect(boxes().map((b) => b.checked)).toEqual([false, true, true]);
    await click(boxes()[2]);
    lines[6] = "- [ ] done";
    expect(apiMocks.update).toHaveBeenLastCalledWith("n_1", { text: lines.join("\n") }, "local:ws_1", expect.any(Number));
  });
});

describe("where the panes stand", () => {
  it("reads another note from its start, and keeps the place when the same note is saved", async () => {
    await mount();
    await click(tab("Split"));
    const panes = () => [must(host.querySelector<HTMLElement>("textarea.body")), must(host.querySelector<HTMLElement>(".preview"))];
    for (const p of panes()) p.scrollTop = 120;
    await click(host.querySelector('.md input[type="checkbox"]') ?? undefined);
    expect(panes().map((p) => p.scrollTop)).toEqual([120, 120]);
    await click([...host.querySelectorAll(".item")].find((i) => i.querySelector(".title")?.textContent === "Roadmap"));
    expect(host.querySelector(".bar .grow")?.textContent).toBe("Roadmap");
    expect(panes().map((p) => p.scrollTop)).toEqual([0, 0]);
  });

  it("does not call a new note saved while nothing is written in it", async () => {
    await mount();
    await click(buttons(/^New note$/)[0]);
    const foot = () => host.querySelector(".editor .foot")?.textContent ?? "";
    expect(foot()).toContain("Saves as you type");
    expect(foot()).not.toContain("Saved");
    const field = must(host.querySelector<HTMLTextAreaElement>("textarea.body"));
    await act(async () => { field.value = "Milk"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(foot()).not.toContain("Saves as you type");
    expect(apiMocks.create).not.toHaveBeenCalled();
  });
});

describe("tags and backlinks", () => {
  it("lists tag pills that filter the list", async () => {
    await mount();
    const pills = [...host.querySelectorAll('[aria-label="Filter by tag"] button[aria-pressed]')];
    expect(pills.map((p) => p.textContent)).toEqual(["#home1", "#work1"]);
    expect(host.querySelectorAll(".item").length).toBe(2);
    await click(pills[1]);
    expect(host.querySelector('[aria-label="Filter by tag"] button[aria-pressed="true"]')).toBe(pills[1]);
    expect([...host.querySelectorAll(".item .title")].map((t) => t.textContent)).toEqual(["Plan"]);
    await click(buttons(/Clear filter/)[0]);
    expect(host.querySelectorAll(".item").length).toBe(2);
  });

  it("a [[link]] opens the matching note, which shows what links to it", async () => {
    await mount();
    await click(tab("Preview"));
    const wiki = [...host.querySelectorAll(".md-wiki")];
    expect(wiki.map((w) => [w.textContent, w.classList.contains("missing")])).toEqual([["Roadmap", false], ["Missing Note", true]]);
    await click(wiki[0]);
    expect(host.querySelector(".bar .grow")?.textContent).toBe("Roadmap");
    const nav = must(host.querySelector('nav[aria-label="Linked from"]'));
    expect([...nav.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Plan"]);
    await click(nav.querySelector("button")!);
    expect(host.querySelector(".bar .grow")?.textContent).toBe("Plan");
  });

  it("a [[link]] to a note that does not exist offers to create it", async () => {
    await mount();
    await click(tab("Preview"));
    await click(must(host.querySelector(".md-wiki.missing")));
    expect(document.body.textContent).toContain("Create this note?");
    expect(apiMocks.create).not.toHaveBeenCalled();
    await click(buttons(/^Create note$/)[0]);
    expect(apiMocks.create).toHaveBeenCalledWith("Missing Note\n\n", false, "local:ws_1");
    expect(host.querySelector(".bar .grow")?.textContent).toBe("Missing Note");
    // Recipes by doing: the press is described to the shell as the action it is, with the input that action takes.
    expect(sdk.did).toHaveBeenCalledExactlyOnceWith("notes.create.v1", { text: "Missing Note\n\n" });
  });

  it("describes nothing when Create note is cancelled or the create fails", async () => {
    await mount();
    await click(tab("Preview"));
    await click(host.querySelector(".md-wiki.missing") ?? undefined);
    await click(buttons(/^Cancel$/)[0]);
    apiMocks.create.mockRejectedValueOnce(new Error("Disk full"));
    await click(host.querySelector(".md-wiki.missing") ?? undefined);
    await click(buttons(/^Create note$/)[0]);
    expect(apiMocks.create).toHaveBeenCalledTimes(1);
    expect(sdk.did).not.toHaveBeenCalled();
  });

  it("does not add a delayed linked note to a recipe in the next workspace", async () => {
    const created = { id: "n_old", note: { ...PLAN, id: "n_old", title: "Missing Note", text: "Missing Note\n\n" } };
    let finish!: (value: typeof created) => void;
    apiMocks.create.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    await mount();
    const createLinked = async () => {
      await click(tab("Preview"));
      await click(host.querySelector(".md-wiki.missing") ?? undefined);
      await click(buttons(/^Create note$/)[0]);
    };
    await createLinked();
    expect(apiMocks.create).toHaveBeenCalledExactlyOnceWith("Missing Note\n\n", false, "local:ws_1");
    sdk.context.workspace = "local:ws_2";
    await act(async () => { sdk.listeners.get("context")?.(sdk.context); });
    await tick();
    await act(async () => { finish(created); });
    expect(sdk.did).not.toHaveBeenCalled();
    expect(host.querySelector(".bar .grow")?.textContent).not.toBe("Missing Note");

    await act(async () => { sdk.listeners.get("command")?.({ name: "view.params", args: { noteId: "n_1" } }); });
    await tick();
    await createLinked();
    expect(apiMocks.create).toHaveBeenLastCalledWith("Missing Note\n\n", false, "local:ws_2");
    expect(sdk.did).toHaveBeenCalledExactlyOnceWith("notes.create.v1", { text: "Missing Note\n\n" });
  });

  it("does not show a delayed linked note failure in the next workspace", async () => {
    let refuse!: (error: Error) => void;
    apiMocks.create.mockReturnValueOnce(new Promise((_resolve, reject) => { refuse = reject; }));
    await mount();
    const createLinked = async () => {
      await click(tab("Preview"));
      await click(host.querySelector(".md-wiki.missing") ?? undefined);
      await click(buttons(/^Create note$/)[0]);
    };
    await createLinked();
    expect(apiMocks.create).toHaveBeenCalledExactlyOnceWith("Missing Note\n\n", false, "local:ws_1");

    sdk.context.workspace = "local:ws_2";
    await act(async () => { sdk.listeners.get("context")?.(sdk.context); });
    await tick();
    await act(async () => { refuse(new Error("Old workspace creation failed")); });
    await tick();
    expect(host.textContent).not.toContain("Old workspace creation failed");
    expect(sdk.did).not.toHaveBeenCalled();

    await act(async () => { sdk.listeners.get("command")?.({ name: "view.params", args: { noteId: "n_1" } }); });
    await tick();
    apiMocks.create.mockRejectedValueOnce(new Error("Current workspace creation failed"));
    await createLinked();
    expect(apiMocks.create).toHaveBeenLastCalledWith("Missing Note\n\n", false, "local:ws_2");
    expect(host.textContent).toContain("Current workspace creation failed");
    expect(sdk.did).not.toHaveBeenCalled();
  });

  it("does not create a linked note after Cancel retires its review", async () => {
    await mount();
    await click(tab("Preview"));
    const missingLink = () => host.querySelector(".md-wiki.missing") as HTMLElement;
    await click(missingLink());
    const confirm = buttons(/^Create note$/)[0] as HTMLButtonElement;
    await act(() => { buttons(/^Cancel$/)[0]?.click(); confirm.click(); });
    await tick();
    expect(apiMocks.create).not.toHaveBeenCalled();
    expect(host.querySelector(".bar .grow")?.textContent).toBe("Plan");

    await click(missingLink());
    await act(() => { const create = buttons(/^Create note$/)[0] as HTMLButtonElement; create.click(); create.click(); });
    await tick();
    expect(apiMocks.create).toHaveBeenCalledExactlyOnceWith("Missing Note\n\n", false, "local:ws_1");
    expect(host.querySelector(".bar .grow")?.textContent).toBe("Missing Note");
  });

  it("view params open a tag filter and a mode", async () => {
    sdk.params = { tag: "#Home", mode: "split" };
    await mount();
    expect(host.querySelector('[aria-label="Filter by tag"] button[aria-pressed="true"]')?.textContent).toBe("#home1");
    expect([...host.querySelectorAll(".item .title")].map((t) => t.textContent)).toEqual(["Roadmap"]);
    await act(async () => { sdk.listeners.get("command")!({ name: "view.params", args: { noteId: "n_1" } }); }); await tick();
    expect(host.querySelector("textarea")).toBeTruthy();
    expect(host.querySelector(".md")).toBeTruthy();
  });
});

describe("Trash", () => {
  it("does not call Trash empty when its read failed and retries only that list", async () => {
    sdk.params = {};
    apiMocks.trash.mockRejectedValue(new Error("Fixture Trash unavailable"));
    await mount();
    await click(must(host.querySelector(".trash-open")));
    expect(host.textContent).toContain("Could not open Trash");
    expect(host.textContent).not.toContain("Trash is empty");
    expect(buttons(/^Empty Trash$/)[0]?.disabled).toBe(true);
    const listReads = apiMocks.list.mock.calls.length;
    const trashReads = apiMocks.trash.mock.calls.length;
    apiMocks.trash.mockResolvedValue([GONE]);
    await click(buttons(/^Open Trash again$/)[0]);
    expect(apiMocks.list).toHaveBeenCalledTimes(listReads);
    expect(apiMocks.trash).toHaveBeenCalledTimes(trashReads + 1);
    expect(host.textContent).not.toContain("Could not open Trash");
    expect(host.querySelector(".item .title")?.textContent).toBe("Old idea");
    expect(apiMocks.restore).not.toHaveBeenCalled();
    expect(apiMocks.remove).not.toHaveBeenCalled();
  });

  it("keeps last confirmed Trash rows but blocks Empty Trash after a failed refresh", async () => {
    sdk.params = {};
    apiMocks.trash.mockResolvedValue([GONE]);
    await mount();
    await click(must(host.querySelector(".trash-open")));
    expect(host.querySelector(".item .title")?.textContent).toBe("Old idea");
    expect(buttons(/^Empty Trash$/)[0]?.disabled).toBe(false);
    apiMocks.trash.mockRejectedValueOnce(new Error("Fixture refresh unavailable"));
    await act(() => { window.dispatchEvent(new Event("focus")); }); await tick();
    expect(host.textContent).toContain("Could not open Trash");
    expect(host.querySelector(".item .title")?.textContent).toBe("Old idea");
    expect(buttons(/^Empty Trash$/)[0]?.disabled).toBe(true);
    apiMocks.trash.mockResolvedValue([]);
    await click(buttons(/^Open Trash again$/)[0]);
    expect(host.textContent).toContain("Trash is empty");
    expect(host.textContent).not.toContain("Could not open Trash");
    expect(apiMocks.remove).not.toHaveBeenCalled();
  });

  it.each(["cancel", "switch"] as const)("does not delete a Notes item after %s retires its review", async action => {
    await mount();
    await more();
    await click(buttons(/^Delete note$/)[0]);
    const old = buttons(/^Delete$/)[0] as HTMLButtonElement;
    const leave = (action === "cancel" ? buttons(/^Cancel$/)[0] : [...host.querySelectorAll<HTMLButtonElement>("button.item")].find(b => b.querySelector(".title")?.textContent === "Roadmap")) as HTMLButtonElement;
    await act(() => { leave.click(); old.click(); });
    await tick();
    expect(apiMocks.remove).not.toHaveBeenCalled();
    expect([...host.querySelectorAll(".item .title")].map(t => t.textContent)).toEqual(["Plan", "Roadmap"]);
    await more();
    await click(buttons(/^Delete note$/)[0]);
    await click(buttons(/^Delete$/)[0]);
    expect(apiMocks.remove).toHaveBeenCalledExactlyOnceWith(action === "cancel" ? "n_1" : "n_2", "local:ws_1");
  });

  it("does not start a Notes delete after navigation while the draft is saving", async () => {
    let finish!: (note: Awaited<ReturnType<typeof apiMocks.update>>) => void;
    apiMocks.update.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    await mount();
    const input = host.querySelector("textarea");
    if (!input) throw new Error("Missing Notes editor");
    await act(() => { input.value = `${PLAN_TEXT}\nNew words`; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await more();
    await click(buttons(/^Delete note$/)[0]);
    await act(() => { buttons(/^Delete$/)[0]?.click(); });
    await vi.waitFor(() => expect(apiMocks.update).toHaveBeenCalledTimes(1));
    const road = [...host.querySelectorAll<HTMLButtonElement>("button.item")].find(b => b.querySelector(".title")?.textContent === "Roadmap");
    await click(road);
    await act(async () => { finish({ ...PLAN, text: input.value }); });
    await vi.waitFor(() => expect(host.querySelector(".bar .grow")?.textContent).toBe("Roadmap"));
    expect(apiMocks.remove).not.toHaveBeenCalled();
    expect([...host.querySelectorAll(".item .title")].map(t => t.textContent)).toEqual(["Plan", "Roadmap"]);
    await more();
    await click(buttons(/^Delete note$/)[0]);
    await click(buttons(/^Delete$/)[0]);
    expect(apiMocks.remove).toHaveBeenCalledExactlyOnceWith("n_2", "local:ws_1");
  });

  it.each([false, undefined])("keeps the personal note open when Move to Trash is unconfirmed (%s)", async receipt => {
    apiMocks.remove.mockResolvedValueOnce(receipt);
    await mount();
    const before = host.querySelector("textarea")?.value;
    expect(before).toBe(PLAN_TEXT);
    await more();
    await click(buttons(/^Delete note$/)[0]);
    await click(buttons(/^Delete$/)[0]);
    expect(apiMocks.remove).toHaveBeenCalledExactlyOnceWith("n_1", "local:ws_1");
    expect(host.querySelector("textarea")?.value).toBe(before);
    expect([...host.querySelectorAll(".item .title")].map(t => t.textContent)).toEqual(["Plan", "Roadmap"]);
    expect(host.querySelector(".trash-open")?.textContent).toBe("Trash");
    expect(host.textContent).toContain("Notes could not confirm the move to Trash.");
    expect(sdk.toast).not.toHaveBeenCalled();
    await act(() => { sdk.listeners.get("command")!({ name: "toast.action", args: { action: "Undo" } }); });
    expect(apiMocks.restore).not.toHaveBeenCalled();
    expect(apiMocks.remove).toHaveBeenCalledTimes(1);
  });

  it("delete moves the note to Trash and the toast's Undo restores it", async () => {
    await mount();
    await more();
    await click(buttons(/^Delete note$/)[0]);
    expect(document.body.textContent).toContain("It moves to Trash");
    await click(buttons(/^Delete$/)[0]);
    expect(apiMocks.remove).toHaveBeenCalledWith("n_1", "local:ws_1");
    expect(sdk.toast).toHaveBeenCalledWith("Note moved to Trash", "Undo");
    expect([...host.querySelectorAll(".item .title")].map((t) => t.textContent)).toEqual(["Roadmap"]);
    expect(host.querySelector(".trash-open")?.textContent).toBe("Trash1");

    await act(async () => { sdk.listeners.get("command")!({ name: "toast.action", args: { action: "Undo" } }); }); await tick();
    expect(apiMocks.restore).toHaveBeenCalledWith("n_1", "local:ws_1");
    expect(sdk.toast).toHaveBeenLastCalledWith("Note restored");
    expect(host.querySelectorAll(".item").length).toBe(2);
    expect(host.querySelector(".trash-open")?.textContent).toBe("Trash");
    // a second Undo has nothing left to bring back
    await act(async () => { sdk.listeners.get("command")!({ name: "toast.action", args: { action: "Undo" } }); }); await tick();
    expect(apiMocks.restore).toHaveBeenCalledTimes(1);
  });

  it("does not permanently delete a note restored after the single-note review opened", async () => {
    const { ctx } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "Keep my returned draft" }, ctx);
    await worker["notes.delete.v1"]({ id }, ctx);
    apiMocks.list.mockResolvedValue([]);
    apiMocks.trash.mockResolvedValue((await worker["notes.trash.list.v1"](undefined, ctx)).notes);
    apiMocks.remove.mockImplementationOnce(async (id, expectedWorkspace, permanent, expectedTrashedAt) =>
      (await worker["notes.delete.v1"]({ id, expectedWorkspace, permanent, expectedTrashedAt }, ctx)).deleted);
    sdk.params = { trash: true };
    await mount();
    await click(must(host.querySelector(".item")));
    await click(buttons(/^Delete permanently$/)[0]);
    await worker["notes.restore.v1"]({ id }, ctx);

    await click(buttons(/^Delete permanently$/).pop());
    expect((await worker["notes.list.v1"](undefined, ctx)).notes).toEqual([expect.objectContaining({ id, text: "Keep my returned draft" })]);
    expect(host.textContent).toContain("Confirmed 0 of 1 permanent deletions");
    expect(sdk.toast).not.toHaveBeenCalled();
    apiMocks.trash.mockResolvedValue((await worker["notes.trash.list.v1"](undefined, ctx)).notes);
    await click(buttons(/^Open Trash again$/)[0]);
    expect(apiMocks.remove).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain("Trash is empty");
  });

  it("the Trash view shows deleted notes read-only, with Restore and Delete permanently", async () => {
    apiMocks.trash.mockResolvedValue([GONE]);
    sdk.params = {};
    await mount();
    await click(must(host.querySelector(".trash-open")));
    expect(host.querySelector(".tags")).toBeNull();
    expect([...host.querySelectorAll(".item .title")].map((t) => t.textContent)).toEqual(["Old idea"]);
    await click(must(host.querySelector(".item")));
    expect(host.querySelector("textarea")).toBeNull();
    expect(host.querySelector<HTMLInputElement>('.md input[type="checkbox"]')?.disabled).toBe(true);
    await click(buttons(/^Delete permanently$/)[0]);
    expect(document.body.textContent).toContain("cannot be recovered");
    await click(buttons(/^Delete permanently$/).pop());
    expect(apiMocks.remove).toHaveBeenCalledWith("n_9", "local:ws_1", true, GONE.trashedAt);
    expect(host.textContent).toContain("Trash is empty");
  });

  it.each(["restore", "permanent delete"])("does not resurrect a Trash row from a read that predates %s", async (action) => {
    apiMocks.trash.mockResolvedValue([GONE]);
    sdk.params = {};
    await mount();
    await click(must(host.querySelector(".trash-open")));
    await click(must(host.querySelector(".item")));
    let finish!: (rows: typeof GONE[]) => void;
    const delayed = new Promise<typeof GONE[]>(resolve => { finish = resolve; });
    apiMocks.trash.mockImplementationOnce(() => delayed);
    const reads = apiMocks.trash.mock.calls.length;
    await act(() => { sdk.listeners.get("visibility")!(true); });
    expect(apiMocks.trash).toHaveBeenCalledTimes(reads + 1);
    if (action === "restore") {
      await click(buttons(/^Restore$/)[0]);
      expect(host.querySelector(".trash-open")?.textContent).toBe("Trash");
    } else {
      await click(buttons(/^Delete permanently$/)[0]);
      await click(buttons(/^Delete permanently$/).pop());
      expect(host.textContent).toContain("Trash is empty");
    }
    await act(async () => { finish([GONE]); await delayed; });
    await tick();
    if (action === "restore") expect(host.querySelector(".trash-open")?.textContent).toBe("Trash");
    else expect(host.textContent).toContain("Trash is empty");
    expect(apiMocks.restore).toHaveBeenCalledTimes(action === "restore" ? 1 : 0);
    expect(apiMocks.remove).toHaveBeenCalledTimes(action === "permanent delete" ? 1 : 0);
  });

  it("sends one restore while a double click waits for confirmation", async () => {
    apiMocks.trash.mockResolvedValue([GONE]);
    sdk.params = { trash: true };
    await mount();
    await click(must(host.querySelector(".item")));
    let finish!: (note: typeof PLAN) => void;
    const pending = new Promise<typeof PLAN>(resolve => { finish = resolve; });
    apiMocks.restore.mockImplementationOnce(() => pending);
    const restore = buttons(/^Restore$/)[0];
    await act(() => { restore.click(); restore.click(); });
    const callsWhileWaiting = apiMocks.restore.mock.calls.length;
    await act(async () => { finish({ ...PLAN, id: GONE.id, text: GONE.text }); await pending; });
    await tick();
    expect(callsWhileWaiting).toBe(1);
    expect(sdk.toast.mock.calls.filter(([message]) => message === "Note restored")).toHaveLength(1);
    expect(host.querySelector("textarea")?.value).toBe(GONE.text);
  });

  it("restores the note without opening it after leaving Trash", async () => {
    apiMocks.trash.mockResolvedValue([GONE]);
    sdk.params = { trash: true };
    const restored = { ...PLAN, id: GONE.id, title: GONE.title, text: GONE.text };
    let finish!: (note: typeof PLAN) => void;
    const pending = new Promise<typeof PLAN>(resolve => { finish = resolve; });
    apiMocks.restore.mockImplementationOnce(() => pending);
    await mount();
    await click(host.querySelector(".item") ?? undefined);
    await click(buttons(/^Restore$/)[0]);
    expect(apiMocks.restore).toHaveBeenCalledExactlyOnceWith(GONE.id, "local:ws_1");
    await click(buttons(/^Show all notes$/)[0]);
    apiMocks.list.mockResolvedValue([PLAN, ROAD, restored]);

    await act(async () => { finish(restored); await pending; });
    await tick();
    expect(sdk.toast).toHaveBeenCalledExactlyOnceWith("Note restored");
    expect(host.querySelector("textarea")).toBeNull();
    const opened = [...host.querySelectorAll(".item")].find(row => row.textContent?.includes(GONE.title));
    await click(opened);
    expect(host.querySelector("textarea")?.value).toBe(GONE.text);
  });

  it("restores one exact note through the worker while the reply is held", async () => {
    const { ctx, calls } = fakeCtx();
    const created = await worker["notes.create.v1"]({ text: GONE.text }, ctx);
    await worker["notes.delete.v1"]({ id: created.id }, ctx);
    const before = (await worker["notes.trash.list.v1"](undefined, ctx)).notes;
    const start = calls.length;
    apiMocks.list.mockResolvedValue([]);
    apiMocks.trash.mockResolvedValue(before);
    sdk.params = { trash: true };
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    apiMocks.restore.mockImplementationOnce(async (id, expectedWorkspace) => {
      const result = await worker["notes.restore.v1"]({ id, expectedWorkspace }, ctx);
      await held;
      return result.note;
    });
    await mount();
    await click(must(host.querySelector(".item")));
    const restore = buttons(/^Restore$/)[0];
    await act(() => { restore.click(); restore.click(); });
    await tick();
    expect(apiMocks.restore.mock.calls).toEqual([[created.id, "local:ws_1"]]);
    expect(sdk.toast).not.toHaveBeenCalledWith("Note restored");
    expect((await worker["notes.trash.list.v1"](undefined, ctx)).notes).toEqual([]);
    const writes = calls.slice(start).filter(call => call.op === "setGuarded" && call.args.key === `note:${created.id}`);
    expect(writes).toHaveLength(1);
    const { notes } = await worker["notes.list.v1"](undefined, ctx);
    expect(notes).toEqual([created.note]);

    await act(async () => { release(); await held; });
    await tick();
    expect(sdk.toast).toHaveBeenCalledExactlyOnceWith("Note restored");
    expect(host.querySelector("textarea")?.value).toBe(GONE.text);
  });

  it("lets the user retry a refused restore without retrying automatically", async () => {
    apiMocks.trash.mockResolvedValue([GONE]);
    sdk.params = { trash: true };
    apiMocks.restore.mockRejectedValueOnce(new Error("Could not restore note"));
    await mount();
    await click(must(host.querySelector(".item")));
    await click(buttons(/^Restore$/)[0]);
    expect(apiMocks.restore).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain("Could not restore note");
    expect(sdk.toast).not.toHaveBeenCalledWith("Note restored");

    await click(buttons(/^Restore$/)[0]);
    expect(apiMocks.restore.mock.calls).toEqual([[GONE.id, "local:ws_1"], [GONE.id, "local:ws_1"]]);
    expect(sdk.toast).toHaveBeenCalledWith("Note restored");
  });

  it("lets a second note restore while the first waits, without replacing the editor", async () => {
    const other = { ...GONE, id: "n_8", title: "Other draft", text: "Other draft" };
    apiMocks.trash.mockResolvedValue([GONE, other]);
    sdk.params = { trash: true };
    let finish!: (value: typeof PLAN) => void;
    const pending = new Promise<typeof PLAN>(resolve => { finish = resolve; });
    apiMocks.restore.mockImplementationOnce(() => pending);
    apiMocks.restore.mockResolvedValueOnce({ ...PLAN, ...other });
    await mount();
    const select = (title: string) => [...host.querySelectorAll(".item")].find(row => row.textContent?.includes(title));
    await click(select(GONE.title));
    await click(buttons(/^Restore$/)[0]);
    await click(select(other.title));
    await click(buttons(/^Restore$/)[0]);
    expect(apiMocks.restore.mock.calls).toEqual([[GONE.id, "local:ws_1"], [other.id, "local:ws_1"]]);
    expect(host.querySelector("textarea")?.value).toBe(other.text);

    await act(async () => { finish({ ...PLAN, ...GONE }); await pending; });
    await tick();
    expect(host.querySelector("textarea")?.value).toBe(other.text);
    expect(host.querySelector(".trash-open")?.textContent).toBe("Trash");
  });

  it.each(["Empty Trash", "Delete permanently"])("ignores stale %s confirmation after Cancel", async (action) => {
    apiMocks.trash.mockResolvedValue([GONE]);
    sdk.params = { trash: true };
    await mount();
    if (action === "Delete permanently") await click(host.querySelector(".item") ?? undefined);
    const open = () => buttons(new RegExp(`^${action}$`))[0];
    await click(open());
    const dialog = document.querySelector('[role="dialog"]');
    const cancel = [...(dialog?.querySelectorAll("button") ?? [])].find(button => button.textContent?.trim() === "Cancel");
    const confirm = [...(dialog?.querySelectorAll("button") ?? [])].find(button => button.textContent?.trim() === action);
    if (!cancel || !confirm) throw new Error("Trash confirmation missing");
    await act(() => { cancel.click(); confirm.click(); confirm.click(); });
    expect(apiMocks.remove).not.toHaveBeenCalled();
    expect(sdk.toast).not.toHaveBeenCalledWith(expect.stringContaining("deleted permanently"));
    await click(open());
    await click(buttons(new RegExp(`^${action}$`)).pop());
    expect(apiMocks.remove).toHaveBeenCalledExactlyOnceWith(GONE.id, "local:ws_1", true, GONE.trashedAt);
  });

  it("requires a fresh Empty Trash review if another note arrives before confirmation", async () => {
    const newer = { ...GONE, id: "n_8", title: "Another deleted note", text: "Another deleted note", trashedAt: 2_000 };
    apiMocks.trash.mockResolvedValue([GONE]);
    sdk.params = { trash: true };
    await mount();
    const dialog = () => document.querySelector('[role="dialog"]');
    await click(buttons(/^Empty Trash$/)[0]);
    expect(dialog()?.textContent).toContain("1 note");

    apiMocks.trash.mockResolvedValue([newer, GONE]);
    await act(() => { window.dispatchEvent(new Event("focus")); }); await tick();
    expect(host.querySelectorAll(".item")).toHaveLength(2);
    expect(dialog()?.textContent).toContain("1 note");
    await click(buttons(/^Empty Trash$/).pop());
    expect(apiMocks.remove).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Trash changed. Review the updated list before emptying it.");

    await click(buttons(/^Empty Trash$/)[0]);
    expect(dialog()?.textContent).toContain("2 notes");
    await click(buttons(/^Empty Trash$/).pop());
    expect(apiMocks.remove.mock.calls).toEqual([
      [newer.id, "local:ws_1", true, newer.trashedAt], [GONE.id, "local:ws_1", true, GONE.trashedAt],
    ]);
    expect(sdk.toast).toHaveBeenLastCalledWith("2 notes deleted permanently");
  });

  it("stops Empty Trash at an unconfirmed delete and rechecks without removing anything else", async () => {
    const second = { ...GONE, id: "n_8", title: "Unconfirmed note" };
    const third = { ...GONE, id: "n_7", title: "Unattempted note" };
    apiMocks.trash.mockResolvedValue([GONE, second, third]);
    apiMocks.remove.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    sdk.params = { trash: true };
    await mount();
    await click(buttons(/^Empty Trash$/)[0]);
    await click(buttons(/^Empty Trash$/).pop());
    expect(apiMocks.remove.mock.calls).toEqual([[GONE.id, "local:ws_1", true, GONE.trashedAt], [second.id, "local:ws_1", true, second.trashedAt]]);
    expect([...host.querySelectorAll(".item .title")].map(row => row.textContent)).toEqual(["Unconfirmed note", "Unattempted note"]);
    expect(host.textContent).toContain("Confirmed 1 of 3 permanent deletions");
    expect(buttons(/^Empty Trash$/)[0]?.disabled).toBe(true);
    expect(sdk.toast).not.toHaveBeenCalled();

    apiMocks.trash.mockResolvedValue([third]);
    await click(buttons(/^Open Trash again$/)[0]);
    expect(apiMocks.remove).toHaveBeenCalledTimes(2);
    expect(host.querySelector(".item .title")?.textContent).toBe("Unattempted note");
    expect(host.textContent).not.toContain("Confirmed 1 of 3");
    expect(buttons(/^Empty Trash$/)[0]?.disabled).toBe(false);
  });

  it("restores from Trash, and Empty Trash deletes everything in it for good", async () => {
    apiMocks.trash.mockResolvedValue([GONE, { ...GONE, id: "n_8", title: "Older", text: "Older" }]);
    sdk.params = { trash: true };
    await mount();
    expect(host.querySelectorAll(".item").length).toBe(2);
    await click(must(host.querySelector(".item")));
    await click(buttons(/^Restore$/)[0]);
    expect(apiMocks.restore).toHaveBeenCalledWith("n_9", "local:ws_1");
    expect(host.querySelector("textarea")).toBeTruthy();
    apiMocks.trash.mockResolvedValue([{ ...GONE, id: "n_8", title: "Older", text: "Older" }]);
    await click(must(host.querySelector(".trash-open")));
    await click(buttons(/^Empty Trash$/)[0]);
    await click(buttons(/^Empty Trash$/).pop());
    expect(apiMocks.remove).toHaveBeenCalledWith("n_8", "local:ws_1", true, GONE.trashedAt);
    expect(sdk.toast).toHaveBeenLastCalledWith("1 note deleted permanently");
  });
});

it("lets a keyboard user read past the first 240 characters before choosing a conflict version", async () => {
  const { ConflictBanner } = await import("../src/ConflictBanner");
  const fixture = document.createElement("div");
  document.body.append(fixture);
  const text = `${"Text before the decision.\n".repeat(20)}Important edit at the end.`;
  const onChoose = vi.fn();
  try {
    await act(async () => render(<ConflictBanner conflict={{ id: "n1", sentence: "Versions conflict", theirs: text, deleted: false }} onChoose={onChoose} />, fixture));
    const quote = fixture.querySelector<HTMLElement>('.conflict-theirs');
    expect(quote?.textContent).toBe(`Their version: ${text}`);
    expect(quote?.tabIndex).toBe(0);
    expect(onChoose).not.toHaveBeenCalled();
  } finally {
    render(null, fixture);
    fixture.remove();
  }
});
