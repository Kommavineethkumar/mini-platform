// @vitest-environment happy-dom
// "Review and commit" with "Changes since your last commit" on too, through the app over a real git folder (gitHost.ts): one reader,
// one list, parts of a file, the last commit, and the model's words.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/App";
import { gitHost, refusal } from "./gitHost";

const mocks = vi.hoisted(() => ({
  host: null as unknown as ReturnType<typeof import("./gitHost").gitHost>, kept: new Map<string, unknown>(), send: vi.fn(), toast: vi.fn(), toastError: vi.fn(),
  settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(), catalog: vi.fn(), complete: vi.fn(),
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  get fs() { return mocks.host.fs; }, get git() { return mocks.host.git; },
  model: { catalog: mocks.catalog, complete: mocks.complete },
  context: { workspace: "ws-git" }, handle: () => () => {}, view: {}, intents: { send: mocks.send },
  ui: { setTitle: () => {}, toast: mocks.toast, toastError: mocks.toastError, openView: vi.fn() },
  kv: { get: async (k: string) => mocks.kept.get(k), set: async (k: string, v: unknown) => { mocks.kept.set(k, v); }, delete: async (k: string) => { mocks.kept.delete(k); }, list: async () => [] },
  get settings() { return mocks.settings; },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
} }));
vi.setConfig({ testTimeout: 60_000 });
const soon = (fn: () => unknown) => vi.waitFor(fn, { timeout: 15_000 });

const TEXT = Array.from({ length: 40 }, (_, i) => `line ${i + 1}\n`).join(""), EDITED = TEXT.replace("line 5\n", "five\n").replace("line 30\n", "thirty\n");
let root: HTMLDivElement;
const mount = async (settings: Record<string, unknown> = { labsCommit: true }) => { mocks.settings = settings; await act(async () => { render(<App />, root); }); await soon(() => expect(root.querySelector(".trow")).not.toBeNull()); };
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); };
const key = async (el: EventTarget, init: KeyboardEventInit) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); }); };
const btn = (words: string, all: ParentNode = document) => [...all.querySelectorAll<HTMLButtonElement>(".btn, [role=menuitem]")].find((b) => b.textContent?.includes(words));
const box = () => root.querySelector<HTMLTextAreaElement>(".gc-msg") as HTMLTextAreaElement;
const write = async (text: string) => { await act(async () => { box().value = text; box().dispatchEvent(new Event("input", { bubbles: true })); }); };
const open = async (code = "KeyC") => { await soon(() => expect(root.querySelector(".ed-branch")?.textContent).toContain("changed")); await key(window, { code, key: "x", altKey: true, shiftKey: true }); await soon(() => expect(root.querySelector(".gc-row")).not.toBeNull()); };
const says = (words: string) => soon(() => expect(root.querySelector(".gc-foot")?.textContent).toContain(words));
const row = (p: string) => root.querySelector<HTMLElement>(`.gc-row[title="${p}"]`);

beforeEach(() => {
  localStorage.clear(); mocks.heard.clear(); mocks.kept.clear();
  for (const f of [mocks.send, mocks.toast, mocks.toastError, mocks.catalog, mocks.complete]) f.mockReset();
  mocks.send.mockResolvedValue({ ok: true });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const h = gitHost(); mocks.host = h;
  h.run("init", "-q", "-b", "main"); h.run("config", "user.name", "t"); h.run("config", "user.email", "t@t");
  h.put("a.txt", TEXT); h.put("b.txt", TEXT); h.put(".env", "KEY=1\n"); h.commit();
  h.put("a.txt", EDITED);
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); mocks.host.end(); vi.unstubAllGlobals(); });

it("one status a look for both, one list from either key, and none in More", async () => {
  await mount();
  await soon(() => expect(root.querySelector(".ed-branch")?.textContent).toBe("main, 1 changed"));
  expect(mocks.host.asked.filter((a) => a === "status")).toHaveLength(1);
  await press(root.querySelector('[aria-label="More"]'));
  expect(btn("Changed files")).toBeUndefined();
  await open("KeyG");
  expect(root.querySelector(".gitc")).toBeNull();
});

it("only the older switch: its own list, and nothing that writes", async () => {
  await mount({ labsGitChanges: true });
  await soon(() => expect(mocks.host.asked).toContain("status"));
  await key(window, { code: "KeyG", key: "G", altKey: true, shiftKey: true });
  await soon(() => expect(root.querySelector(".gitc [role=option]")).not.toBeNull());
  expect([root.querySelector(".ed-branch"), root.querySelector(".ed-commit")]).toEqual([null, null]);
  expect(mocks.host.asked.filter((a) => !/^(status|diff|log)/.test(a))).toEqual([]);
});

