// @vitest-environment happy-dom
// The no-code path's polish: Start's "Your apps" (open, rename, delete with a confirm), the template entry on Start, the honest
// build steps, follow-up ideas, Show changes and Go back to this version, the keyboard shortcuts, and the device sizes.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { changeLines, partsOf, turnChanges } from "../src/core/app/changes";
import { PROGRESS } from "../src/core/app/engine";
import type { AppHeader } from "../src/core/app/format";
import { canGoTo, commit, goTo, withApp } from "../src/core/app/history";
import type { HostModel } from "../src/core/app/model";
import type { SmokeResult } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";
import { FOLLOW_UPS } from "../src/core/examples";
import { type KvLike, Store } from "../src/core/persist";
import type { Draft, Turn } from "../src/core/types";
import { App, type Host } from "../src/ui/App";
import { BuildStage, BuildSteps, stepOf } from "../src/ui/BuildProgress";
import { StartScreen, editedAgo } from "../src/ui/StartScreen";
import { Thread } from "../src/ui/Thread";
import { shortcutOf } from "../src/ui/useShortcuts";

const header: AppHeader = { name: "Tally", description: "Count things.", icon: "check", permissions: [] };
const page = (body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tally</title></head><body><main>${body}</main></body></html>`;

async function appDraft(): Promise<Draft> {
  let app = await commit(undefined, { html: page("<h1>One</h1><button>Add</button>"), header, ask: "A tally", status: "done", at: 1 });
  app = await commit(app, { html: page('<h1>One</h1><button>Add</button><button>Reset</button><input placeholder="Search">'), ask: "Add reset and search", status: "done", say: "Added Reset and a search box.", at: 2 });
  return { ...withApp(draftOf("focus"), app), name: "Tally", surfaces: ["main"] };
}

const model: HostModel = {
  complete: async function* () { yield { type: "done" as const }; },
  catalog: async () => ({ access: "ready" as const, model: "Qwen" }),
};
const smokePassed = (): SmokeResult => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} });
const host = (over: Partial<Host> = {}): Host => ({
  store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
  model, smoke: async () => smokePassed(), ...over,
});
/** A kv in memory, so the store keeps what it writes as a real one does. */
const memoryKv = (): KvLike => {
  const m = new Map<string, unknown>();
  return { get: async (k) => m.get(k), set: async (k, v) => { m.set(k, v); } };
};

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); document.getElementById("mini-overlay-root")?.remove(); for (const m of document.querySelectorAll('[role="menu"], [role="dialog"], [role="alertdialog"]')) m.remove(); });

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
const press = async (name: string, within: ParentNode = document) => {
  const b = named(name, within);
  if (!b) throw new Error(`No "${name}" button`);
  await act(async () => { b.click(); });
};

describe("Start › Your apps", () => {
  it("lists the kept apps with when each was edited, and says so plainly when there are none", async () => {
    const onOpenApp = vi.fn();
    const now = Date.now();
    await act(async () => {
      render(h(StartScreen, { model: { access: "ready" }, onSend: () => {}, onContinue: () => {}, onOpenApp,
        apps: [{ id: "a", name: "Chores", blueprint: "focus", updatedAt: now }, { id: "b", name: "", blueprint: "focus", updatedAt: now }] }), root);
    });
    const cards = [...root.querySelectorAll(".bd-app")];
    expect(cards.map((c) => c.querySelector(".bd-app-name")?.textContent)).toEqual(["Chores", "Untitled app"]);
    expect(cards[0]?.textContent).toContain("Edited just now");
    await act(async () => { root.querySelector<HTMLButtonElement>(".bd-app-open")?.click(); });
    expect(onOpenApp).toHaveBeenCalledWith("a");
    render(null, root);
    await act(async () => { render(h(StartScreen, { model: null, onSend: () => {}, onContinue: () => {}, apps: [] }), root); });
    expect(root.textContent).toContain("Apps you make are kept here");
  });

  it("says when an app was edited in plain words", () => {
    const now = Date.UTC(2026, 11, 17, 12);
    expect(editedAgo(now - 5 * 60_000, now)).toBe("Edited 5 min ago");
    expect(editedAgo(now - 30 * 3600_000, now)).toBe("Edited yesterday");
  });

  it("opens Name and icon from the row menu and deletes only after a confirm that names the app", async () => {
    const onNameApp = vi.fn();
    const onDeleteApp = vi.fn();
    await act(async () => {
      render(h(StartScreen, { model: null, onSend: () => {}, onContinue: () => {}, onNameApp, onDeleteApp,
        apps: [{ id: "a", name: "Chores", blueprint: "focus", updatedAt: Date.now() }] }), root);
    });
    await press("More for Chores");
    await press("Name and icon…");
    expect(onNameApp).toHaveBeenCalledWith("a");

    await press("More for Chores");
    await press("Delete…");
    const dialog = document.querySelector('[role="alertdialog"]');
    expect(dialog?.textContent).toContain("Delete Chores?");
    expect(dialog?.textContent).toContain("every version of it");
    expect(onDeleteApp).not.toHaveBeenCalled();
    await press("Delete app");
    expect(onDeleteApp).toHaveBeenCalledWith("a");
  });

  it("in the App: opens a kept app on the working screen, and a deleted one leaves the list", async () => {
    const store = new Store(memoryKv());
    const kept = { ...(await appDraft()), projectId: "p1", name: "Tally" };
    await store.save(kept);
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ store }) }), root); });
    await until(() => root.querySelector(".bd-app") !== null, "the apps list");
    await act(async () => { root.querySelector<HTMLButtonElement>(".bd-app-open")?.click(); });
    await until(() => root.querySelector(".bd-working") !== null, "the working screen");
    expect(root.querySelector(".bd-work-name")?.textContent).toBe("Tally");

    render(null, root);
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ store }) }), root); });
    await until(() => root.querySelector(".bd-app") !== null, "the apps list");
    await press("More for Tally");
    await press("Delete…");
    await press("Delete app");
    await until(() => root.querySelector(".bd-app") === null, "the app to leave the list");
    expect((await store.projects()).some((p) => p.id === "p1")).toBe(false);
    await expect(store.project("p1")).rejects.toThrow();
    // The toast's Undo puts it back, with its name and its app.
    await until(() => [...document.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Undo"), "the Undo toast");
    expect(document.body.textContent).toContain("Deleted Tally");
    await act(async () => { [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Undo")!.click(); });
    await until(() => root.querySelector(".bd-app") !== null, "the app to come back");
    expect((await store.project("p1")).name).toBe("Tally");
  });

  it("in the App: the open app can be renamed and deleted from its card, and a delete is not undone by a late save", async () => {
    const store = new Store(memoryKv());
    const kept = { ...(await appDraft()), projectId: "p1", name: "Tally" };
    await store.save(kept);
    await act(async () => { render(h(App, { initial: kept, host: host({ store, settings: () => ({ labsNoCode: true }) }) }), root); });
    await until(() => root.querySelector(".bd-app-now") !== null, "the open app's card");
    await press("More for Tally");
    await press("Name and icon…");
    await until(() => document.querySelector('[role="dialog"] input') !== null, "Name and icon");
    await act(async () => {
      const field = document.querySelector<HTMLInputElement>('[role="dialog"] input');
      if (!field) return;
      field.value = "Head count";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await press("Save");
    await until(() => root.querySelector(".bd-app-name")?.textContent === "Head count", "the new name");
    await press("More for Head count");
    await press("Delete…");
    await press("Delete app");
    await until(() => root.querySelector(".bd-app") === null, "the app to leave the list");
    expect(root.querySelector(".bd-start-continue")).toBeNull();
    await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
    expect((await store.projects()).some((p) => p.id === "p1")).toBe(false);
    await press("Undo");
    await until(() => root.querySelector(".bd-app-name")?.textContent === "Head count", "the app to come back");
  });

  it("Start from a template opens the template picker (moved from the More menu)", async () => {
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host() }), root); });
    await press("Start from a template");
    await until(() => root.querySelector(".bd-start") === null && document.querySelector('[role="dialog"]') !== null, "the template picker");
    expect(root.querySelector('.bd-side [aria-current="page"]')?.textContent).toContain("Set up your app");
    // Leaving the picker without choosing goes back to where it was opened from.
    await press("Cancel");
    expect(root.querySelector(".bd-start")).not.toBeNull();
  });
});

describe("the stage while the first version is made", () => {
  it("says what the app will do once the plan is known, from the plan's own lines", async () => {
    const plan = "APP: Team leave\nFEATURES:\n- Book time off\n- See who is away\nDATA:\n- app:leave holds the rows";
    await act(async () => { render(h(BuildStage, { step: "writing", plan }), root); });
    expect([...root.querySelectorAll(".bd-build-plan li")].map((l) => l.textContent)).toEqual(["Book time off", "See who is away"]);
    expect(root.textContent).not.toContain("app:leave");
    await act(async () => { render(h(BuildStage, { step: "reading" }), root); });
    expect(root.querySelector(".bd-build-plan")).toBeNull();
    expect(root.querySelector(".bd-build-ghost")).toBeTruthy();
  });
});

describe("Store rename and remove", () => {
  it("renames in the payload and the list, and removes both", async () => {
    const store = new Store(memoryKv());
    const d = await store.create("Old");
    if (!d.projectId) throw new Error("no project id");
    await store.rename(d.projectId, "New");
    expect((await store.project(d.projectId)).name).toBe("New");
    expect((await store.projects()).find((p) => p.id === d.projectId)?.name).toBe("New");
    await store.remove(d.projectId);
    expect((await store.projects()).find((p) => p.id === d.projectId)).toBeUndefined();
    // Builder opened on it; next time it opens on the first blueprint.
    expect((await store.open()).projectId).toBeUndefined();
  });
});

describe("history › go back to a version", () => {
  it("goes back to an earlier kept turn, keeping the later ones to redo", async () => {
    const app = (await appDraft()).app;
    if (!app) throw new Error("no app");
    expect(canGoTo(app, 0)).toBe(true);
    expect(canGoTo(app, 1)).toBe(false);
    const back = goTo(app, 0);
    expect(back.head).toBe(0);
    expect(back.turns).toHaveLength(2);
    expect(back.html).toContain("<h1>One</h1>");
    expect(canGoTo({ ...app, snapshots: {} }, 0)).toBe(false);
  });
});

describe("what changed", () => {
  it("names the headings, buttons and fields a turn added or removed", async () => {
    const app = (await appDraft()).app;
    if (!app) throw new Error("no app");
    expect(changeLines(turnChanges(app, 0))).toEqual(["Made the first version of the app."]);
    expect(changeLines(turnChanges(app, 1))).toEqual(['Added the button "Reset"', 'Added the field "Search"']);
    expect(partsOf(page('<label for="n">Name</label><input id="n">')).map((p) => p.text)).toEqual(["Name"]);
    expect(changeLines({ kind: "parts", added: [], removed: [] })[0]).toContain("how the app looks or works");
  });

  for (const missing of ["before", "after", "both"] as const) {
    it(`doesn't guess which version is missing (${missing})`, async () => {
      const app = (await appDraft()).app;
      if (!app) throw new Error("no app");
      const { parent, sha } = app.turns[1];
      if (!parent || parent === sha) throw new Error("missing distinct snapshots in the fixture");
      const remove = missing === "before" ? [parent] : missing === "after" ? [sha] : [parent, sha];
      const snapshots = Object.fromEntries(Object.entries(app.snapshots).filter(([id]) => !remove.includes(id)));
      expect(changeLines(turnChanges({ ...app, snapshots }, 1))).toEqual([
        "Builder doesn't have both versions to compare, so it can't show what changed.",
      ]);
    });
  }

  it("Show changes in the thread opens the sheet, and Go back to this version moves the app", async () => {
    await act(async () => { render(h(App, { initial: await appDraft(), host: host() }), root); });
    await settle();
    const turns = root.querySelectorAll(".bd-turn");
    await press("Show changes", turns[1] as ParentNode);
    const sheet = document.querySelector('[role="dialog"]');
    expect(sheet?.textContent).toContain("What changed");
    expect(sheet?.textContent).toContain('Added the button "Reset"');
    await press("Close", sheet as ParentNode);
    await press("Go back to this version", root.querySelectorAll(".bd-turn")[0] as ParentNode);
    await until(() => root.querySelectorAll(".bd-turn")[1]?.textContent?.includes("Undone") ?? false, "the later turn undone");
    // The way forward is on the version itself, too.
    await press("Bring back this version", root.querySelectorAll(".bd-turn")[1] as ParentNode);
    await until(() => root.querySelectorAll(".bd-turn")[1]?.textContent?.includes("On screen") ?? false, "the later version on screen again");
    await press("Go back to this version", root.querySelectorAll(".bd-turn")[0] as ParentNode);
    await until(() => root.querySelectorAll(".bd-turn")[1]?.textContent?.includes("Undone") ?? false, "the later turn undone again");
    expect(named("Redo", root)?.disabled).toBe(false);
  });
});

