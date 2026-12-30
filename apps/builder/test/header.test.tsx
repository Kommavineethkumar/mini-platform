// @vitest-environment happy-dom
// Working screen header and More menu (build plan §2, phase U4): eight controls with Publish the only filled one, a More menu
// that leaves out rows that do not apply, every row opening its pane, and the developer rows under "For developers".
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import type { HostModel } from "../src/core/app/model";
import type { SmokeResult } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import type { WorkshopStore } from "../src/core/workshopStore";
import { App, type Host, type Pane } from "../src/ui/App";
import { moreRows } from "../src/ui/Header";

const header: AppHeader = { name: "Tally", description: "Count things.", icon: "check", permissions: [] };
const page = (label: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tally</title></head><body><main><h1>${label}</h1></main></body></html>`;

/** A draft that already has an html app with two turns, so Undo has somewhere to go. */
async function appDraft(): Promise<Draft> {
  let app = await commit(undefined, { html: page("One"), header, ask: "A tally", status: "done", reply: "@@SAY first reply", at: 1 });
  app = await commit(app, { html: page("Two"), ask: "Call it two", status: "done", reply: "@@SAY second reply", at: 2 });
  return { ...withApp(draftOf("focus"), app), name: "Tally", surfaces: ["main"] };
}

const model: HostModel = {
  complete: async function* () { yield { type: "done" as const }; },
  catalog: async () => ({ access: "ready" as const, model: "Qwen" }),
};
const smokePassed = (): SmokeResult => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} });
const host = (over: Partial<Host> = {}): Host => ({
  store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
  model, smoke: async () => smokePassed(),
  ...over,
});

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); for (const m of document.querySelectorAll('[role="menu"]')) m.remove(); });

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
/** Waits (in act) until `check` holds, failing plainly after a second. */
async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 50; i++) {
    if (check()) return;
    await settle();
  }
  throw new Error(`Timed out waiting for ${what}`);
}
const frameDoc = () => root.querySelector('iframe[title="Your app"]')?.getAttribute("srcdoc") ?? "";
const head = () => root.querySelector<HTMLElement>(".bd-work-head");
const control = (label: string) =>
  [...(head()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === label);
/** The open app's name: the screen's heading, labelled by its own words so a screen reader says which app is open. */
const appName = () => head()?.querySelector<HTMLButtonElement>("h1 > button");
/** The More menu is in a portal, so it is looked up in the whole document. */
const menu = () => document.querySelector<HTMLElement>('[role="menu"]');
const menuRows = () => [...(menu()?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])].map((b) => b.textContent?.trim() ?? "");
const openMore = () => act(async () => { control("More")?.click(); });
const pickRow = (label: string) => act(async () => {
  [...(menu()?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])].find((b) => b.textContent?.trim() === label)?.click();
});

async function mount(over: Partial<Host> = {}, draft?: Draft, forceOpen?: Pane) {
  const initial = draft ?? await appDraft();
  await act(async () => { render(h(App, { initial, host: host(over), ...(forceOpen ? { forceOpen } : {}) }), root); });
  await settle();
}

describe("Working screen header", () => {
  it("offers No-code before Undo only with the lab on, keeping the open app", async () => {
    let settings!: (s: Record<string, unknown>) => void;
    const initial = await appDraft();
    await act(async () => { render(h(App, { initial, host: host({ onSettings: (f) => { settings = f; } }), forceOpen: "compose" }), root); });
    const buttons = () => [...root.querySelectorAll<HTMLButtonElement>(".bd-act button")];
    expect(buttons().some((b) => b.textContent === "Change it by chatting")).toBe(false);
    await act(async () => { settings({ labsNoCode: true }); });
    expect(buttons().slice(0, 3).map((b) => b.textContent)).toEqual(["Change it by chatting", "Undo", "Redo"]);
    await act(async () => { buttons()[0].click(); });
    expect(appName()?.textContent?.trim()).toBe("Tally");
  });

  it("has exactly eight controls: Apps, the app name, its version, Undo, Redo, More, Vibe check and Publish, and says the version", async () => {
    await mount();
    const controls = [...(head()?.querySelectorAll("button, input") ?? [])];
    expect(controls.map((c) => c.getAttribute("aria-label") ?? c.textContent?.trim())).toEqual(["Apps", "Tally", "Version 2", "Undo", "Redo", "More", "Vibe check", "Publish"]);
    expect(appName()?.textContent?.trim()).toBe("Tally");
    expect(head()?.querySelector(".bd-work-version")?.textContent).toBe("Version 2");
    await act(async () => { control("Undo")?.click(); });
    expect(head()?.querySelector(".bd-work-version")?.textContent).toBe("Version 1");
  });

  it("offers nothing to undo, publish or open before there is an app", async () => {
    await mount({ model: { ...model, complete: async function* () { await new Promise(() => {}); yield { type: "done" as const }; } } }, draftOf("focus"));
    const ask = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Describe your app"]');
    await act(async () => { if (ask) { ask.value = "A tally counter"; ask.dispatchEvent(new Event("input", { bubbles: true })); } });
    await act(async () => { [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Make it")?.click(); });
    await settle();
    const controls = [...(head()?.querySelectorAll("button, input") ?? [])];
    expect(controls.map((c) => c.getAttribute("aria-label") ?? c.textContent?.trim())).toEqual(["Apps", "Tally counter", "More"]);
    await openMore();
    expect(menuRows()).toEqual(["Keyboard shortcuts"]);
  });

  it("Publish is the only filled button on the screen", async () => {
    await mount();
    const primary = [...root.querySelectorAll(".primary")];
    expect(primary).toHaveLength(1);
    expect(primary[0]?.textContent?.trim()).toBe("Publish");
  });

  it("Undo and Redo walk the app's turns and are disabled at the ends", async () => {
    await mount();
    await until(() => frameDoc().includes("<h1>Two</h1>"), "the app on the stage");
    expect(control("Redo")?.disabled).toBe(true);
    expect(control("Undo")?.disabled).toBe(false);
    await act(async () => { control("Undo")?.click(); });
    await settle();
    expect(control("Undo")?.disabled).toBe(true);
    expect(control("Redo")?.disabled).toBe(false);
    await until(() => frameDoc().includes("<h1>One</h1>"), "the first turn's app on the stage");
    await act(async () => { control("Redo")?.click(); });
    await settle();
    expect(control("Redo")?.disabled).toBe(true);
    await until(() => frameDoc().includes("<h1>Two</h1>"), "the second turn's app on the stage");
  });

  it("the app name opens Name and icon: Save keeps both as one step, and Undo takes them back", async () => {
    await mount();
    const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
    const field = () => dialog()?.querySelector<HTMLInputElement>("input") ?? null;
    const inDialog = (name: string) => [...(dialog()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
    const before = appName()?.textContent?.trim();
    const icon = () => head()?.querySelector(".bd-work-name img")?.getAttribute("src");
    const drawn = icon();
    await act(async () => { appName()?.click(); });
    await until(() => field() !== null, "Name and icon");
    expect(document.activeElement).toBe(field());
    expect(inDialog("Save")?.disabled).toBe(true);
    await act(async () => {
      const f = field();
      if (!f) return;
      f.value = "Score";
      f.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { inDialog("Truck")?.click(); });
    expect(inDialog("Truck")?.getAttribute("aria-pressed")).toBe("true");
    await act(async () => { inDialog("Save")?.click(); });
    await until(() => appName()?.textContent?.trim() === "Score", "the new name");
    expect(dialog()).toBeNull();
    expect(icon()).not.toBe(drawn);
    await act(async () => { control("Undo")?.click(); });
    await settle();
    expect(appName()?.textContent?.trim()).toBe(before);
    expect(icon()).toBe(drawn);
  });

  it("Cancel and an empty name change nothing", async () => {
    await mount();
    const before = appName()?.textContent?.trim();
    await act(async () => { appName()?.click(); });
    await until(() => document.querySelector('[role="dialog"] input') !== null, "Name and icon");
    await act(async () => {
      const f = document.querySelector<HTMLInputElement>('[role="dialog"] input');
      if (!f) return;
      f.value = "  ";
      f.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const press = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent?.trim() === name);
    expect(press("Save")?.disabled).toBe(true);
    await act(async () => { press("Cancel")?.click(); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(appName()?.textContent?.trim()).toBe(before);
  });
});

describe("More menu", () => {
  it("for an app draft outside a project, leaves out the reviews, page-editing and bot rows", async () => {
    await mount({ loadWorkshop: async () => ({ subscribe: () => () => {} }) as unknown as WorkshopStore });
    await openMore();
    expect(control("More")?.getAttribute("aria-expanded")).toBe("true");
    const rows = menuRows();
    expect(rows).not.toContain("Project reviews");
    expect(rows).not.toContain("Edit the page");
    expect(rows).not.toContain("Try the bot");
    expect(rows).toEqual(["About this app", "History", "Keyboard shortcuts", "Code", "Export the project"]);
  });

  it("puts the developer rows under a \"For developers\" separator", async () => {
    await mount();
    await openMore();
    const dev = menu()?.querySelector<HTMLElement>('[role="group"][aria-label="For developers"]');
    expect(dev?.textContent).toContain("For developers");
    expect([...(dev?.querySelectorAll('[role="menuitem"]') ?? [])].map((b) => b.textContent?.trim())).toEqual(["Code", "Export the project"]);
    expect(dev?.previousElementSibling?.getAttribute("role")).toBe("separator");
  });

  it("never has more than ten rows, and shows the team, page and bot rows when they apply", () => {
    const all = moreRows({ visual: true, bot: true, org: true });
    expect(all.length).toBeLessThanOrEqual(10);
    expect(all.map((r) => r.label)).toEqual(expect.arrayContaining(["Project reviews", "Edit the page", "Try the bot"]));
    expect(moreRows({ visual: false, bot: false, org: false })).toHaveLength(6);
    const app = moreRows({ visual: false, bot: false, org: true, send: true, app: true, team: "show", carry: true });
    expect(app.length).toBeLessThanOrEqual(10);
    expect(app.map((r) => r.label)).toContain("Move or copy to another workspace…");
    expect(moreRows({ visual: false, bot: false, org: true, app: true }).map((r) => r.label)).not.toContain("Move or copy to another workspace…");
  });

  it("the studio's panes an app no longer lists in More are one press away from Code", async () => {
    await mount();
    await openMore();
    await pickRow("Code");
    await settle();
    const side = [...root.querySelectorAll(".bd-side button")].map((b) => b.textContent ?? "");
    for (const pane of ["Home widget", "Check before sharing", "What it can access", "Export the project"]) expect(side.some((t) => t.includes(pane)), pane).toBe(true);
  });

  it("the studio's pages are about the app itself, never about the template its draft started from", async () => {
    await mount();
    await openMore();
    await pickRow("Code");
    await settle();
    const side = () => [...root.querySelectorAll<HTMLButtonElement>(".bd-side button")];
    const open = async (name: string) => { await act(async () => { side().find((b) => b.textContent?.startsWith(name))?.click(); }); await settle(); };
    // The page itself, and not the focus timer's files: typing there changed nothing in the app.
    expect(root.querySelector('[aria-label="index.html, read only"]')?.textContent).toBe(page("Two"));
    expect(root.querySelector(".bd-body")?.textContent).not.toContain("defineWorker");
    // The page of blocks can't hold an app from the chat: each press there threw.
    expect(side().map((b) => b.textContent)).not.toContain("Edit the page");
    await open("Set up your app");
    await until(() => root.querySelector<HTMLTextAreaElement>(".bd-cols textarea") !== null, "the page to set it up");
    expect(root.querySelector<HTMLTextAreaElement>(".bd-cols textarea")?.value).toBe("Count things.");
    expect(root.querySelector(".bd-cols")?.textContent).not.toContain("Focus timer");
    await open("Home widget");
    expect(root.querySelector(".bd-body")?.textContent).toContain("made in the chat");
  });

  it("a link to the page of blocks says where an app from the chat is changed", async () => {
    await mount({}, undefined, "visual");
    expect(root.querySelector('[aria-label="Visual studio"]')).toBeNull();
    expect(root.querySelector(".bd-body")?.textContent).toContain("This app is changed in the chat");
  });

  const paneRows: [string, string][] = [
    ["Code", "Code"],
    ["Export the project", "Export the project"],
  ];
  it.each(paneRows)("%s opens its pane, marked current, and Back to chat returns", async (row, pane) => {
    await mount();
    await openMore();
    await pickRow(row);
    await settle();
    expect(menu()).toBeNull();
    expect(head()).toBeNull();
    const current = root.querySelector('.bd-side [aria-current="page"]');
    expect(current?.textContent).toContain(pane);
    expect(root.querySelectorAll('.bd-side [aria-current="page"]')).toHaveLength(1);
    await act(async () => { [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Back to chat")?.click(); });
    expect(head()).toBeTruthy();
  });

  it("Project reviews opens the Workshop pane in an organisation project, and is not offered anywhere else", async () => {
    const store = { subscribe: () => () => {} } as unknown as WorkshopStore;
    await mount({ loadWorkshop: async () => store, inProject: true });
    await openMore();
    expect(menuRows()).toContain("Project reviews");
    await pickRow("Project reviews");
    await settle();
    expect(root.querySelector('.bd-side [aria-current="page"]')?.textContent).toContain("Project reviews");
  });

  it("opens on Start with No-code enabled, and Apps comes back to it", async () => {
    await mount({ settings: () => ({ labsNoCode: true }) });
    expect(root.querySelector(".bd-start")).toBeTruthy();
    expect(head()).toBeNull();
    const resume = root.querySelector<HTMLButtonElement>(".bd-start-continue");
    expect(resume?.textContent).toContain("Tally");
    await act(async () => { resume!.click(); });
    expect(appName()?.textContent?.trim()).toBe("Tally");
    await act(async () => { control("Apps")?.click(); });
    expect(root.querySelector(".bd-start")).toBeTruthy();
  });

  it("Apps goes to the Start screen, where the other apps and a new one are", async () => {
    await mount();
    await act(async () => { control("Apps")?.click(); });
    expect(root.querySelector(".bd-start")).toBeTruthy();
    expect(head()).toBeNull();
  });

  it("Code keeps the model's last reply, collapsed", async () => {
    await mount();
    await openMore();
    await pickRow("Code");
    await settle();
    const last = root.querySelector<HTMLDetailsElement>("details.bd-last");
    expect(last?.open).toBe(false);
    expect(last?.querySelector("summary")?.textContent).toBe("Last reply");
    expect(last?.querySelector("pre")?.textContent).toBe("@@SAY second reply");
    expect(last?.querySelector("pre")?.tabIndex).toBe(0); // it scrolls, so it takes the keyboard
  });
});
