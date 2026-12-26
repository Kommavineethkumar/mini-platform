// @vitest-environment happy-dom
// "Put back to before the Agent" in the review a chat opened: over a real git folder, with the Agent's side of the link played here
// as apps/agent/src/changesLink.ts plays it (its own test is apps/agent/test/changes-link.test.ts).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { WORKSPACE } from "@mini/kit/src/workspacePath";
import { App } from "../src/App";
import { gitHost } from "./gitHost";

const mocks = vi.hoisted(() => ({
  host: null as unknown as ReturnType<typeof import("./gitHost").gitHost>,
  heard: new Map<string, Set<(v: unknown) => void>>(), kv: new Map<string, unknown>(), launched: null as unknown,
  calls: [] as { name: string; args: { path: string; chat: string; run: string; seen?: string } }[], consumed: 0,
  answer: (async () => null) as (name: string, args: { path: string; seen?: string }) => Promise<unknown>,
  link: new Map<string, (v: unknown) => void>(),
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  get fs() { return mocks.host.fs; }, get git() { return mocks.host.git; },
  kv: { get: async (k: string) => structuredClone(mocks.kv.get(k)), set: async (k: string, v: unknown) => { mocks.kv.set(k, structuredClone(v)); }, delete: async () => {} },
  context: { workspace: "ws-git" }, handle: () => () => {}, view: {}, intents: { send: async () => ({ ok: true }) },
  ui: { setTitle: () => {}, toast: () => {}, toastError: () => {}, openView: vi.fn() }, settings: {},
  link: { provide: () => ({ publish: () => {}, close: () => {} }), consume: (id: string) => {
    if (id !== "agent.changes") return { status: { state: "down" }, on: () => () => {}, call: async () => null, close: () => {} };
    mocks.consumed++;
    return { status: { state: "up" }, on: (e: string, fn: (v: unknown) => void) => { mocks.link.set(e, fn); return () => {}; }, call: async (name: string, args: never) => { mocks.calls.push({ name, args }); return mocks.answer(name, args); }, close: () => { mocks.consumed--; } };
  } },
  on: (name: string, fn: (v: unknown) => void) => {
    const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn));
    if (name === "intent" && mocks.launched) { const i = mocks.launched; mocks.launched = null; queueMicrotask(() => fn(i)); }
    return () => { set.delete(fn); };
  },
} }));
vi.setConfig({ testTimeout: 60_000 });
const soon = (fn: () => unknown) => vi.waitFor(fn, { timeout: 15_000 });
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

const RUN = { chat: "conv_1", run: "run_1" }, COMMITTED = "one\ntwo\nthree\n", MINE = "one, mine\ntwo\nthree\n", AGENT = "one, mine\ntwo by the agent\nthree\n";
let root: HTMLDivElement;
const press = async (el: Element | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { (el as HTMLElement).click(); }); };
const named = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
const pane = () => root.querySelector<HTMLElement>(".rv");
const file = () => pane()?.querySelector("h2")?.getAttribute("title") ?? null;
const line = () => pane()?.querySelector(".rv-back")?.textContent ?? "";
const PUT = "Put back to before the Agent";

/** The Agent with one checkpoint of cart.ts: what was there before the run, and what the run left. */
const agent = () => {
  let undone = false, kept: string | undefined;
  const h = () => mocks.host;
  const stands = () => { const now = h().text("cart.ts"); return now === AGENT ? { is: "there" } : now === MINE ? { is: undone ? "back" : "no" } : { is: "changed" }; };
  return async (name: string, { path, seen }: { path: string; seen?: string }) => {
    if (path !== `${WORKSPACE}/cart.ts`) return { is: "no" };
    if (name === "check") return stands();
    if (name === "before") return { ok: true, text: MINE, seen: "sha-1" };
    if (name === "back") {
      if (stands().is === "changed" && seen !== "sha-1") return { is: "changed" };
      kept = h().text("cart.ts"); h().put("cart.ts", MINE); undone = true;
      return { is: "back" };
    }
    h().put("cart.ts", kept ?? AGENT); undone = false;
    return stands();
  };
};
const open = async (paths = ["cart.ts"], run: unknown = RUN) => {
  mocks.launched = { intent: "show.changes", data: { paths: paths.map((p) => `${WORKSPACE}/${p}`), title: "Fix the total", ...(run ? { run } : {}) } };
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); });
  await soon(() => expect(named("Review")).toBeTruthy());
  await press(named("Review"));
  await soon(() => { expect(file()).toBe(paths[0]); expect(pane()?.querySelector(".rv-body .diff")).not.toBeNull(); });
};

beforeEach(() => {
  localStorage.clear(); mocks.heard.clear(); mocks.kv.clear(); mocks.link.clear(); mocks.calls = []; mocks.consumed = 0; mocks.answer = agent();
  const h = gitHost(); mocks.host = h;
  h.run("init", "-q", "-b", "main"); h.put("cart.ts", COMMITTED); h.put("other.ts", "x\n"); h.commit("Begin");
  h.put("cart.ts", AGENT);
});
afterEach(() => { act(() => render(null, root)); root.remove(); mocks.host.end(); });

