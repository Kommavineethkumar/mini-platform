// @vitest-environment happy-dom
// What is new here (Labs), as a person meets it: the view runs against the real worker on a fake disk, with Files' own storage.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { pack, type Fact } from "../src/newhere/model";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { menuItem, moreAction, openMore, press } from "./menus";

const disk = vi.hoisted(() => ({ fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx> }));
const sdk = vi.hoisted(() => ({ saved: new Map<string, unknown>(), changed: new Set<(changes: unknown[]) => void>(), settings: {} as Record<string, unknown>, context: { workspace: "fixture" }, listeners: new Map<string, Set<(value: unknown) => void>>(), reads: 0 }));
vi.mock("@mini/sdk", () => {
  const rel = (path: string) => path.replace(/^\$\{workspace\}\/?/, "");
  return { mini: {
    get context() { return sdk.context; },
    get settings() { return sdk.settings; },
    view: { params: {}, slot: "full-page" },
    on: (event: string, fn: (value: unknown) => void) => { const all = sdk.listeners.get(event) ?? new Set(); sdk.listeners.set(event, all.add(fn)); return () => { all.delete(fn); }; },
    handle: () => () => {},
    typed: () => ({ call: async (name: keyof typeof worker, input: never) => (worker[name] as (i: unknown, c: unknown) => unknown)(input, disk.fake.ctx) }),
    fs: { watch: async (_: string, fn: (changes: unknown[]) => void) => { sdk.changed.add(fn); return () => { sdk.changed.delete(fn); }; },
      stat: async (path: string) => { const f = disk.fake.files.get(rel(path)); return f ? { exists: true, kind: "file", size: new TextEncoder().encode(f.content).length, mtime: f.mtime } : { exists: [...disk.fake.files.keys()].some((k) => k.startsWith(`${rel(path)}/`)), kind: "dir", size: 0 }; } },
    intents: { send: async () => ({ ok: true }) },
    ui: { openView: () => {}, setTitle: () => {}, toast: () => {}, toastError: () => {} },
    kv: {
      get: async (key: string, workspace?: string) => sdk.saved.get(`${workspace}:${key}`),
      set: async (key: string, value: unknown, workspace?: string) => { sdk.saved.set(`${workspace}:${key}`, structuredClone(value)); },
      delete: async (key: string, workspace?: string) => { sdk.saved.delete(`${workspace}:${key}`); },
      getPrefix: async (prefix = "", _limit?: number, workspace?: string) => { if (prefix.startsWith("files:newhere")) sdk.reads++; return [...sdk.saved].filter(([k]) => k.startsWith(`${workspace}:${prefix}`)).map(([k, value]) => ({ key: k.slice(`${workspace}:`.length), value })); },
    },
  } };
});
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const root = document.body.appendChild(document.createElement("div")), DAY = 86_400_000;
afterEach(async () => { await act(() => render(null, root)); await new Promise((done) => setTimeout(done, 10)); sdk.saved.clear(); sdk.settings = {}; sdk.reads = 0; sdk.changed.clear(); });
const settle = async (ms = 0) => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((done) => setTimeout(done, ms / 6)); }); };

