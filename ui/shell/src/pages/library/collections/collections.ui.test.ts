// @vitest-environment happy-dom
// Collections in the Library, end to end over a pretend host: the shelf, a collection's page, adding its apps with one yes (one of them
// fails and is tried again), and the person's own collections.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ContextsTree } from "@mini/types";
import { HostError, api } from "../../../api/client";
import { COLLECTIONS_KEY, type MyCollection } from "../../../state/collectionsModel";
import { resetCollectionsForTests } from "../../../state/collections";
import { apps, contexts, toasts } from "../../../state/store";
import { runCollectionCommand, collectionPaletteCommands } from "../../../frame/collectionCommands";
import { useLibraryEnv } from "../../tests/library.fixture";
import { LibraryPage } from "../index";
import type { RichEntry } from "../logic";
import { collectionForm } from "./acts";

const env = useLibraryEnv();
const text = () => document.body.textContent ?? "";
const settle = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); });
const button = (name: string, from: ParentNode = document.body) => {
  const all = [...from.querySelectorAll<HTMLElement>("button, [role=menuitem]")];
  const b = all.find((x) => (x.getAttribute("aria-label") ?? x.textContent?.trim()) === name) ?? all.find((x) => x.textContent?.trim() === name);
  if (!b) throw new Error(`no “${name}” in: ${all.map((x) => x.getAttribute("aria-label") ?? x.textContent).join(" | ")}`);
  return b;
};
const press = async (name: string, from?: ParentNode) => { await act(async () => { button(name, from).click(); }); await settle(); };
const type = async (el: Element | null, value: string) => { await act(async () => { const i = el as HTMLInputElement; i.value = value; i.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };

const ask = (id: string) => ({ id, reason: `for ${id}` });
const entry = (name: string, asks: string[] = ["storage.kv"], x: object = {}): RichEntry => ({
  packageId: `dev.mini.${name.toLowerCase()}`, version: "1.0.0", name, publisher: "Mini", description: `${name} does one thing`, category: "productivity", scopeKind: "public",
  availability: "available", installed: false, updateAvailable: false, source: "local", capabilities: asks.map(ask), ...x,
} as unknown as RichEntry);
const app = (name: string) => ({ id: `dev.mini.${name.toLowerCase()}`, source: "local", enabled: true, scope: { kind: "user" }, version: "1.0.0", sha256: "a".repeat(64), installedAt: 1, dir: "/x", required: false,
  manifest: { schema: "mini.app/v1", id: `dev.mini.${name.toLowerCase()}`, version: "1.0.0", entry: { ui: "index.html" }, name, publisher: { id: "mini", name: "Mini" }, views: [{ id: "main", title: name, slots: ["pane"] }], actions: [], capabilities: [] } });
const tree = { active: { workspace: "w" }, local: [{ id: "w", name: "Home", projects: [] }], accounts: [] } as unknown as ContextsTree;

let settings: Record<string, unknown>, catalog: RichEntry[], params: Record<string, unknown>;
const navigate = vi.fn((_: string, to?: Record<string, unknown>) => { params = to ?? {}; draw(); });
const draw = () => render(h(LibraryPage, { params, navigate, openApp: vi.fn(), toast: vi.fn() }), env.root);
const open = async (to: Record<string, unknown> = {}) => { params = to; await act(async () => draw()); await settle(); };
const mine = () => (settings[COLLECTIONS_KEY] as { items: MyCollection[] } | undefined)?.items ?? [];

beforeEach(() => {
  resetCollectionsForTests(); collectionForm.value = null; settings = {}; navigate.mockClear();
  catalog = [entry("Notes", ["storage.kv", "schedule"]), entry("Reader", ["host.fs"]), entry("Flashcards"), entry("Focus", ["schedule"]), entry("Spending")];
  apps.value = [app("Spending")] as never; contexts.value = tree;
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  vi.spyOn(api, "contexts").mockResolvedValue(tree);
  vi.spyOn(api, "catalogWithStatus").mockImplementation(async () => ({ entries: catalog.map((e) => ({ ...e, installed: apps.peek().some((a) => a.id === e.packageId) })), uncheckedUpdates: [] }) as never);
  vi.spyOn(api, "apps").mockImplementation(async () => apps.peek() as never);
  vi.spyOn(api, "coreSettings").mockImplementation(async () => settings);
  vi.spyOn(api, "saveCoreSettings").mockImplementation(async (s) => { settings = { ...settings, ...JSON.parse(JSON.stringify(s)) }; return settings; });
});

describe("the shelf", () => {
  it("shows a ready-made collection when two of its apps are here, folds, and is found by a search", async () => {
    await open();
    const names = () => [...env.root.querySelectorAll(".col-tile b")].map((b) => b.textContent);
    // Money in order has only Spending here, so it is not shown.
    expect(names()).toEqual(["Study", "Write and think"]);
    await press("Collections", env.root.querySelector(".col-shelf") as HTMLElement);
    expect(names()).toEqual([]);
    await type(env.root.querySelector("input[type=search]"), "stud");
    expect(names()).toEqual(["Study"]);
  });
});

describe("a collection's page", () => {
  it("adds its apps with one yes: every permission is on the screen, one failure stops nothing, and it can be tried again", async () => {
    const reviews: Record<string, string[]> = { "dev.mini.notes": ["storage.kv", "schedule"], "dev.mini.reader": ["host.fs"], "dev.mini.focus": ["schedule"] };
    let n = 0, readerFails = true;
    const put = (id: string) => { const e = catalog.find((x) => x.packageId === id) as RichEntry; apps.value = [...apps.peek(), app(e.name)] as never; return { status: "installed", app: app(e.name) }; };
    const install = vi.spyOn(api, "install").mockImplementation(async (source) => {
      const id = (source as { packageId: string }).packageId, caps = reviews[id];
      if (!caps) return put(id) as never;
      return { status: "review", review: { reviewId: `${id}#${++n}`, app: { id, name: id.split(".")[2], version: "1.0.0", publisher: "Mini" }, scope: { kind: "user" }, capabilities: caps.map((c) => ({ ...ask(c), autoGranted: c === "storage.kv" })) } } as never;
    });
    const confirm = vi.spyOn(api, "confirmInstall").mockImplementation(async (rid) => {
      const id = rid.split("#")[0] as string;
      if (id === "dev.mini.reader" && readerFails) throw new HostError(403, { code: "denied_by_rule", message: "Your organisation does not allow Reader." } as never);
      return put(id) as never;
    });
    await open({ collection: "study" });
    expect(document.activeElement?.textContent).toBe("Study");
    expect(text()).toContain("Start a focus block together with a review.");
    expect(text()).not.toContain("A habit can tick itself"); // Habits is not in this catalogue
    await press("Add 4 apps");
    expect(text()).toContain("What they can reach together");
    expect(confirm).not.toHaveBeenCalled();
    expect(install.mock.calls.map(([s]) => (s as { packageId: string }).packageId).sort()).toEqual(["dev.mini.focus", "dev.mini.notes", "dev.mini.reader"]); // Flashcards asks for nothing: it waits for the yes too
    const asks = [...document.querySelectorAll(".col-g-apps > li")].map((l) => l.querySelector(".col-b")?.textContent);
    expect(asks.sort()).toEqual(["Focus", "Notes", "Reader"]);
    // Focus may not use the schedule.
    const focus = [...document.querySelectorAll(".col-g-apps > li")].find((l) => l.textContent?.includes("Focus")) as HTMLElement;
    await act(async () => { (focus.querySelector("input") as HTMLInputElement).click(); });
    await press("Add 4 apps", document.querySelector("[role=dialog]") as HTMLElement);
    await vi.waitFor(() => expect(text()).toContain("3 of 4 added"));
    expect(confirm.mock.calls.map(([, g]) => g)).toEqual([["storage.kv", "schedule"], ["host.fs"], []]);
    expect(document.querySelector("[data-run=failed]")?.textContent).toContain("Your organisation does not allow Reader.");
    readerFails = false;
    await press("Try Reader again");
    await vi.waitFor(() => expect(text()).toContain("4 apps added"));
    await press("Done");
    expect(text()).toContain("4 apps, all installed");
  });

  it("asks who they are for when there is a choice, and says which app an admin blocked", async () => {
    contexts.value = { ...tree, local: [...tree.local, { id: "w2", name: "Studio", projects: [] }] } as ContextsTree;
    vi.mocked(api.contexts).mockResolvedValue(contexts.value);
    catalog[1] = entry("Reader", [], { listingBlock: { decidedBy: { name: "Priya" } } });
    await open({ collection: "study" });
    expect(document.querySelector("[data-app='dev.mini.reader']")?.textContent).toContain("Blocked by Priya");
    await press("Add 3 apps");
    expect(text()).toContain("Who are these apps for?");
  });
});

describe("the person's own", () => {
  it("makes one from a card, takes an app out with Undo, and deletes it with Undo", async () => {
    await open();
    await press("More for Notes");
    await press("New collection…");
    await type(document.querySelector("[role=dialog] input"), "Sundays");
    await press("Make collection");
    expect(mine()).toMatchObject([{ name: "Sundays", apps: ["dev.mini.notes"] }]);
    await press("More for Reader");
    await press("Add to “Sundays”");
    expect(mine()[0]?.apps).toEqual(["dev.mini.notes", "dev.mini.reader"]);
    const id = mine()[0]?.id as string;
    await open({ collection: id });
    await press("More for Notes");
    await press("Take out of the collection");
    expect(mine()[0]?.apps).toEqual(["dev.mini.reader"]);
    await act(async () => { toasts.value.at(-1)?.onAction?.(); }); await settle();
    expect(mine()[0]?.apps).toEqual(["dev.mini.notes", "dev.mini.reader"]);
    await press("More for Sundays");
    await press("Delete collection");
    expect(mine()).toEqual([]);
    expect(params).toEqual({ collection: "all" });
    await act(async () => { toasts.value.at(-1)?.onAction?.(); }); await settle();
    expect(mine()[0]?.name).toBe("Sundays");
  });

  it("puts several installed apps in one, and narrows Installed to it", async () => {
    apps.value = ["Spending", "Notes", "Focus"].map(app) as never;
    settings = { [COLLECTIONS_KEY]: { v: 1, items: [{ id: "c-aaaa", name: "Work", icon: "star", tone: "blue", apps: ["dev.mini.reader"] }] } };
    await open({ tab: "installed" });
    await press("Select apps");
    for (const n of ["Notes", "Focus"]) await act(async () => { ([...env.root.querySelectorAll("tbody tr")].find((r) => r.textContent?.includes(n)) as HTMLElement).click(); });
    expect(text()).toContain("2 selected");
    await press("Add to a collection");
    await press("Add to “Work”");
    expect(mine()[0]?.apps.slice().sort()).toEqual(["dev.mini.focus", "dev.mini.notes", "dev.mini.reader"]);
    await press("Done");
    const pick = env.root.querySelector<HTMLSelectElement>('select[aria-label="Show a collection"]') as HTMLSelectElement;
    await act(async () => { pick.value = "c-aaaa"; pick.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
    expect([...env.root.querySelectorAll("tbody tr b")].map((b) => b.textContent).sort()).toEqual(["Focus", "Notes"]);
    expect(env.root.querySelector("[data-testid=installed-count]")?.textContent).toContain("2 of 3");
  });

  it("reads a pasted one, names what is not here, and leaves a newer Mini's list alone", async () => {
    await open({ collection: "all" });
    await press("Paste a collection");
    await type(document.querySelector("[role=dialog] textarea"), "Trip\n- Notes (dev.mini.notes)\n- Evil (com.evil.app)");
    expect(document.querySelector(".col-unknown")?.textContent).toContain("com.evil.app");
    await press("Save collection");
    expect(mine()).toMatchObject([{ name: "Trip", apps: ["dev.mini.notes"] }]);
    act(() => render(null, env.root)); resetCollectionsForTests();
    settings = { [COLLECTIONS_KEY]: { v: 9, items: ["?"] } };
    await open({ collection: "all" });
    expect(text()).toContain("saved by a newer Mini");
    await press("New collection");
    expect(document.querySelector("[role=dialog]")).toBeNull();
    expect(settings[COLLECTIONS_KEY]).toEqual({ v: 9, items: ["?"] });
  });

  it("is in the command bar by name", async () => {
    settings = { [COLLECTIONS_KEY]: { v: 1, items: [{ id: "c-aaaa", name: "Work", icon: "star", tone: "blue", apps: [] }] } };
    collectionPaletteCommands(); await settle();
    const rows = collectionPaletteCommands();
    expect(rows.map((r) => r.title)).toEqual(expect.arrayContaining(["Collections", "Collection: Work", "Collection: Study"]));
    expect(runCollectionCommand("collections.open:c-gone")).toBe(false);
    expect(runCollectionCommand("collections.open:c-aaaa")).toBe(true);
  });
});
