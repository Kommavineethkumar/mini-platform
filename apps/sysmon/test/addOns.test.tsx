// @vitest-environment happy-dom
// Opened from the shell's Add-on performance warning (LIB-15, D32): the hand-off is read strictly, the add-ons' own parts of
// Mini are marked on Numbers, and the note says plainly when Mini has no separate numbers for them.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Live } from "../src/live";
import { App } from "../src/ui/App";
import type { Actions } from "../src/ui/Diagnostics";
import { addOnFocusFrom, focusGroups, focusNote, type AddOnFocus } from "../src/core/addOns";
import type { MetricsGroup } from "../src/core/types";
import { fakeDeps, snapshot } from "./fixtures";

const EDITOR = "dev.mini.editor";
const focus: AddOnFocus = { host: EDITOR, hostName: "Editor", apps: [{ id: "dev.x.blame", name: "Blame" }, { id: "dev.x.outline", name: "Outline" }, { id: "dev.x.todo", name: "Todo list" }] };
const group = (id: string, appId: string | null): MetricsGroup => ({ id, kind: "webview", label: id, appId, processes: 1, cpu: 1, rssBytes: 10 * 1024 * 1024, procs: [] });

describe("the hand-off", () => {
  it("takes ids and names only, and ignores anything malformed", () => {
    expect(addOnFocusFrom({ addOns: { host: EDITOR, hostName: "Editor", apps: [{ id: "dev.x.blame", name: "Blame" }] } })).toEqual({ host: EDITOR, hostName: "Editor", apps: [{ id: "dev.x.blame", name: "Blame" }] });
    // A missing name falls back to the id; a bad id or a repeat is dropped; a bad host or no add-ons is no hand-off.
    expect(addOnFocusFrom({ addOns: { host: EDITOR, apps: [{ id: "dev.x.blame" }, { id: "dev.x.blame" }, { id: "<script>" }, null] } })).toEqual({ host: EDITOR, hostName: EDITOR, apps: [{ id: "dev.x.blame", name: "dev.x.blame" }] });
    expect(addOnFocusFrom({ addOns: { host: "../etc", apps: [{ id: "dev.x.blame" }] } })).toBeNull();
    expect(addOnFocusFrom({ addOns: { host: EDITOR, apps: [] } })).toBeNull();
    expect(addOnFocusFrom({ path: "x" })).toBeNull();
    expect(addOnFocusFrom(undefined)).toBeNull();
    const many = Array.from({ length: 40 }, (_, i) => ({ id: `dev.x.a${i}`, name: "A" }));
    expect(addOnFocusFrom({ addOns: { host: EDITOR, apps: many } })?.apps).toHaveLength(32);
  });

  it("marks the parts of Mini that belong to the add-ons, and says when there are none", () => {
    expect(focusGroups([group("host", null), group("webview:dev.x.blame", "dev.x.blame"), group("webview:dev.mini.editor", EDITOR)], focus)).toEqual(["webview:dev.x.blame"]);
    expect(focusNote(focus, 1)).toEqual({ title: "Add-ons running in Editor: Blame, Outline and Todo list.", body: "Their rows are marked in Processes below. Turn one off in Editor’s settings, under Add-ons." });
    expect(focusNote(focus, 0).body).toContain("Mini reports no separate numbers for them");
    expect(focusNote({ ...focus, apps: focus.apps.slice(0, 1) }, 0).title).toBe("Add-ons running in Editor: Blame.");
  });
});

describe("Diagnostics opened on an app's add-ons", () => {
  const host = document.createElement("div");
  document.body.append(host);
  afterEach(() => render(null, host));
  const actions: Actions = { copy: vi.fn(async () => true), openCacheFolder: vi.fn(async () => {}), clearCaches: vi.fn(async () => ({ freedBytes: 0, folders: 0, skippedRunning: [] })) };
  async function mount(addOns: AddOnFocus | null, pond = false) {
    const base = snapshot();
    const snap = snapshot({ groups: [...base.groups, group("webview:dev.x.blame", "dev.x.blame")] });
    const f = fakeDeps([snap, snap]);
    const live = new Live(f.deps);
    await live.start();
    await act(() => { render(<App mode="diagnostics" live={live} actions={actions} appVersion="1" openDiagnostics={() => {}} pond={pond} addOns={addOns} />, host); });
  }
  const note = () => host.querySelector<HTMLElement>('[data-testid="addon-focus"]');

  it("marks the add-on's row, says which add-ons, and the note can be closed", async () => {
    await mount(focus);
    expect(note()?.textContent).toContain("Add-ons running in Editor: Blame, Outline and Todo list.");
    expect([...host.querySelectorAll("tr[data-addon-mark]")].map((r) => r.getAttribute("data-group"))).toEqual(["webview:dev.x.blame"]);
    // Marked in words too, not by colour alone.
    expect(host.querySelector("tr[data-addon-mark] th")?.textContent).toContain("add-on in Editor");
    // The rows are under Technical details, which opens itself for the hand-off.
    expect(host.querySelector<HTMLDetailsElement>("details.sm-disc")?.open).toBe(true);
    await act(() => { host.querySelector<HTMLButtonElement>('[aria-label="Close add-on note"]')?.click(); });
    expect(note()).toBeNull();
    expect(host.querySelector("tr[data-addon-mark]")).toBeNull();
  });

  it("opens on Numbers even with the pond on", async () => {
    await mount(focus, true);
    expect(host.querySelector("tr[data-addon-mark]")).not.toBeNull();
  });

  it("shows no note and marks nothing without a hand-off", async () => {
    await mount(null);
    expect(note()).toBeNull();
    expect(host.querySelector("tr[data-addon-mark]")).toBeNull();
  });
});
