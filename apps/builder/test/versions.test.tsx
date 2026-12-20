// @vitest-environment happy-dom
// Versions in pictures (Labs): a row of small pictures of each version of the app, above the chat.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { canGoForwardTo, goForwardTo, goTo } from "../src/core/app/history";
import type { AppDraft, Turn } from "../src/core/types";
import { earlierLine, rowKey, versionLabel, versionsOf, versionsOn } from "../src/core/versions";
import { Versions } from "../src/ui/Versions";

const page = (s: string) => `<!doctype html><html><head><title>${s}</title></head><body><h1>${s}</h1><script>alert(1)</script></body></html>`;
const turn = (i: number, sha: string, ask: string, status: Turn["status"] = "done"): Turn =>
  ({ id: `t${i}`, at: i, ask, sha, status, fixes: 0, added: [] });
const app = (turns: Turn[], head = turns.length - 1, gone: string[] = []): AppDraft => {
  const snapshots: Record<string, string> = {};
  for (const t of turns) if (!gone.includes(t.sha)) snapshots[t.sha] = page(t.sha);
  return { html: page(turns[head].sha), header: { name: "Tally", description: "", icon: "check", permissions: [] }, turns, head, snapshots };
};

describe("versions of an app", () => {
  it("is off unless the switch is on", () => {
    expect(versionsOn(undefined)).toBe(false);
    expect(versionsOn({ labsVersions: "yes" })).toBe(false);
    expect(versionsOn({ labsVersions: true })).toBe(true);
  });

  it("is one picture per real difference, oldest first, with the one on show marked", () => {
    const a = app([turn(0, "a", "A tally"), turn(1, "b", "Make it blue"), turn(2, "b", "Fix the problem"), turn(3, "c", "Add a reset")]);
    const { versions, earlier } = versionsOf(a);
    expect(earlier).toBe(0);
    expect(versions.map((v) => [v.number, v.index, v.ask, v.turns])).toEqual([[1, 0, "A tally", 1], [2, 2, "Make it blue", 2], [3, 3, "Add a reset", 1]]);
    expect(versions.map((v) => v.current)).toEqual([false, false, true]);
    expect(versions[0].html).toContain("<h1>a</h1>");
  });

  it("fades the versions after the one on show, and skips a change that failed", () => {
    const a = app([turn(0, "a", "A tally"), turn(1, "b", "Make it blue"), turn(2, "x", "Break it", "failed"), turn(3, "c", "Add a reset")], 1);
    const { versions } = versionsOf(a);
    expect(versions.map((v) => v.ask)).toEqual(["A tally", "Make it blue", "Add a reset"]);
    expect(versions.map((v) => [v.current, v.undone])).toEqual([[false, false], [true, false], [false, true]]);
  });

  it("keeps the newest versions and counts the rest", () => {
    const a = app(Array.from({ length: 15 }, (_, i) => turn(i, `s${i}`, `Change ${i}`)));
    const { versions, earlier } = versionsOf(a);
    expect(versions).toHaveLength(12);
    expect(earlier).toBe(3);
    expect(versions[0].number).toBe(4);
    expect(earlierLine(1)).toBe("1 earlier version");
    expect(earlierLine(3)).toBe("3 earlier versions");
  });

  it("knows a version whose html is no longer kept", () => {
    const { versions } = versionsOf(app([turn(0, "a", "A tally"), turn(1, "b", "Blue"), turn(2, "c", "Reset")], 2, ["b"]));
    expect(versions[1].html).toBeUndefined();
  });

  it("names a version by its number and the words that made it", () => {
    expect(versionLabel({ number: 1, ask: "A tally", current: false, undone: false })).toBe("First version: A tally");
    expect(versionLabel({ number: 3, ask: "Make it blue", current: true, undone: false })).toBe("Version 3 (on show): Make it blue");
    expect(versionLabel({ number: 4, ask: "  Add\n a reset ", current: false, undone: true })).toBe("Version 4 (undone): Add a reset");
    expect(versionLabel({ number: 2, ask: "x".repeat(100), current: false, undone: false }).length).toBeLessThan(100);
  });

  it("walks the row with the arrow keys, Home and End", () => {
    expect(rowKey(2, "ArrowLeft", 5)).toBe(1);
    expect(rowKey(0, "ArrowLeft", 5)).toBe(0);
    expect(rowKey(4, "ArrowRight", 5)).toBe(4);
    expect(rowKey(2, "Home", 5)).toBe(0);
    expect(rowKey(2, "End", 5)).toBe(4);
    expect(rowKey(2, "Enter", 5)).toBeNull();
  });

  it("can come forward to an undone version, and back again", () => {
    const a = app([turn(0, "a", "A"), turn(1, "b", "B"), turn(2, "c", "C")]);
    const back = goTo(a, 0);
    expect(back.head).toBe(0);
    expect(canGoForwardTo(back, 2)).toBe(true);
    expect(canGoForwardTo(back, 0)).toBe(false);
    const fwd = goForwardTo(back, 2);
    expect(fwd.head).toBe(2);
    expect(fwd.html).toContain("<h1>c</h1>");
    expect(goForwardTo(back, 7)).toBe(back);
  });
});