/** Files on disk: text, and how many days ago each changed. */
type Tree = Record<string, [text: string, ago: number]>;
const NOW_TREE: Tree = {
  "Clients/North bakery.md": ["The wall needs two days", 0.01], "Clients/Letter.md": ["Dear Ines", 40], "Clients/Sign.pdf": ["%PDF brass letters", 30],
  "Invoice 2041.pdf": ["%PDF 310", 0.02], "Plan.md": ["Paint on Monday, then the sign", 0.02], "Photo of the wall.jpg": ["jpeg bytes", 20], "Same.txt": ["same", 50],
};
const secAgo = (ago: number) => Math.floor((Date.now() - ago * DAY) / 1000);
const fact = ([text, ago]: [string, number]): Fact => ({ size: text.length, sec: secAgo(ago) });
/** What Files had noted of these folders, some days ago. */
function noted(folders: Record<string, Record<string, Fact>>, ago = 2) {
  sdk.saved.set("fixture:files:newhere:0", { v: 1, folders: Object.fromEntries(Object.entries(folders).map(([path, items]) => [path, { at: Date.now() - ago * DAY, first: Date.now() - 30 * DAY, items: pack(new Map(Object.entries(items))) }])) });
}
const dir: Fact = { size: 0, sec: 0, dir: true }, was = (text: string, ago: number) => fact([text, ago]);
const usual = () => noted({
  "": { Clients: dir, "Plan.md": was("Paint", 9), "IMG_2041.jpg": was("jpeg bytes", 20), "Same.txt": was("same", 50), "Old quote.docx": was("quote", 60) },
  Clients: { "Letter.md": was("Dear Ines", 40), "Sign.pdf": was("%PDF brass letters", 30) },
});
async function mount(tree: Tree = NOW_TREE, settings: Record<string, unknown> = { labsNewHere: true, labsFolderNote: false }) {
  sdk.settings = settings;
  disk.fake = fakeCtx(Object.fromEntries(Object.entries(tree).map(([p, [text]]) => [p, text])));
  for (const [p, [, ago]] of Object.entries(tree)) { const f = disk.fake.files.get(p); if (f) f.mtime = secAgo(ago) * 1000; }
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('[role="listbox"][aria-label="Files and folders"]')).not.toBeNull());
  await settle(60);
}
const rows = () => [...root.querySelectorAll<HTMLElement>('[aria-label="Files and folders"] .file-row')];
const row = (name: string) => { const r = rows().find((x) => x.querySelector(".file-name")?.textContent === name); if (!r) throw new Error(`no row ${name}`); return r; };
const marks = () => Object.fromEntries(rows().filter((r) => r.querySelector(".fresh-dot")).map((r) => [r.querySelector(".file-name")?.textContent, r.querySelector(".sr-only")?.textContent?.replace(/^, /, "")]));
const strip = () => root.querySelector(".fresh-strip p")?.textContent?.trim().replace(/\u00a0/g, " ");
const page = () => root.querySelector<HTMLElement>('section[aria-label="What is new here"]');
const title = () => page()?.querySelector("h2")?.textContent;
const button = (text: string, scope: ParentNode | null = page()) => [...(scope?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text) ?? null;
const listed = () => [...(page()?.querySelectorAll(".finder-head-row, .fresh-row") ?? [])].map((r) => r.classList.contains("finder-head-row") ? r.querySelector("span")?.textContent : `${r.querySelector(".finder-name")?.textContent}: ${r.querySelector(".fresh-what")?.textContent}`);
/** The marks, once they are these: folders inside are looked into a moment after the list. */
const marked = (want: Record<string, string>) => vi.waitFor(async () => { await settle(); expect(marks()).toEqual(want); }, { timeout: 5000 });
const openPage = async () => { await openMore(root); if (!menuItem("What is new here…")) await press(menuItem("More…")); await press(menuItem("What is new here…")); await vi.waitFor(() => expect(page()).not.toBeNull()); await vi.waitFor(async () => { await settle(); expect(page()?.querySelector(".finder-foot button")?.textContent).not.toBe("Stop"); }, { timeout: 5000 }); await settle(60); };
const again = async () => { await act(() => { for (const fn of sdk.changed) fn([]); }); await settle(700); };

it("switch off: nothing is read, shown or told", async () => {
  usual();
  await mount(NOW_TREE, {});
  expect(marks()).toEqual({}); expect(strip()).toBeUndefined(); expect(sdk.reads).toBe(0);
  await openMore(root); if (menuItem("More…")) await press(menuItem("More…"));
  expect(menuItem("What is new here…")).toBeNull();
});

it("marks what came in or changed since the last look, folders inside too, and one line says it", async () => {
  usual();
  await mount();
  await marked({ Clients: "Holds 1 file that is new to you", "Invoice 2041.pdf": "New since you last looked", "Plan.md": "Changed since you last looked", "Photo of the wall.jpg": "Likely renamed since you last looked" });
  expect(strip()).toMatch(/^Since \w+: 2 new, 1 changed, 1 renamed or moved, 1 gone$/);
  expect(row("Plan.md").title).toContain("Changed since you last looked");
});

it("the first time nothing is new: from now on", async () => {
  await mount();
  expect(marks()).toEqual({}); expect(strip()).toBeUndefined();
  await openPage();
  expect(title()).toBe("From now on"); expect(page()?.textContent).toContain("and the 1 folder inside it");
  await press(button("Show files from this week"));
  await settle(60);
  expect(listed().filter((x) => x?.includes(":")).length).toBeGreaterThan(0); expect(title()).toMatch(/new or changed this week$/);
});

it("the page: a sentence, by day, with what happened; one kind; and back to the list", async () => {
  usual();
  await mount();
  await openPage();
  expect(title()).toMatch(/^2 files came in since \w+, 1 changed, 1 was renamed or moved and 1 is gone$/);
  const all = listed();
  expect(all[0]).toMatch(/^(Today|Yesterday)$/);
  expect(all).toEqual(expect.arrayContaining(["Invoice 2041.pdf: Added", "North bakery.md: Added", "Plan.md: Changed, 25 B larger", "Photo of the wall.jpg: Likely renamed, was IMG_2041.jpg", "Old quote.docx: Gone"]));
  expect(all.some((x) => x?.startsWith("Same.txt"))).toBe(false);
  await press([...(page()?.querySelectorAll<HTMLButtonElement>(".finder-chips button") ?? [])].find((b) => b.textContent?.startsWith("Gone")));
  expect(listed().filter((x) => x?.includes(":"))).toEqual(["Old quote.docx: Gone"]);
  await act(() => { page()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(page()).toBeNull();
});

it("opens a file with the page still there, and marks all as seen", async () => {
  usual();
  await mount();
  await openPage();
  await press([...(page()?.querySelectorAll<HTMLElement>(".fresh-row") ?? [])].find((r) => r.textContent?.includes("Plan.md")));
  await settle(120);
  expect(root.querySelector(".preview-title h2")?.textContent).toBe("Plan.md");
  expect(listed().some((x) => x?.startsWith("Plan.md"))).toBe(true); expect(button("Show in its folder")).not.toBeNull();
  await press(button("Mark all as seen"));
  await settle(60);
  expect(title()).toMatch(/^Nothing is new since /); expect(document.activeElement).toBe(page()?.querySelector("h2"));
  await press(button("Close and show the files"));
  await settle(60);
  expect(marks()).toEqual({}); expect(strip()).toBeUndefined();
  // It can still be looked back on.
  await openPage(); await press(button("Look back over this week")); await settle(60);
  expect(listed()).toEqual(expect.arrayContaining(["Old quote.docx: Gone"]));
});

it("one that is gone: looked for in Files' Trash, and said when it is not there", async () => {
  usual();
  await mount();
  await openPage();
  await press([...(page()?.querySelectorAll<HTMLElement>(".fresh-row") ?? [])].find((r) => r.textContent?.includes("Old quote")));
  await press(button("Look in Trash")); await settle(60);
  expect(page()?.textContent).toContain("It is not in Files’ Trash");
});

it("the person's own work is not new to them", async () => {
  noted({ "": { "Same.txt": was("same", 50), "b.md": was("bee", 50) } }, 0.001);
  await mount({ "Same.txt": ["same", 50], "b.md": ["bee", 50] });
  await press(await moreAction(root, "Rename file")); // the file Files opened by itself
  const field = document.querySelector<HTMLInputElement>('input[aria-label="Name"]');
  await act(() => { if (field) { field.value = "Better name.txt"; field.dispatchEvent(new Event("input", { bubbles: true })); } });
  await press([...document.querySelectorAll<HTMLButtonElement>(".btn.primary")].find((b) => b.textContent === "Rename"));
  await settle(700);
  expect(rows().map((r) => r.querySelector(".file-name")?.textContent)).toContain("Better name.txt");
  expect(marks()).toEqual({}); expect(strip()).toBeUndefined();
  // What another program leaves there is.
  disk.fake.files.set("From Ines.pdf", { content: "%PDF", kind: "file", mtime: Date.now() });
  await again();
  await marked({ "From Ines.pdf": "New since you last looked" });
});

it("the marks stay while the folder is on screen, and go once it was seen and left", async () => {
  usual();
  await mount();
  await settle(1700);
  expect(Object.keys(marks())).toContain("Invoice 2041.pdf");
  await press(row("Clients")); await settle(200);
  expect(Object.keys(marks())).toEqual(["North bakery.md"]);
  await press(button("Go to parent folder", root)); await settle(100);
  // Clients was only passed through, so what is in it is still new.
  await marked({ Clients: "Holds 1 file that is new to you" });
});

it("only passed through: nothing is marked as seen, but a file that was opened is", async () => {
  usual();
  await mount();
  await press(row("Plan.md")); await settle(100);
  expect(Object.keys(marks())).not.toContain("Plan.md");
  await press(row("Clients")); await settle(100);
  await press(button("Go to parent folder", root)); await settle(100);
  expect(Object.keys(marks())).toContain("Invoice 2041.pdf");
});

it("the switch turned on and off while Files is open", async () => {
  usual();
  await mount(NOW_TREE, {});
  const flip = async (value: boolean) => { sdk.settings = { labsNewHere: value }; await act(() => { for (const fn of sdk.listeners.get("settings") ?? []) fn(sdk.settings); }); await settle(100); };
  await flip(true); await vi.waitFor(async () => { await settle(); expect(Object.keys(marks())).toContain("Invoice 2041.pdf"); }, { timeout: 5000 });
  await openPage(); await flip(false);
  expect(page()).toBeNull(); expect(marks()).toEqual({});
});

it("does not reuse an older inside-folder count after the switch is turned on again", async () => {
  usual();
  await mount();
  await marked({ Clients: "Holds 1 file that is new to you", "Invoice 2041.pdf": "New since you last looked", "Plan.md": "Changed since you last looked", "Photo of the wall.jpg": "Likely renamed since you last looked" });
  const flip = async (value: boolean) => { sdk.settings = { labsNewHere: value }; await act(() => { for (const fn of sdk.listeners.get("settings") ?? []) fn(sdk.settings); }); await settle(100); };
  await flip(false);
  expect(marks()).toEqual({});

  // Everything below is the fixture's in-memory disk. A new visit waits for its own reading.
  disk.fake.files.delete("Clients/North bakery.md");
  disk.fake.files.set("Clients/A new label.md", { kind: "file", content: "Two fresh lines", mtime: Date.now() });
  disk.fake.files.set("Clients/Another label.md", { kind: "file", content: "Another fictional file", mtime: Date.now() });
  const cap = disk.fake.ctx.cap.bind(disk.fake.ctx);
  let reads = 0, release!: () => void;
  const pending = new Promise<void>((done) => { release = done; });
  disk.fake.ctx.cap = async <T,>(capability: string, op: string, args?: unknown): Promise<T> => {
    if (capability === "host.fs" && op === "list" && (args as { path?: string } | undefined)?.path === `\${workspace}/Clients`) { reads++; await pending; }
    return cap<T>(capability, op, args);
  };
  try {
    await flip(true);
    // The new Keep and the root listing are ready. The new inside-folder list is deliberately still unavailable.
    await vi.waitFor(() => expect(marks()["Invoice 2041.pdf"]).toBe("New since you last looked"), { timeout: 5000 });
    await vi.waitFor(() => expect(reads).toBeGreaterThan(0), { timeout: 5000 });
    expect(marks().Clients).toBeUndefined();
  } finally {
    release();
  }
  await vi.waitFor(async () => { await settle(); expect(marks().Clients).toBe("Holds 2 files that are new to you"); }, { timeout: 6000 });
}, 15_000);

it("mark all as seen, pressed over the list before the folders inside were looked into", async () => {
  usual();
  await mount();
  await vi.waitFor(() => expect(strip()).toBeDefined());
  await press(button("Mark all as seen", root.querySelector(".fresh-strip")));
  await settle(900);
  expect(marks()).toEqual({}); expect(strip()).toBeUndefined();
});
