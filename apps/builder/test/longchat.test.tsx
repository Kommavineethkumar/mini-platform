// @vitest-environment happy-dom
// A long chat (docs/design/builder-no-code.md, part 5): the older changes fold into one line each, the version on screen never
// folds, and every folded change is still there in full with its own actions.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Turn } from "../src/core/types";
import { foldedTurns, Thread, type ThreadProps } from "../src/ui/Thread";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });

const turns = (n: number): Turn[] => Array.from({ length: n }, (_, i) =>
  ({ id: `t${i}`, at: 1, ask: `ask ${i + 1}`, say: `did ${i + 1}`, sha: `s${i}`, parent: `s${i - 1}`, status: "done", fixes: 0, added: [] }) as unknown as Turn);
const show = (over: Partial<ThreadProps>) => act(() => { render(h(Thread, { turns: [], head: -1, onSend: vi.fn(), onStop: vi.fn(), ...over }), root); });
const head = () => root.querySelector<HTMLButtonElement>(".bd-earlier-head");
const rows = () => [...root.querySelectorAll<HTMLButtonElement>(".bd-earlier-row")];
const versions = () => [...root.querySelectorAll(".bd-turn-version")].map((e) => e.textContent);
const press = (b: HTMLElement | null | undefined) => act(async () => { b?.click(); });

describe("a long chat", () => {
  it("folds nothing in a short one", () => {
    expect(foldedTurns(6, 5)).toBe(0);
    show({ turns: turns(6), head: 5 });
    expect(head()).toBeNull();
    expect(versions()).toHaveLength(6);
  });

  it("keeps the last four open and lists the rest with their version numbers", async () => {
    show({ turns: turns(12), head: 11 });
    expect(versions()).toEqual(["Version 9", "Version 10", "Version 11", "Version 12"]);
    expect(head()?.textContent).toBe("8 earlier changes");
    expect(head()?.getAttribute("aria-expanded")).toBe("false");
    await press(head());
    // Opening it is the person's own press: the chat's live log does not read the whole list out.
    expect(root.querySelector('[role="log"] .bd-earlier')?.getAttribute("aria-live")).toBe("off");
    expect(rows().map((r) => r.textContent)).toEqual(["1ask 1", "2ask 2", "3ask 3", "4ask 4", "5ask 5", "6ask 6", "7ask 7", "8ask 8"]);
  });

  it("opens one folded change in full, with Go back on it", async () => {
    const onGoTo = vi.fn();
    show({ turns: turns(12), head: 11, canGoTo: () => true, onGoTo });
    await press(head());
    await press(rows()[2]);
    expect(versions()[0]).toBe("Version 3");
    await press(root.querySelector<HTMLButtonElement>('.bd-earlier-list [aria-label="Go back to this version"]'));
    expect(onGoTo).toHaveBeenCalledWith(2);
    await press(rows()[2]);
    expect(versions()[0]).toBe("Version 9");
  });

  it("never folds the version on screen or what came after it", () => {
    expect(foldedTurns(12, 3)).toBe(3);
    expect(foldedTurns(12, 0)).toBe(0);
    show({ turns: turns(12), head: 3 });
    expect(versions()[0]).toBe("Version 4");
    expect(root.querySelector('[aria-current="step"] .bd-turn-version')?.textContent).toBe("Version 4");
  });
});