describe("build steps", () => {
  it("map the engine's real progress lines, and say each state in words", () => {
    expect(stepOf(PROGRESS.reading)).toBe("reading");
    expect(stepOf(`${PROGRESS.writing} (40 lines)`)).toBe("writing");
    expect(stepOf(PROGRESS.editMiss)).toBe("fixing");
    expect(stepOf(PROGRESS.done)).toBeUndefined();
    act(() => { render(h(BuildSteps, { step: "checking" }), root); });
    const rows = [...root.querySelectorAll(".bd-step")];
    expect(rows.map((r) => r.getAttribute("data-state"))).toEqual(["done", "done", "now"]);
    expect(rows[2]?.getAttribute("aria-current")).toBe("step");
    expect(rows[0]?.textContent).toContain("done");
  });
});

describe("follow-up ideas", () => {
  const turn = (over: Partial<Turn> = {}): Turn => ({ id: "a", at: 1, ask: "A tally", sha: "s", status: "done", fixes: 0, added: [], ...over });
  it("show under a finished turn, fill the box without sending, and hide while a change runs or after a failure", async () => {
    const onSend = vi.fn();
    act(() => { render(h(Thread, { turns: [turn()], head: 0, onSend, onStop: () => {} }), root); });
    const group = root.querySelector('[role="group"][aria-label="Ideas for a next change"]');
    expect([...(group?.querySelectorAll("button") ?? [])].map((b) => b.textContent?.trim())).toEqual([...FOLLOW_UPS]);
    await act(async () => { group?.querySelector("button")?.click(); });
    const box = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ask for a change"]');
    expect(box?.value).toBe(FOLLOW_UPS[0]);
    expect(document.activeElement).toBe(box);
    expect(onSend).not.toHaveBeenCalled();
    render(null, root);
    act(() => { render(h(Thread, { turns: [turn({ status: "failed" })], head: 0, onSend, onStop: () => {} }), root); });
    expect(root.querySelector('[aria-label="Ideas for a next change"]')).toBeNull();
    act(() => { render(h(Thread, { turns: [turn()], head: 0, running: { ask: "More" }, onSend, onStop: () => {} }), root); });
    expect(root.querySelector('[aria-label="Ideas for a next change"]')).toBeNull();
  });
});

