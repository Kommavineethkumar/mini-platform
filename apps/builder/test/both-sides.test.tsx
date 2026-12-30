// @vitest-environment happy-dom
// One app changed from two places at once: two views of Builder, or a view and Mini's Agent (core/bothSides.ts). Nothing that
// either of them did is written over.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { afterTurn } from "../src/core/afterTurn";
import { commit, undo, withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import { renameBuilderApp } from "../src/core/builderActions";
import { Store, type KvLike } from "../src/core/persist";
import { sentEntry, withSent } from "../src/core/published";
import type { AppDraft, Draft } from "../src/core/types";
import { timelineOf } from "../src/core/versionHistory";
import { App, type Host } from "../src/ui/App";

const page = (label: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tally</title></head><body><main><h1>${label}</h1><button id="add">Add</button></main></body></html>`;
const header = { name: "Tally", description: "Count things.", icon: "check", permissions: [] };
const turn = (app: AppDraft | undefined, label: string) => commit(app, { html: page(label), header, ask: `make it ${label}`, status: "done" });

/** Mini's storage gives an object back with its keys in an order of its own. */
const sorted = (v: unknown): unknown => (Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v);
const memoryKv = (): KvLike & { data: Map<string, unknown> } => {
  const data = new Map<string, unknown>();
  return { data, get: async (k) => data.get(k), set: async (k, v) => { data.set(k, sorted(JSON.parse(JSON.stringify(v)))); } };
};
async function kept(kv: KvLike): Promise<Draft & { projectId: string; app: AppDraft }> {
  const store = new Store(kv), d = await store.create("Tally");
  await store.save(withApp(d, await turn(undefined, "one")));
  return await store.project(d.projectId as string) as Draft & { projectId: string; app: AppDraft };
}
const asks = (d: Draft) => timelineOf(d).map((v) => v.ask).sort();

describe("two that changed one app", () => {
  it("keeps the other one's version in History when this one made a version too", async () => {
    const kv = memoryKv(), was = await kept(kv), a = new Store(kv), b = new Store(kv);
    await b.save(withApp(was, await turn(was.app, "theirs")), was);
    const got = await a.save({ ...withApp(was, await turn(was.app, "mine")), notes: ["Keep it short"] }, was);
    expect(got.app?.html).toContain("mine");
    const now = await a.project(was.projectId);
    expect(now.app?.html).toContain("mine");
    expect(asks(now)).toEqual(["make it mine", "make it one", "make it theirs"]);
    expect(now.notes).toEqual(["Keep it short"]);
    // The next save starts from there and adds nothing twice.
    await a.save({ ...got, name: "Counter" }, got);
    expect(asks(await a.project(was.projectId))).toEqual(["make it mine", "make it one", "make it theirs"]);
  });

  it("takes over a version and a name from the other one when this one only wrote a note", async () => {
    const kv = memoryKv(), was = await kept(kv);
    await new Store(kv).save({ ...withApp(was, await turn(was.app, "theirs")), name: "Counter" }, was);
    const got = await new Store(kv).save({ ...was, notes: ["Keep it short"] }, was);
    expect(got).toMatchObject({ name: "Counter", notes: ["Keep it short"] });
    expect(got.app?.html).toContain("theirs");
    expect(got.app?.turns).toHaveLength(2);
  });

  it("never lets go of the app because the other side has a draft from before it was made", async () => {
    const kv = memoryKv(), store = new Store(kv), empty = await store.create("Tally"), was = withApp(empty, await turn(undefined, "one"));
    const got = await store.save(was, was);
    expect(got.app?.html).toContain("one");
    expect((await store.project(empty.projectId as string)).app?.html).toContain("one");
  });

  it("keeps what was published there, with its page", async () => {
    const kv = memoryKv(), was = await kept(kv), two = withApp(was, await turn(was.app, "two"));
    const out = { ...two, version: "0.1.1" }, entry = await sentEntry(out, out.app?.turns[1]?.id ?? "");
    await new Store(kv).save({ ...out, sent: withSent(undefined, entry), app: { ...(out.app as AppDraft), kept: [entry.sha as string] } }, was);
    const got = await new Store(kv).save(withApp(was, await turn(was.app, "mine")), was);
    expect(got).toMatchObject({ version: "0.1.1", sent: [{ version: "0.1.1" }] });
    expect(got.app?.snapshots[entry.sha as string]).toContain("two");
  });

  it("writes what it is given when nobody else was there, and an undo stays an undo", async () => {
    const kv = memoryKv(), was = await kept(kv), store = new Store(kv), two = withApp(was, await turn(was.app, "two"));
    expect(await store.save(two, was)).toBe(two);
    const back = withApp(two, undo(two.app as AppDraft));
    expect(await store.save(back, two)).toBe(back);
    expect((await store.project(was.projectId)).app).toMatchObject({ head: 0, turns: [{}, {}] });
  });

  it("a change that was being made when a version came in goes on top, and that version to History", async () => {
    const was = await kept(memoryKv()), theirs = withApp(was, await turn(was.app, "theirs")), made = withApp(was, await turn(was.app, "made"));
    const next = afterTurn(was, made, theirs) as Draft;
    expect(next.app?.html).toContain("made");
    expect(asks(next)).toEqual(["make it made", "make it one", "make it theirs"]);
  });
});

describe("in the open view", () => {
  let root: HTMLElement;
  afterEach(() => { act(() => render(null, root)); root.remove(); });
  const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
  const show = async (kv: KvLike, initial: Draft, over: Partial<Host> = {}) => {
    root = document.createElement("div"); document.body.appendChild(root);
    const store = new Store(kv);
    const host: Host = { store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {}, ...over };
    await act(async () => { render(h(App, { initial, host }), root); });
    return store;
  };
  const code = async () => {
    await act(async () => { [...root.querySelectorAll<HTMLElement>(".bd-side button")].find((b) => b.textContent?.trim() === "Code")?.click(); });
    for (let i = 0; i < 200 && !root.querySelector("textarea.code"); i++) await wait(20);
    return root.querySelector("textarea.code") as HTMLTextAreaElement;
  };
  const type = (box: HTMLTextAreaElement, text: string) => act(async () => { box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); });

  it("keeps the name the Agent gave the app while its code was being written", async () => {
    const kv = memoryKv(), d = await new Store(kv).create("Mine"), id = d.projectId as string;
    const store = await show(kv, await new Store(kv).project(id)), box = await code();
    await wait(450);
    await renameBuilderApp(kv, { app: id, name: "Counter" });
    await type(box, "// typed");
    await wait(500);
    expect(await store.project(id)).toMatchObject({ name: "Counter", files: { view: "// typed" } });
    await type(root.querySelector("textarea.code") as HTMLTextAreaElement, "// typed more");
    await wait(500);
    expect(await store.project(id)).toMatchObject({ name: "Counter", files: { view: "// typed more" } });
  });

  it("keeps the last words typed at once when Mini puts Builder out of sight", async () => {
    const kv = memoryKv();
    let hide = () => {};
    const store = await show(kv, draftOf("focus"), { onHidden: (f) => { hide = f; return () => {}; } }), box = await code();
    await type(box, "// the last line");
    hide();
    await wait(20);
    const [kept] = await store.projects();
    expect((await store.project(kept?.id ?? "")).files.view).toBe("// the last line");
  });
});