describe("the row of pictures", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { render(null, root); root.remove(); });
  const a = app([turn(0, "a", "A tally"), turn(1, "b", "Make it blue"), turn(2, "c", "Add a reset")], 1);
  const show = (onGoTo: (i: number) => void, busy = false, draft = a) =>
    act(() => { render(h(Versions, { row: versionsOf(draft), onGoTo, busy }), root); });
  const buttons = () => [...root.querySelectorAll<HTMLButtonElement>(".bd-versions button")];

  it("shows nothing for an app with one version", async () => {
    await show(() => {}, false, app([turn(0, "a", "A tally")]));
    expect(root.querySelector(".bd-versions")).toBeNull();
  });

  it("draws each version as a safe picture and marks the one on show", async () => {
    await show(() => {});
    expect(root.querySelector('nav[aria-label="Versions"]')).not.toBeNull();
    expect(buttons().map((b) => b.getAttribute("aria-label"))).toEqual(["First version: A tally", "Version 2 (on show): Make it blue", "Version 3 (undone): Add a reset"]);
    expect(buttons()[1].getAttribute("aria-current")).toBe("true");
    const frame = root.querySelector("iframe");
    expect(frame?.getAttribute("sandbox")).toBe("");
    expect(frame?.getAttribute("srcdoc") ?? frame?.getAttribute("srcDoc") ?? "").not.toContain("<script");
    expect(buttons().map((b) => b.tabIndex)).toEqual([-1, 0, -1]);
    expect(root.querySelector(".bd-versions-name")?.textContent).toBe("Version 2 (on show): Make it blue");
  });

  it("goes back or forward on a press, never to the one on show, and not while a change runs", async () => {
    const went: number[] = [];
    await show((i) => went.push(i));
    await act(() => { buttons()[0].click(); });
    await act(() => { buttons()[1].click(); });
    await act(() => { buttons()[2].click(); });
    expect(went).toEqual([0, 2]);
    await show((i) => went.push(i), true);
    await act(() => { buttons()[0].click(); });
    expect(went).toEqual([0, 2]);
  });

  it("names each version under the row as the arrow keys walk it", async () => {
    await show(() => {});
    await act(() => { buttons()[1].focus(); });
    await act(() => { buttons()[1].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); });
    expect(document.activeElement).toBe(buttons()[0]);
    expect(buttons().map((b) => b.tabIndex)).toEqual([0, -1, -1]);
    expect(root.querySelector(".bd-versions-name")?.textContent).toBe("First version: A tally Press to show it.");
  });

  it("keeps the focused version by identity when the capped row advances", async () => {
    const went: number[] = [];
    const onGoTo = (i: number) => { went.push(i); };
    const turns = Array.from({ length: 13 }, (_, i) => turn(i, `s${i}`, `Local change ${i + 1}`));
    // Only the version metadata is needed: never render a picture or preview frame.
    const next: AppDraft = { ...a, html: "", snapshots: {}, turns, head: 12 };
    const before: AppDraft = { ...next, turns: turns.slice(0, -1), head: 11 };
    const label = "Version 4: Local change 4";
    const namedAndTabbable = () => ({
      caption: root.querySelector(".bd-versions-name")?.textContent,
      stops: buttons().filter((button) => button.tabIndex === 0).map((button) => button.getAttribute("aria-label")),
    });
    const expected = { caption: label, stops: [label] };

    await show(onGoTo, true, before);
    expect(buttons()).toHaveLength(12);
    expect(buttons()[0].getAttribute("aria-label")).toBe("First version: Local change 1");
    expect(root.querySelector("iframe")).toBeNull();
    const focused = buttons()[3];
    expect(focused.getAttribute("aria-label")).toBe(label);
    await act(() => { focused.focus(); });
    expect(document.activeElement).toBe(focused);
    expect(namedAndTabbable()).toEqual(expected);

    await show(onGoTo, true, next);
    expect(buttons()).toHaveLength(12);
    expect(buttons()[0].getAttribute("aria-label")).toBe("Version 2: Local change 2");
    expect(buttons().filter((button) => button.getAttribute("aria-current") === "true").map((button) => button.getAttribute("aria-label")))
      .toEqual(["Version 13 (on show): Local change 13"]);
    expect(root.querySelector("iframe")).toBeNull();
    expect(buttons()[2]).toBe(focused);
    expect(document.activeElement).toBe(focused);
    expect(went).toEqual([]);
    expect(namedAndTabbable()).toEqual(expected);
  });
});
