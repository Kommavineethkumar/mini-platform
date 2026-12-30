// @vitest-environment happy-dom
// Try another way (Labs): copy the app from the version on show, or an earlier one, into a new app with a direction to try.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DIRECTIONS, anotherDraft, asOwn, anotherName, anotherOn, branchApp, canBranch } from "../src/core/another";
import type { AppHeader } from "../src/core/app/format";
import { commit, undo, withApp } from "../src/core/app/history";
import type { HostModel } from "../src/core/app/model";
import type { SmokeResult } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";
import { MAX_NAME } from "../src/core/draftCreate";
import { type KvLike, Store } from "../src/core/persist";
import { peopleUse } from "../src/core/published";
import type { Draft } from "../src/core/types";
import { App, type Host } from "../src/ui/App";

const header: AppHeader = { name: "Tally", description: "Count things.", icon: "check", permissions: [] };
const page = (body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tally</title></head><body><main>${body}</main></body></html>`;
const ONE = page("<h1>One</h1><button>Add</button>");
const TWO = page("<h1>One</h1><button>Add</button><button>Reset</button>");

async function appDraft(): Promise<Draft> {
  let app = await commit(undefined, { html: ONE, header, ask: "A tally", status: "done", at: 1 });
  app = await commit(app, { html: TWO, ask: "Add reset", status: "done", say: "Added Reset.", at: 2, reply: "raw" });
  return { ...withApp(draftOf("focus"), app), name: "Tally", surfaces: ["main"] };
}

describe("the copy itself", () => {
  it("is off unless the switch is on", () => {
    expect(anotherOn(undefined)).toBe(false);
    expect(anotherOn({ labsAnother: "yes" })).toBe(false);
    expect(anotherOn({ labsAnother: true })).toBe(true);
  });

  it("keeps the turns up to the version it starts from, and only their sources", async () => {
    const { app } = await appDraft();
    if (!app) throw new Error("no app");
    const now = branchApp(app);
    expect(now?.turns).toHaveLength(2);
    expect(now?.html).toBe(TWO);
    expect(now?.lastReply).toBeUndefined();
    const first = branchApp(app, 0);
    expect(first?.turns.map((t) => t.ask)).toEqual(["A tally"]);
    expect(first?.head).toBe(0);
    expect(first?.html).toBe(ONE);
    expect(Object.values(first?.snapshots ?? {})).toEqual([ONE]);
  });

  it("starts from the version on show after an undo, leaving the undone turns behind", async () => {
    const { app } = await appDraft();
    if (!app) throw new Error("no app");
    const back = branchApp(undo(app));
    expect(back?.turns).toHaveLength(1);
    expect(back?.html).toBe(ONE);
  });

  it("can't start from a version whose source is gone", async () => {
    const { app } = await appDraft();
    if (!app) throw new Error("no app");
    const pruned = { ...app, snapshots: { [app.turns[1].sha]: TWO } };
    expect(canBranch(pruned, 0)).toBe(false);
    expect(canBranch(pruned, 1)).toBe(true);
    expect(canBranch(app, 5)).toBe(false);
  });

  it("names the copy by its direction, once, and keeps the name short", () => {
    const bolder = DIRECTIONS.find((d) => d.id === "bolder");
    expect(anotherName("Tally")).toBe("Tally (another way)");
    expect(anotherName("Tally", bolder)).toBe("Tally (bolder)");
    expect(anotherName("Tally (bolder)", DIRECTIONS[0])).toBe("Tally (calmer)");
    expect(anotherName("")).toBe("Untitled app (another way)");
    const long = anotherName("A very long app name that goes on and on and on");
    expect(long.length).toBeLessThanOrEqual(MAX_NAME);
    expect(long.endsWith("… (another way)")).toBe(true);
  });

  it("says nothing of it is published, and has records of its own", async () => {
    const d = await appDraft(), sha = d.app?.turns[1]?.sha as string;
    const from: Draft = { ...d, projectId: "old", id: "tally.app-aaaaaa", version: "1.0.3", teamKey: "theteamskey", sent: [{ version: "1.0.3", turn: d.app?.turns[1]?.id as string, sha, out: ["shared"] }], app: { ...d.app as NonNullable<Draft["app"]>, kept: [sha] } };
    for (const copy of [anotherDraft(from, draftOf("focus")) as Draft, asOwn(from, draftOf("focus"))]) {
      expect(copy.sent).toBeUndefined();
      expect(peopleUse(copy)).toBe(false);
      expect(copy.version).toBe(draftOf("focus").version);
      expect(copy.teamKey).toMatch(/^[a-z0-9]{12}$/);
      expect(copy.teamKey).not.toBe("theteamskey");
      expect(copy.app).toMatchObject({ html: TWO, head: 1, turns: [{}, {}] });
      expect(copy.app?.kept).toBeUndefined();
    }
  });

  it("takes everything else from the app it copies, under the new project's ids", async () => {
    const from = { ...(await appDraft()), projectId: "old", id: "com.acme.old" };
    const copy = anotherDraft(from, { projectId: "new", id: "com.acme.new" }, 0);
    expect(copy?.projectId).toBe("new");
    expect(copy?.id).toBe("com.acme.new");
    expect(copy?.surfaces).toEqual(from.surfaces);
    expect(copy?.app?.turns).toHaveLength(1);
    expect(from.app?.turns).toHaveLength(2);
    expect(anotherDraft(draftOf("focus"), { projectId: "x", id: "y" })).toBeUndefined();
  });
});

describe("Try another way in the chat", () => {
  const smokePassed = (): SmokeResult => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} });
  const memoryKv = (): KvLike => {
    const m = new Map<string, unknown>();
    return { get: async (k) => m.get(k), set: async (k, v) => { m.set(k, v); } };
  };
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { render(null, root); root.remove(); document.getElementById("mini-overlay-root")?.remove(); for (const m of document.querySelectorAll('[role="dialog"]')) m.remove(); });

  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  async function until(check: () => boolean, what: string) {
    for (let i = 0; i < 50; i++) {
      if (check()) return;
      await settle();
    }
    throw new Error(`Timed out waiting for ${what}`);
  }
  const named = (name: string, within: ParentNode = document) =>
    [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
  const press = async (name: string, within?: ParentNode) => {
    const b = named(name, within);
    if (!b) throw new Error(`No button ${name}`);
    await act(async () => { b.click(); });
  };
  function setup(on: boolean, complete = vi.fn(async function* () { yield { type: "done" as const }; })) {
    const store = new Store(memoryKv());
    const model: HostModel = { complete, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) };
    const host: Host = {
      store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
      model, smoke: async () => smokePassed(), settings: () => ({ labsAnother: on }),
    };
    return { store, host, complete };
  }

  it("offers nothing while the switch is off", async () => {
    const { host } = setup(false);
    await act(async () => { render(h(App, { initial: await appDraft(), host }), root); });
    await settle();
    expect(named("Try another way", root)).toBeUndefined();
  });

  it("offers it under the version on show only", async () => {
    const { host } = setup(true);
    await act(async () => { render(h(App, { initial: await appDraft(), host }), root); });
    await settle();
    const turns = root.querySelectorAll(".bd-turn");
    expect(named("Try another way", turns[0] as ParentNode)).toBeUndefined();
    expect(named("Try another way", turns[1] as ParentNode)).toBeDefined();
  });

  it("makes a named copy, opens it, and leaves the app it came from as it was", async () => {
    const { host, store } = setup(true);
    await act(async () => { render(h(App, { initial: await appDraft(), host }), root); });
    await settle();
    await press("Try another way", root.querySelectorAll(".bd-turn")[1] as ParentNode);
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog.textContent).toContain("Tally (another way)");
    await press("Bolder", dialog);
    expect(dialog.querySelector("textarea")?.value).toContain("Make it bolder");
    expect(dialog.textContent).toContain("Tally (bolder)");
    expect(named("Make the copy and ask", dialog)).toBeDefined();
    // A second press on the same direction takes it back off.
    await press("Bolder", dialog);
    expect(dialog.querySelector("textarea")?.value).toBe("");
    await press("Make the copy", dialog);
    await until(() => (root.textContent ?? "").includes("Tally (another way)"), "the copy to open");
    const list = await store.projects();
    expect(list.map((p) => p.name).sort()).toEqual(["Tally", "Tally (another way)"]);
    const copy = list.find((p) => p.name === "Tally (another way)");
    expect((await store.project(copy?.id ?? "")).app?.turns).toHaveLength(2);
    const original = list.find((p) => p.name === "Tally");
    expect((await store.project(original?.id ?? "")).app?.turns).toHaveLength(2);
  });

  it("starts from an earlier version from What changed, and sends the direction there", async () => {
    const { host, store, complete } = setup(true);
    await act(async () => { render(h(App, { initial: await appDraft(), host }), root); });
    await settle();
    await press("Show changes", root.querySelectorAll(".bd-turn")[0] as ParentNode);
    const sheet = document.querySelector('[role="dialog"]') as HTMLElement;
    await press("Try another way from here", sheet);
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog.textContent).toContain("Starts from the version made when you asked: A tally");
    await press("Calmer", dialog);
    await press("Make the copy and ask", dialog);
    await until(() => complete.mock.calls.length > 0, "the direction to be sent");
    const copy = (await store.projects()).find((p) => p.name === "Tally (calmer)");
    expect(copy).toBeDefined();
    expect((await store.project(copy?.id ?? "")).app?.turns[0]?.ask).toBe("A tally");
  });
});