it("puts a file back to before the run, with the edits from before it, and undoes that", async () => {
  await open();
  await soon(() => expect(named(PUT)).toBeTruthy());
  expect(mocks.calls.every((c) => c.name === "check")).toBe(true); // nothing before the press
  expect(mocks.calls[0]?.args).toEqual({ ...RUN, path: `${WORKSPACE}/cart.ts` });
  await press(named(PUT));
  await soon(() => expect(line()).toContain("cart.ts is as it was before the Agent."));
  expect(mocks.host.text("cart.ts")).toBe(MINE); // and not the last commit's
  expect(named(PUT)).toBeUndefined();
  await soon(() => expect(pane()?.querySelector(".rv-body")?.textContent).not.toContain("by the agent"));
  expect(document.activeElement).toBe(named("Undo"));
  await press(named("Undo"));
  await soon(() => expect(line()).toContain("Undone."));
  expect(mocks.host.text("cart.ts")).toBe(AGENT);
  await soon(() => expect(named(PUT)).toBeTruthy());
  expect(pane()?.contains(document.activeElement)).toBe(true); // the review's keys go on working
});

it("a file that is then as in the last commit leaves the list, and Undo stays", async () => {
  mocks.host.put("cart.ts", MINE); mocks.host.commit("Mine"); mocks.host.put("cart.ts", AGENT);
  await open();
  await soon(() => expect(named(PUT)).toBeTruthy());
  await press(named(PUT));
  await soon(() => expect(pane()?.textContent).toContain("Nothing has changed since your last commit"));
  expect(line()).toContain("cart.ts is as it was before the Agent.");
  await press(named("Undo"));
  await soon(() => expect(pane()?.textContent).toContain("1 file left to look at"));
  expect(mocks.host.text("cart.ts")).toBe(AGENT);
});

it("a file changed since is left alone until the person has looked at what would go", async () => {
  const later = AGENT.replace("three", "three, later");
  mocks.host.put("cart.ts", later);
  await open();
  await soon(() => expect(named(PUT)).toBeTruthy());
  await press(named(PUT));
  expect(line()).toContain("cart.ts was changed after the Agent finished, so it was left as it is.");
  expect(mocks.host.text("cart.ts")).toBe(later);
  expect(mocks.calls.some((c) => c.name === "back")).toBe(false);
  await press(named("Look at the difference"));
  await soon(() => expect([...(pane()?.querySelectorAll(".rv-body .dr.del .tx") ?? [])].map((e) => e.textContent)).toEqual(["two by the agent", "three, later"]));
  expect(document.activeElement).toBe(named("Keep it as it is")); // Enter never overwrites here
  await press(named("Keep it as it is"));
  expect(line()).toBe("");
  expect(mocks.host.text("cart.ts")).toBe(later);
  await press(named(PUT)); await press(named("Look at the difference"));
  await soon(() => expect(named("Put it back")).toBeTruthy());
  await press(named("Put it back"));
  await soon(() => expect(mocks.host.text("cart.ts")).toBe(MINE));
  expect(mocks.calls.find((c) => c.name === "back")?.args.seen).toBe("sha-1");
  await soon(() => expect(named("Undo")).toBeTruthy());
  await press(named("Undo"));
  await soon(() => expect(mocks.host.text("cart.ts")).toBe(later));
});

it("says so when a rule makes Mini ask first, and why it did not happen", async () => {
  await open();
  await soon(() => expect(named(PUT)).toBeTruthy());
  const was = mocks.answer;
  mocks.answer = async (name, args) => (name === "back" ? { is: "waiting" } : was(name, args));
  await press(named(PUT));
  await soon(() => expect(line()).toContain("Mini asks you first. cart.ts changes once you allow it."));
  await act(async () => { mocks.link.get("state")?.({ v: 1, n: 1, failed: { path: `${WORKSPACE}/cart.ts`, say: "Not allowed in Requests." } }); });
  await soon(() => expect(line()).toContain("cart.ts: Not allowed in Requests."));
});

it("asks for no text of a file that may hold passwords or keys", async () => {
  mocks.host.put(".env", "KEY=1\n");
  mocks.answer = async (name) => (name === "check" ? { is: "changed" } : null);
  await open([".env"]);
  await soon(() => expect(named(PUT)).toBeTruthy());
  await press(named(PUT));
  expect(line()).toContain("was changed after the Agent finished");
  expect(named("Look at the difference")).toBeUndefined();
});

it("offers nothing for a review no chat opened, and asks nobody", async () => {
  await open(["cart.ts"], null);
  await act(async () => { await new Promise((ok) => setTimeout(ok, 50)); });
  expect([mocks.consumed, mocks.calls.length, named(PUT)]).toEqual([0, 0, undefined]);
});
