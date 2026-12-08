// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const PLAN_TEXT = "Plan\n#work stuff\n\n## Tasks\n- [ ] one\n- [ ] one\n- [x] done\n\nSee [[Roadmap]] and [[Missing Note]]\n\n[ok](https://example.com) [bad](javascript:alert(1))\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n> quote\n\n```js\nconst a = `x`;\n```";
const PLAN = { id: "n_1", text: PLAN_TEXT, title: "Plan", pinned: false, createdAt: 1, updatedAt: 3_000 };
const ROAD = { id: "n_2", text: "Roadmap\nback to [[Plan]] #home", title: "Roadmap", pinned: false, createdAt: 1, updatedAt: 2_000 };
const GONE = { id: "n_9", text: "Old idea\n- [ ] never", title: "Old idea", pinned: false, createdAt: 1, updatedAt: 1_000, trashedAt: 1_500 };

const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as any[]),
  search: vi.fn(async () => []),
  create: vi.fn(async (text: string) => ({ id: "n_new", note: { id: "n_new", text, title: text.trim(), pinned: false, createdAt: 9, updatedAt: 9 } })),
  update: vi.fn(async (id: string, patch: { text?: string }) => ({ id, text: patch.text ?? "", title: "Plan", pinned: false, createdAt: 1, updatedAt: 4_000 })),
  remove: vi.fn(async (_id: string, _ws?: string, _permanent?: boolean) => true),
  restore: vi.fn(async (id: string, _ws?: string) => ({ id, text: "Plan\nrestored", title: "Plan", pinned: false, createdAt: 1, updatedAt: 3_000 })),
  trash: vi.fn(async () => [] as any[]),
  revisions: vi.fn(async () => [] as any[]),
  restoreRevision: vi.fn(),
}));
const sdk = vi.hoisted(() => ({ listeners: new Map<string, (a: any) => void>(), toast: vi.fn(), params: { noteId: "n_1" } as Record<string, unknown> }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { get params() { return sdk.params; }, slot: "pane" },
    on: (name: string, cb: (a: any) => void) => { sdk.listeners.set(name, cb); return () => {}; }, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: sdk.toast, openView: vi.fn() },
  },
}));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as any;
const host = document.createElement("div");
document.body.append(host);
beforeEach(() => {
  vi.clearAllMocks(); sdk.listeners.clear(); sdk.params = { noteId: "n_1" };
  apiMocks.list.mockResolvedValue([PLAN, ROAD]); apiMocks.trash.mockResolvedValue([]);
});
afterEach(() => render(null, host));
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const buttons = (re: RegExp) => [...document.querySelectorAll("button")].filter((b) => re.test((b.textContent ?? "").trim()) || re.test(b.getAttribute("aria-label") ?? "")) as HTMLButtonElement[];
const click = async (el: Element | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await tick(); };
const mount = async () => { await act(async () => { render(<App />, host); }); await tick(); };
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
    const md = host.querySelector(".md")!;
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
    expect(apiMocks.update).toHaveBeenCalledWith("n_1", { text: lines.join("\n") }, "local:ws_1");
    expect(boxes().map((b) => b.checked)).toEqual([false, true, true]);
    await click(boxes()[2]);
    lines[6] = "- [ ] done";
    expect(apiMocks.update).toHaveBeenLastCalledWith("n_1", { text: lines.join("\n") }, "local:ws_1");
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
    const nav = host.querySelector('nav[aria-label="Linked from"]')!;
    expect([...nav.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Plan"]);
    await click(nav.querySelector("button")!);
    expect(host.querySelector(".bar .grow")?.textContent).toBe("Plan");
  });

  it("a [[link]] to a note that does not exist offers to create it", async () => {
    await mount();
    await click(tab("Preview"));
    await click(host.querySelector(".md-wiki.missing")!);
    expect(document.body.textContent).toContain("Create this note?");
    expect(apiMocks.create).not.toHaveBeenCalled();
    await click(buttons(/^Create note$/)[0]);
    expect(apiMocks.create).toHaveBeenCalledWith("Missing Note\n\n", false, "local:ws_1");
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
  it("delete moves the note to Trash and the toast's Undo restores it", async () => {
    await mount();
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

  it("the Trash view shows deleted notes read-only, with Restore and Delete permanently", async () => {
    apiMocks.trash.mockResolvedValue([GONE]);
    sdk.params = {};
    await mount();
    await click(host.querySelector(".trash-open")!);
    expect(host.querySelector(".tags")).toBeNull();
    expect([...host.querySelectorAll(".item .title")].map((t) => t.textContent)).toEqual(["Old idea"]);
    await click(host.querySelector(".item")!);
    expect(host.querySelector("textarea")).toBeNull();
    expect(host.querySelector<HTMLInputElement>('.md input[type="checkbox"]')?.disabled).toBe(true);
    await click(buttons(/^Delete permanently$/)[0]);
    expect(document.body.textContent).toContain("cannot be recovered");
    await click(buttons(/^Delete permanently$/).pop());
    expect(apiMocks.remove).toHaveBeenCalledWith("n_9", "local:ws_1", true);
    expect(host.textContent).toContain("Trash is empty");
  });

  it.each(["restore", "permanent delete"])("does not resurrect a Trash row from a read that predates %s", async (action) => {
    apiMocks.trash.mockResolvedValue([GONE]);
    sdk.params = {};
    await mount();
    await click(host.querySelector(".trash-open")!);
    await click(host.querySelector(".item")!);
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

  it("restores from Trash, and Empty Trash deletes everything in it for good", async () => {
    apiMocks.trash.mockResolvedValue([GONE, { ...GONE, id: "n_8", title: "Older", text: "Older" }]);
    sdk.params = { trash: true };
    await mount();
    expect(host.querySelectorAll(".item").length).toBe(2);
    await click(host.querySelector(".item")!);
    await click(buttons(/^Restore$/)[0]);
    expect(apiMocks.restore).toHaveBeenCalledWith("n_9", "local:ws_1");
    expect(host.querySelector("textarea")).toBeTruthy();
    await click(host.querySelector(".trash-open")!);
    apiMocks.trash.mockResolvedValue([{ ...GONE, id: "n_8", title: "Older", text: "Older" }]);
    await click(buttons(/^Empty Trash$/)[0]);
    await click(buttons(/^Empty Trash$/).pop());
    expect(apiMocks.remove).toHaveBeenCalledWith("n_8", "local:ws_1", true);
    expect(sdk.toast).toHaveBeenLastCalledWith("Trash emptied");
  });
});
