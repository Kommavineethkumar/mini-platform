// @vitest-environment happy-dom
// Flow UPD-06 in the shell: the restored-session strip counts the tabs that came back and, after an update, offers "What's new
// in 1.4.2", which opens a note with "Got it". When the strip does not show, a toast offers the note instead. Somebody in a team who comes
// from a Mini without them also reads what is new for a team.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { ResumeStrip, resumeDismissed } from "./ResumeStrip";
import { TOAST_AFTER_MS, WhatsNewMount } from "./WhatsNew";
import { apps, resumeInfo, resumeStripEnabled, toasts } from "../state/store";
import { sidebarEntries } from "../state/sidebar";
import { canDoSheet, closeCanDo } from "../state/canDoStore";
import { peopleOpen } from "../state/peopleHere";
import { contexts } from "../state/store";
import { resetAloneForTests } from "../state/teamSize";
import { paletteCommands, runCommand } from "./commands";
import { rankItems } from "../state/rank";
import { resetWhatsNewForTests, whatsNew, whatsNewOpen } from "../state/whatsNew";
/** The value, or a failed test naming what was missing. */
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const BR = "dev.mini.browser";
const app = (id: string, name: string) => ({ id, enabled: true, version: "1.0.0", scope: { kind: "user" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const btn = (root: HTMLElement, text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const note = { from: "1.4.1", to: "1.4.2", apps: [{ name: "Notes", from: "2.6.0", to: "2.7.0" }], more: 0 };

let root: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, statusText: "OK", json: async () => ({}), text: async () => "{}" }));
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [app(BR, "Browser")];
  resumeInfo.value = { paneNames: ["Browser"], pendingRequests: 0, appIds: [BR] };
  resumeStripEnabled.value = true; resumeDismissed.value = false;
  toasts.value = [];
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); vi.useRealTimers(); vi.unstubAllGlobals();
  resumeInfo.value = null; sidebarEntries.value = []; apps.value = []; toasts.value = []; resetWhatsNewForTests();
  for (const d of document.querySelectorAll(".mini-dialog")) d.remove();
});

describe("the restored-session strip", () => {
  it("counts the restored app's tabs once its rows come in", () => {
    act(() => render(h(ResumeStrip, {}), root));
    expect(root.textContent).toContain("Restored 1 pane: Browser");
    expect(root.textContent).not.toContain("tab");
    act(() => { sidebarEntries.value = [{ appId: BR, id: "t1", kind: "tab", title: "A" }, { appId: BR, id: "t2", kind: "tab", title: "B" }]; });
    expect(root.textContent).toContain("Restored 1 pane: Browser · 2 tabs");
  });
  it("offers What's new after an update and opens the note", () => {
    whatsNew.value = note;
    act(() => render(h("div", {}, h(ResumeStrip, {}), h(WhatsNewMount, {})), root));
    const open = btn(root, "What’s new in 1.4.2");
    expect(open).toBeTruthy();
    act(() => must(open, "What’s new").click());
    const dlg = document.querySelector<HTMLElement>(".mini-dialog");
    expect(dlg?.textContent).toContain("What’s new in Mini 1.4.2");
    expect(dlg?.textContent).toContain("Updated from 1.4.1. Your panes came back as you left them.");
    expect(dlg?.textContent).toContain("Notes 2.6.0 → 2.7.0");
    act(() => must(btn(must(dlg, "dialog"), "Got it"), "Got it").click());
    expect(whatsNew.value).toBeNull();
    expect(document.querySelector(".mini-dialog")).toBeNull();
    expect(btn(root, "What’s new in 1.4.2")).toBeUndefined();
    // With the strip showing, no toast repeats it.
    act(() => { vi.advanceTimersByTime(TOAST_AFTER_MS * 2); });
    expect(toasts.value).toEqual([]);
  });
});

