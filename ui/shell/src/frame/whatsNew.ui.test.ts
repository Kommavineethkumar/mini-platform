// @vitest-environment happy-dom
// Flow UPD-06 in the shell: the restored-session strip counts the tabs that came back and, after an update, offers "What's new
// in 1.4.2", which opens a note with "Got it". When the strip does not show, a toast offers the note instead.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { ResumeStrip, resumeDismissed } from "./ResumeStrip";
import { TOAST_AFTER_MS, WhatsNewMount } from "./WhatsNew";
import { apps, resumeInfo, resumeStripEnabled, toasts } from "../state/store";
import { sidebarEntries } from "../state/sidebar";
import { resetWhatsNewForTests, whatsNew } from "../state/whatsNew";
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
