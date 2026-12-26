// @vitest-environment happy-dom
// "Copy to another workspace…" in Files (Labs), as a person meets it: the view runs against the real worker, each workspace a fake disk.
// Mini's window, which asks where to, is played by the test.
import type { Context } from "@mini/types";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { answerAcross, setAcross } from "../src/across/useAcross";
import { App } from "../src/App";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { menuItem, moreButton, openMore, press } from "./menus";

type F = ReturnType<typeof fakeCtx>;
const disks = vi.hoisted(() => ({ here: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx>, there: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx>, asked: [] as string[] }));
const LABEL = "Copy to another workspace…";
const THERE: Context = { workspace: "local:there" };
vi.mock("../src/api", () => {
  const ctx = () => disks.here.ctx, of = (c: Context) => { disks.asked.push(c.workspace); return (c.workspace === "local:there" ? disks.there : disks.here).ctx; };
  return {
    explain: (e: unknown) => String((e as Error).message),
    api: {
      list: (path = "", includeHidden = false) => worker["files.list.v1"]({ path, includeHidden }, ctx()),
      read: (path: string, options?: { trackRecent?: boolean }) => worker["files.read.v1"]({ path, ...options }, ctx()),
      checkpoints: async () => ({ checkpoints: [] }), recent: async () => ({ items: [] }), bookmarks: async () => ({ bookmarks: [] }),
      listIn: (c: Context, path: string) => worker["files.list.v1"]({ path, includeHidden: true, includeGit: true }, of(c)),
      arriveIn: (c: Context, input: Parameters<(typeof worker)["files.arrive.v1"]>[0]) => worker["files.arrive.v1"](input, of(c)),
      trashIn: (c: Context, path: string, state?: string) => worker["files.trash.v1"]({ path, ...(state ? { expectedState: state } : {}) }, of(c)),
    },
  };
});
const sdk = vi.hoisted(() => ({ toast: vi.fn(), settings: {} as Record<string, unknown>, context: { workspace: "local:here" }, listeners: new Map<string, Set<(value: unknown) => void>>() }));
vi.mock("@mini/sdk", () => ({ mini: {
  get context() { return sdk.context; }, get settings() { return sdk.settings; },
  view: { params: {}, slot: "full-page" }, activities: { trigger: async () => "sent" },
  on: (event: string, fn: (value: unknown) => void) => { const all = sdk.listeners.get(event) ?? new Set(); sdk.listeners.set(event, all.add(fn)); return () => { all.delete(fn); }; },
  handle: () => () => {}, ui: { setTitle: () => {}, toast: sdk.toast, toastError: () => {} },
  fs: { read: (path: string, o: object) => disks.here.ctx.cap("host.fs", "read", { path, ...o }), stat: (path: string) => disks.here.ctx.cap("host.fs", "stat", { path }) },
  kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const root = document.body.appendChild(document.createElement("div"));
const settle = () => act(async () => { for (let i = 0; i < 12; i++) await new Promise((done) => setTimeout(done)); });
const said: Record<string, unknown>[] = [];
const ofType = (type: string) => said.filter((m) => m.type === type);
const answer = async (args: object) => { await act(() => { answerAcross(args); }); await settle(); };
const disk = (files: Record<string, string>, context: Context): F => { const f = fakeCtx(files); Object.assign(f.ctx, { context, actor: { kind: "app", appId: "dev.mini.files" } }); return f; };
const names = (f: F) => [...f.files.keys()].filter((k) => !k.startsWith(".mini-trash")).sort();
const rowMenu = async (path: string) => {
  await act(() => { root.querySelector(`[data-flip-key="${path}"]`)?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
};
/** Press the command in a row's menu and wait for Files to ask Mini. */
const askFor = async (path: string) => {
  const before = ofType("place.pick").length;
  await rowMenu(path); await press(menuItem(LABEL));
  await vi.waitFor(() => expect(ofType("place.pick")).toHaveLength(before + 1));
  return ofType("place.pick")[before]?.id;
};
const button = (words: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === words);

beforeEach(async () => {
  vi.spyOn(window, "parent", "get").mockReturnValue({ postMessage: (m: Record<string, unknown>) => { said.push(m); } } as unknown as Window & typeof globalThis);
  said.length = 0; disks.asked.length = 0; sdk.toast.mockClear();
  disks.here = disk({ "plan.md": "Tram 28", "Trip/map.txt": "map", "Trip/.env": "K=1" }, { workspace: "local:here" });
  disks.there = disk({ "plan.md": "theirs" }, THERE);
  sdk.settings = { labsOtherWorkspace: true }; sdk.context = { workspace: "local:here" }; setAcross(true);
  await act(() => render(<App />, root)); await settle();
});
afterEach(async () => { await act(() => render(null, root)); for (const left of document.querySelectorAll('[role="menu"]')) left.remove(); vi.restoreAllMocks(); sdk.listeners.clear(); }); // a menu on its way out is no menu of the next test

it("is not there with the switch off, or with one workspace", async () => {
  await rowMenu("Trip");
  expect(menuItem(LABEL)).not.toBeNull();
  await act(() => setAcross(false));
  expect(menuItem("Rename")).not.toBeNull();
  expect(menuItem(LABEL)).toBeNull();
  await act(() => setAcross(true));
  expect(menuItem(LABEL)).not.toBeNull();
  await act(() => { for (const fn of sdk.listeners.get("settings") ?? []) fn({}); });
  expect(menuItem(LABEL)).toBeNull();
});

it("asks Mini where to, copies on the answer, says how it ended, and takes it back with one Undo", async () => {
  await askFor("Trip");
  const [ask] = ofType("place.pick");
  expect(ask).toMatchObject({ mini: 1, items: [{ title: "Trip", kind: "dir" }], files: 1, bytes: 3, left: 1 });
  expect(disks.asked).not.toContain("local:there");
  expect(names(disks.there)).toEqual(["plan.md"]);
  await answer({ id: ask?.id, to: THERE, name: "Side" });
  expect(names(disks.there)).toEqual(["Trip/map.txt", "plan.md"]);
  expect(root.textContent).toContain("Copied “Trip” to Side. Left here: “.env”.");
  expect(ofType("place.copied")).toMatchObject([{ id: ask?.id, items: [{ path: "Trip", kind: "dir" }] }]);
  await press(button("Undo")); await settle();
  expect(names(disks.there)).toEqual(["plan.md"]);
  expect(names(disks.here)).toEqual(["Trip/.env", "Trip/map.txt", "plan.md"]);
  expect(root.textContent).toContain("Moved the copy to Trash in Side.");
  expect(ofType("place.undone")).toMatchObject([{ id: ask?.id, paths: ["Trip"] }]);
});

it("is in the open file's More, behind More… with the rarer ones, and Show asks Mini to go there", async () => {
  await press(root.querySelector<HTMLElement>('[data-flip-key="plan.md"]')); await settle();
  await openMore(root, "file");
  if (!menuItem(LABEL)) await press(menuItem("More…"));
  expect(moreButton(root, "file")).not.toBeNull();
  await press(menuItem(LABEL));
  await vi.waitFor(() => expect(ofType("place.pick")).toHaveLength(1));
  await answer({ id: ofType("place.pick")[0]?.id, to: THERE, name: "Side" });
  expect(names(disks.there)).toEqual(["plan 2.md", "plan.md"]);
  expect(root.textContent).toContain("Copied “plan.md” to Side. “plan 2.md” has a number, because its name was taken there.");
  await press(button("Show it"));
  expect(ofType("place.show")).toHaveLength(1);
});

it("copies nothing on an answer to no ask, to one that was closed, or after the workspace changed", async () => {
  await answer({ id: "ask-unknown", to: THERE, name: "Side" });
  const id = await askFor("Trip");
  await answer({ id });
  await answer({ id, to: THERE, name: "Side" });
  const next = await askFor("Trip");
  sdk.context = { workspace: "local:third" };
  await answer({ id: next, to: THERE, name: "Side" });
  expect(names(disks.there)).toEqual(["plan.md"]);
  expect(ofType("place.copied")).toEqual([]);
});