it("a part unticked is a half tick on the file, and stays out of the commit", async () => {
  await mount(); await open();
  await soon(() => expect(root.querySelectorAll(".gc-part")).toHaveLength(2));
  await press(root.querySelectorAll(".gc-part input")[0]);
  await soon(() => expect(row("a.txt")?.getAttribute("aria-checked")).toBe("mixed"));
  expect(row("a.txt")?.textContent).toContain("1 of 2 changes ticked.");
  await write("Thirty"); await press(btn("Commit part of 1 file"));
  await says("Committed part of 1 file to main");
  expect(mocks.host.run("show", "HEAD:a.txt")).toBe(TEXT.replace("line 30\n", "thirty\n"));
  expect(mocks.host.text("a.txt")).toBe(EDITED);
  await soon(() => expect(row("a.txt")?.getAttribute("aria-checked")).toBe("true"));
});

it("a part put back leaves the other one, and Undo brings it back", async () => {
  await mount(); await open();
  await soon(() => expect(root.querySelectorAll(".gc-part")).toHaveLength(2));
  await press(root.querySelector(".gc-part .btn"));
  await says("You put one change in a.txt back.");
  expect(mocks.host.text("a.txt")).toBe(TEXT.replace("line 30\n", "thirty\n"));
  await soon(() => expect(btn("Undo")?.disabled).toBe(false));
  await press(btn("Undo")); await says("a.txt has that change again.");
  expect(mocks.host.text("a.txt")).toBe(EDITED);
});

it("adds to the last commit with its message, takes it back, and offers neither once it was sent", async () => {
  await mount(); await open();
  await write("For later");
  await soon(() => expect(root.querySelector('.gc-head [aria-label="More"]')).not.toBeNull());
  await press(root.querySelector('.gc-head [aria-label="More"]')); await press(btn("Add to the last commit"));
  await soon(() => expect(box().value).toBe("x"));
  await press(btn("Add 1 file")); await says("Added 1 file to the last commit");
  expect(mocks.host.run("rev-list", "--count", "HEAD").trim()).toBe("1");
  mocks.host.put("b.txt", "b\n");
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  await soon(() => expect(box()?.value).toBe("For later"));
  await press(btn("Commit 1 file")); await says("Nothing is left to commit.");
  await soon(() => expect(btn("Take back")).toBeTruthy());
  await press(btn("Take back")); await says("Took back “For later”.");
  expect(box().value).toBe("For later");
  expect(mocks.host.text("b.txt")).toBe("b\n");
  mocks.host.run("update-ref", "refs/remotes/store/main", "HEAD");
  await press(root.querySelector('[aria-label="Close changes"]')); mocks.host.asked.length = 0; await open();
  await soon(() => expect(mocks.host.asked).toContain("uncommit")); // it looks again whenever the view opens
  await act(async () => { await new Promise((r) => { setTimeout(r, 300); }); });
  await press(root.querySelector('.gc-head [aria-label="More"]'));
  expect(btn("Change the last commit")?.disabled).toBe(true);
  expect(btn("It is already on store/main")).toBeTruthy();
});

it("hands the ticked changes to the Agent, never the file that may hold keys", async () => {
  mocks.host.put(".env", "KEY=2\n"); mocks.host.put("b.txt", "b\n");
  await mount(); await open();
  await press(row("b.txt")?.querySelector(".gc-tick"));
  await press(root.querySelector('.gc-head [aria-label="Review with the Agent"]') ?? btn("Review with the Agent"));
  await soon(() => expect(mocks.send).toHaveBeenCalledTimes(1));
  const said = JSON.stringify(mocks.send.mock.calls[0]);
  expect(said).toContain("+thirty"); expect(said).not.toMatch(/KEY=2|b\.txt/); expect(said).toContain("may hold passwords or keys");
});

it("a model that is not allowed is said, and the rest works; allowed, one yes and its words only fill the box", async () => {
  mocks.catalog.mockRejectedValue(refusal("capability_not_granted", "no"));
  await mount(); await open();
  expect(mocks.catalog).not.toHaveBeenCalled();
  await press(btn("Suggest a message"));
  await soon(() => expect(root.querySelector(".gc-ask")?.textContent).toContain("Editor is not allowed to use your models."));
  expect(btn("Commit 1 file")?.disabled).toBe(false);
  await press(btn("Close", root.querySelector(".gc-ask") as Element));
  mocks.catalog.mockResolvedValue({ textOnlyOnce: true, models: [{ provider: "p", id: "m", name: "Small", kind: "openai", default: true }] });
  mocks.complete.mockImplementation(async function* () { yield { type: "text", text: '{"subject":"Say thirty","body":""}' }; yield { type: "done", stopReason: "stop" }; });
  await write("Mine"); await press(btn("Suggest a message"));
  await soon(() => expect(btn("Send to Small")).toBeTruthy());
  expect(mocks.complete).not.toHaveBeenCalled();
  await press(btn("Send to Small"));
  await soon(() => expect(box().value).toBe("Say thirty"));
  expect(mocks.complete.mock.calls[0]?.[0]).toMatchObject({ tools: [], textOnly: true });
  expect(mocks.host.asked).not.toContain("commit");
  await press(btn("Put mine back")); expect(box().value).toBe("Mine");
});