describe("with no strip", () => {
  it("offers the note in a toast instead", () => {
    resumeStripEnabled.value = false;
    whatsNew.value = note;
    act(() => render(h(WhatsNewMount, {}), root));
    act(() => { vi.advanceTimersByTime(TOAST_AFTER_MS + 10); });
    const t = toasts.value.at(-1);
    expect(t?.text).toBe("Mini was updated to 1.4.2");
    expect(t?.action).toBe("What’s new");
    act(() => t?.onAction?.());
    expect(document.querySelector(".mini-dialog")?.textContent).toContain("Notes 2.6.0 → 2.7.0");
  });

  it("does not say the panes came back when nothing was restored", () => {
    resumeInfo.value = null;
    whatsNew.value = note;
    act(() => render(h(WhatsNewMount, {}), root));
    act(() => { vi.advanceTimersByTime(TOAST_AFTER_MS + 10); });
    act(() => toasts.value.at(-1)?.onAction?.());
    const said = document.querySelector(".mini-dialog")?.textContent ?? "";
    expect(said).toContain("Updated from 1.4.1.");
    expect(said).not.toContain("Your panes came back");
  });
});

describe("the command bar", () => {
  const row = () => paletteCommands().find((c) => c.name === "whatsNew");
  it("opens the note after its offer has gone, until it is put away", () => {
    expect(row()?.available?.()).toBe(false);
    whatsNew.value = note; act(() => render(h(WhatsNewMount, {}), root));
    expect(row()?.available?.()).toBe(true);
    act(() => { runCommand("whatsNew"); });
    act(() => must(btn(must(document.querySelector<HTMLElement>(".mini-dialog")), "Got it")).click());
    expect([document.querySelector(".mini-dialog"), row()?.available?.()]).toEqual([null, false]);
  });
  it("finds it by the words people type", () => {
    const rows = paletteCommands().map((c) => ({ id: c.name, kind: "view" as const, title: c.title, sub: c.sub, keywords: c.keywords }));
    for (const q of ["what's new", "what is new"]) expect([q, rankItems(rows, q)[0]?.id]).toEqual([q, "whatsNew"]);
  });
});

describe("what is new for a team", () => {
  const beta = { ...note, from: "0.1.1-beta.2", to: "0.1.1" };
  const be = (role: string) => {
    contexts.value = { active: { account: "acc", org: "org", workspace: "acc/ws" }, local: [], accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Ben" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role, projects: [] }] }] }] } as never;
  };
  const open = (n: typeof note) => { whatsNew.value = n; whatsNewOpen.value = true; act(() => render(h(WhatsNewMount, {}), root)); return must(document.querySelector<HTMLElement>(".mini-dialog")); };
  const rows = (dlg: HTMLElement) => [...dlg.querySelectorAll(".team-list button")].map((b) => b.textContent ?? "");
  beforeEach(() => { resetAloneForTests(); be("member"); });
  afterEach(() => { act(() => { peopleOpen.value = false; closeCanDo(); }); contexts.value = null; });

  it("names four things a team can do now, before the apps", () => {
    const dlg = open(beta), said = dlg.textContent ?? "";
    expect(rows(dlg).map((t) => t.replace(/(now|changed|question|itself).*/, "$1"))).toEqual(["See who is here now", "See what changed", "Ask everyone a question", "Let the next step happen by itself"]);
    expect(said.indexOf("New for your team")).toBeLessThan(said.indexOf("Notes 2.6.0 → 2.7.0"));
  });
  it("opens the thing, and keeps the offer for the others", () => {
    const dlg = open(beta);
    act(() => must(dlg.querySelector<HTMLButtonElement>(".team-list button")).click());
    expect([document.querySelector(".mini-dialog"), peopleOpen.value, whatsNew.value]).toEqual([null, true, beta]);
  });
  it("leads to the whole list", () => {
    act(() => must(btn(open(beta), "What your team can do…")).click());
    expect([whatsNewOpen.value, canDoSheet.value !== null]).toEqual([false, true]);
  });
  it("tells somebody who may only look what they can read", () => {
    be("viewer");
    expect(rows(open(beta)).join(" ")).toContain("See what everyone was asked");
  });
  it("says nothing of it to somebody who had them already, or who is not in a team", () => {
    expect(rows(open({ ...beta, from: "0.1.1-beta.3" }))).toEqual([]);
    act(() => { whatsNewOpen.value = false; contexts.value = null; });
    const dlg = open(beta);
    expect([rows(dlg), btn(dlg, "What your team can do…"), dlg.textContent?.includes("Notes 2.6.0 → 2.7.0")]).toEqual([[], undefined, true]);
  });
});