describe("keyboard shortcuts and the stage", () => {
  it("reads / and ? as plain keys", () => {
    expect(shortcutOf(new KeyboardEvent("keydown", { key: "/" }))).toBe("focus");
    expect(shortcutOf(new KeyboardEvent("keydown", { key: "?" }))).toBe("help");
    expect(shortcutOf(new KeyboardEvent("keydown", { key: "/", metaKey: true }))).toBeNull();
  });

  it("? and More › Keyboard shortcuts open the list; / goes to the chat box", async () => {
    await act(async () => { render(h(App, { initial: await appDraft(), host: host() }), root); });
    await settle();
    await act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "?", bubbles: true, cancelable: true })); });
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Keyboard shortcuts");
    await press("Close", document.querySelector('[role="dialog"]') as ParentNode);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await press("More", root.querySelector(".bd-work-head") as ParentNode);
    const row = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.trim() === "Keyboard shortcuts");
    await act(async () => { row?.click(); });
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Undo the last change");
    expect(root.querySelector(".bd-working")).toBeTruthy();
    await press("Close", document.querySelector('[role="dialog"]') as ParentNode);
    await act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(root.querySelector(".bd-thread-composer textarea"));
  });

  it("offers Phone, Tablet and Wide with a label of the width, and Reload", async () => {
    await act(async () => { render(h(App, { initial: await appDraft(), host: host() }), root); });
    await until(() => root.querySelector(".bd-stage-view") !== null, "the stage");
    const size = (n: string) => [...root.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent?.trim() === n);
    // Wide is the whole pane, which the switch says already; a phone or a tablet says its width.
    expect(root.querySelector(".bd-stage-size")?.textContent).toBe("");
    // The label and the switch it names are one unit, so a narrow bar never puts them on different rows.
    const device = root.querySelector(".bd-stage-device");
    expect(device?.querySelector(".bd-stage-size")).toBeTruthy();
    expect(device?.querySelector('[role="radiogroup"]')).toBeTruthy();
    await act(async () => { size("Tablet")?.click(); });
    expect(root.querySelector(".bd-stage-view")?.classList.contains("tablet")).toBe(true);
    expect(root.querySelector(".bd-stage-size")?.textContent).toBe("768 px wide");
    expect(named("Reload the app", root)).toBeTruthy();
  });

  it("Undo and Redo are labelled buttons with their shortcuts in the tooltip, not arrows", async () => {
    await act(async () => { render(h(App, { initial: await appDraft(), host: host() }), root); });
    await settle();
    const undoBtn = named("Undo", root.querySelector(".bd-work-head") as ParentNode);
    expect(undoBtn?.textContent?.trim()).toBe("Undo");
    expect(undoBtn?.querySelector("svg")).toBeNull();
    expect(undoBtn?.title).toMatch(/Undo the last change \((⌘Z|Ctrl\+Z)\)/);
  });
});

