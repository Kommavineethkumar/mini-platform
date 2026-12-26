// @vitest-environment happy-dom
// BLD-11: a linked dev app shows "<name> · linked", the Dev pill, its folder and a reload log. The log is fed only by reloads Mini
// knows about: Link and Reload pressed here (timed), and the host's apps.changed "installed" for that app (mini app dev after a
// save). Our own press's echo is not logged twice, and no line names a file.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { eventTaps } from "../../state/store";
import { Developer } from "../settings/Developer";
import { MAX_LINES, clock, eventLine, logText, pressLine, pushLine } from "../settings/devReloadLog";

describe("the reload log (pure)", () => {
  const app = { id: "com.halcyon.focus", name: "Focus timer" };
  it("words a press with its time, and a host reload without a file name", () => {
    expect(pressLine("Focus timer", 83.6, true)).toBe("linked Focus timer in 84 ms");
    expect(pressLine("Focus timer", 12, false)).toBe("reloaded Focus timer in 12 ms");
    expect(eventLine({ type: "apps.changed", appId: app.id, change: "installed" }, app, 10, 0)).toBe("reloaded Focus timer (linked again from its folder)");
  });
  it("ignores other apps, other changes, other events and the echo of our own press", () => {
    expect(eventLine({ type: "apps.changed", appId: "other", change: "installed" }, app, 10, 0)).toBeNull();
    expect(eventLine({ type: "apps.changed", appId: app.id, change: "stopped" }, app, 10, 0)).toBeNull();
    expect(eventLine({ type: "catalog.changed", appId: app.id, change: "installed" }, app, 10, 0)).toBeNull();
    expect(eventLine({ type: "apps.changed", appId: app.id, change: "installed" }, app, 10, 20)).toBeNull();
  });
  it("keeps the last lines and prints a clock", () => {
    let lines: { at: number; text: string }[] = [];
    for (let i = 0; i < MAX_LINES + 5; i++) lines = pushLine(lines, { at: 0, text: String(i) });
    expect(lines).toHaveLength(MAX_LINES);
    expect(lines[0]?.text).toBe("5");
    expect(clock(new Date(2026, 0, 1, 14, 2, 11).getTime())).toBe("14:02:11");
    expect(logText([{ at: new Date(2026, 0, 1, 9, 5, 7).getTime(), text: "x" }])).toEqual(["09:05:07 x"]);
  });
});

describe("Settings › Advanced › Developer › Link a dev app", () => {
  let root: HTMLElement;
  beforeEach(() => { vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {}))); root = document.createElement("div"); document.body.append(root); });
  afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  const text = () => root.textContent ?? "";
  const press = async (label: string) => { const b = [...root.querySelectorAll("button")].find((x) => x.textContent?.trim() === label); await act(async () => { b?.click(); }); };

  it("links, shows the Dev pill and logs the link, a Reload and a host reload", async () => {
    vi.spyOn(api, "devLink").mockResolvedValue({ app: { id: "com.halcyon.focus", manifest: { name: "Focus timer" } } });
    const toast = vi.fn();
    act(() => render(h(Developer, { toast, navigate: () => {} } as never), root));
    const field = [...root.querySelectorAll("input")].find((i) => i.placeholder === "~/projects/my-app");
    if (!field) throw new Error("no folder field");
    await act(async () => { field.value = "~/Projects/focus-timer"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await press("Link folder");
    const card = () => root.querySelector("[data-testid=dev-linked]")?.textContent ?? "";
    expect(card()).toContain("Focus timer · linked");
    expect(card()).toContain("Dev");
    expect(card()).toContain("~/Projects/focus-timer");
    expect(card()).toMatch(/\d\d:\d\d:\d\d linked Focus timer in \d+ ms/);
    // The host's own event for that link is the same reload: not logged twice.
    await act(async () => { for (const tap of eventTaps) tap({ type: "apps.changed", appId: "com.halcyon.focus", change: "installed" } as never); });
    expect(card()).not.toContain("linked again from its folder");
    await press("Reload");
    expect(card()).toMatch(/reloaded Focus timer in \d+ ms/);
    // Later, mini app dev links the folder again after a save.
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
    await act(async () => { for (const tap of eventTaps) tap({ type: "apps.changed", appId: "com.halcyon.focus", change: "installed" } as never); });
    expect(card()).toContain("reloaded Focus timer (linked again from its folder)");
    expect(text()).toContain("Mini does not see which file changed.");
  });
});
