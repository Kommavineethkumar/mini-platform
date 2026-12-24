// @vitest-environment happy-dom
// Working screen header and More menu (build plan §2, phase U4): six controls with Publish the only filled one, a More menu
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
import { App, type Host } from "../src/ui/App";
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

async function mount(over: Partial<Host> = {}, draft?: Draft) {
  const initial = draft ?? await appDraft();
  await act(async () => { render(h(App, { initial, host: host(over) }), root); });
  await settle();
}

describe("Working screen header", () => {
  it("offers No-code before Undo only with the lab on, keeping the open app", async () => {
    let settings!: (s: Record<string, unknown>) => void;
    const initial = await appDraft();
    await act(async () => { render(h(App, { initial, host: host({ onSettings: (f) => { settings = f; } }), forceOpen: "compose" }), root); });
    const buttons = () => [...root.querySelectorAll<HTMLButtonElement>(".bd-act button")];
    expect(buttons().some((b) => b.textContent === "No-code")).toBe(false);
    await act(async () => { settings({ labsNoCode: true }); });
    expect(buttons().slice(0, 3).map((b) => b.textContent)).toEqual(["No-code", "Undo", "Redo"]);
    await act(async () => { buttons()[0]!.click(); });
    expect(appName()?.textContent?.trim()).toBe("Tally");
  });

  it("has exactly six controls: Apps, the app name, Undo, Redo, More and Publish, and says the version", async () => {
    await mount();
    const controls = [...(head()?.querySelectorAll("button, input") ?? [])];
    expect(controls.map((c) => c.getAttribute("aria-label") ?? c.textContent?.trim())).toEqual(["Apps", "Tally", "Undo", "Redo", "More", "Publish"]);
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
    expect(controls.map((c) => c.getAttribute("aria-label") ?? c.textContent?.trim())).toEqual(["Apps", "New app", "More"]);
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

  it("the app name is renamed in place: Enter keeps the new name, Escape keeps the old one", async () => {
    await mount();
    await act(async () => { appName()?.click(); });
    let field = head()?.querySelector<HTMLInputElement>('input[aria-label="App name"]');
    expect(field).toBeTruthy();
    expect(document.activeElement).toBe(field);
    await act(async () => {
      if (!field) return;
      field.value = "Score";
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(appName()?.textContent?.trim()).toBe("Score");
    expect(document.activeElement).toBe(appName());

    await act(async () => { appName()?.click(); });
    field = head()?.querySelector<HTMLInputElement>('input[aria-label="App name"]');
    await act(async () => {
      if (!field) return;
      field.value = "Nope";
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(appName()?.textContent?.trim()).toBe("Score");
    expect(document.activeElement).toBe(appName());
  });
  it("keeps the name on blur without taking focus from where the person went", async () => {
    await mount();
    await act(async () => { appName()?.click(); });
    const field = head()?.querySelector<HTMLInputElement>('input[aria-label="App name"]');
    const chat = root.querySelector<HTMLTextAreaElement>(".bd-thread-composer textarea");
    expect(field).toBeTruthy();
    expect(chat).toBeTruthy();
    await act(async () => {
      if (!field) return;
      field.value = "Agenda board";
      chat?.focus();
    });
    expect(appName()?.textContent?.trim()).toBe("Agenda board");
    expect(document.activeElement).toBe(chat);
  });
});

describe("More menu", () => {
  it("for an app draft outside an organisation, leaves out the team, page-editing and bot rows", async () => {
    await mount();
    await openMore();
    expect(control("More")?.getAttribute("aria-expanded")).toBe("true");
    const rows = menuRows();
    expect(rows).not.toContain("Share with my team");
    expect(rows).not.toContain("Edit the page");
    expect(rows).not.toContain("Try the bot");
    expect(rows).toEqual(["About this app", "Keyboard shortcuts", "Code", "Export the project"]);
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
    expect(all.map((r) => r.label)).toEqual(expect.arrayContaining(["Share with my team", "Edit the page", "Try the bot"]));
    expect(moreRows({ visual: false, bot: false, org: false })).toHaveLength(6);
  });

  it("the studio's panes an app no longer lists in More are one press away from Code", async () => {
    await mount();
    await openMore();
    await pickRow("Code");
    await settle();
    const side = [...root.querySelectorAll(".bd-side button")].map((b) => b.textContent ?? "");
    for (const pane of ["Widget", "Readiness", "Problems", "Ship"]) expect(side.some((t) => t.includes(pane)), pane).toBe(true);
  });

  const paneRows: [string, string][] = [
    ["Code", "Code"],
    ["Export the project", "Ship"],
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

  it("Share with my team opens the Workshop pane inside an organisation", async () => {
    const store = { subscribe: () => () => {} } as unknown as WorkshopStore;
    await mount({ loadWorkshop: async () => store });
    await openMore();
    expect(menuRows()).toContain("Share with my team");
    await pickRow("Share with my team");
    await settle();
    expect(root.querySelector('.bd-side [aria-current="page"]')?.textContent).toContain("Workshop");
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
  });
});