describe("Duplicate in the App", () => {
  it("keeps a copy named '<name> copy' and offers to open it", async () => {
    const store = new Store(memoryKv());
    await store.save({ ...draftOf("focus"), projectId: "p1", name: "Tally" });
    await store.save({ ...draftOf("focus"), projectId: "p0", name: "Other" });
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ store }) }), root); });
    await until(() => root.querySelector('[aria-label="More for Tally"]') !== null, "Tally in the list");
    await press("More for Tally");
    await press("Duplicate");
    await until(() => (document.body.textContent ?? "").includes("Made Tally copy"), "the toast");
    expect((await store.projects()).some((p) => p.name === "Tally copy")).toBe(true);
    expect((await store.project("p1")).name).toBe("Tally");
  });
  it("keeps the records a team shares in the first one, and what was published of it, out of the copy", async () => {
    const store = new Store(memoryKv());
    await store.save({ ...draftOf("focus"), projectId: "p1", name: "Tally", version: "1.0.3", teamKey: "theteamskey", sent: [{ version: "1.0.3", turn: "t", out: ["shared"] }] });
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ store }) }), root); });
    await until(() => root.querySelector('[aria-label="More for Tally"]') !== null, "Tally in the list");
    await press("More for Tally");
    await press("Duplicate");
    await until(() => (document.body.textContent ?? "").includes("Made Tally copy"), "the toast");
    const copy = await store.project((await store.projects()).find((p) => p.name === "Tally copy")?.id ?? "");
    expect(copy.teamKey).not.toBe("theteamskey");
    expect(copy.sent).toBeUndefined();
    expect(await store.project("p1")).toMatchObject({ teamKey: "theteamskey", sent: [{ version: "1.0.3" }] });
  });
});
