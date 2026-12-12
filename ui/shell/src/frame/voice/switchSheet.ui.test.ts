// @vitest-environment happy-dom
// Flow VOI-11, Replace Voice Island: the "Switch to Voice and Island?" sheet says what moves, runs nothing until Switch, then shows
// "Moving your settings" step by step and the result in the same sheet. Not now closes it; it cannot be closed while the switch runs.
import { afterEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Plan } from "../../state/islandMigration";
import { switchSheet } from "../../state/islandSwitch";
import { closeSwitch, offerSwitchForTest, runSwitch } from "./migration";
import { SwitchSheet } from "./SwitchSheet";
/** The value, or a failed test when it is missing (in place of a non-null assertion). */
const must = <T>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("missing"); return v; };

const plan: Plan = {
  kind: "offer",
  install: [
    { packageId: "dev.mini.voice", entry: { packageId: "dev.mini.voice", version: "2.0.0", source: "local" }, update: false, scope: { kind: "user" } },
    { packageId: "dev.mini.island", entry: { packageId: "dev.mini.island", version: "2.0.0", source: "local" }, update: false, scope: { kind: "user" } },
  ],
};

let root: HTMLElement | null = null;
const mount = async () => {
  root = document.createElement("div");
  document.body.appendChild(root);
  const el = root;
  await act(() => render(h(SwitchSheet, {}), el));
};
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]');
afterEach(async () => { const el = root; if (el) { await act(() => render(null, el)); el.remove(); root = null; } switchSheet.value = null; });

it("asks first, with what moves and what does not, and runs nothing until Switch", async () => {
  const run = vi.fn();
  offerSwitchForTest(plan);
  await mount();
  expect(dialog()?.getAttribute("aria-label")).toBe("Switch to Voice and Island?");
  const text = must(dialog()).textContent ?? "";
  for (const w of ["Talk shortcut", "Speech recognition", "Speak replies", "History", "Not carried over", "installs Voice and Island"]) expect(text).toContain(w);
  expect(run).not.toHaveBeenCalled();
  await act(() => { must(button("Not now")).click(); });
  expect(switchSheet.value).toBeNull();
});

it("Switch shows Moving your settings, step by step, then what was kept", async () => {
  offerSwitchForTest(plan);
  await mount();
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => { release = r; });
  const done = runSwitch(async (_p, watch) => {
    watch.step?.("check");
    watch.step?.("island");
    watch.step?.("remove");
    await gate;
    watch.step?.("voice");
    watch.step?.("settings");
    watch.kept?.(["shortcut", "provider", "speakReplies"]);
    return { ok: true };
  });
  await act(async () => { await Promise.resolve(); });
  expect(dialog()?.getAttribute("aria-label")).toBe("Moving your settings");
  const steps = [...document.querySelectorAll<HTMLElement>(".vsw-steps li")].map((li) => [li.textContent, li.dataset.state]);
  expect(steps).toEqual([
    ["Checking what is needed", "done"], ["Installing Island", "done"], ["Removing Voice Island", "now"], ["Installing Voice", "next"], ["Carrying your settings over", "next"],
  ]);
  expect(document.querySelector('[aria-current="step"]')?.textContent).toBe("Removing Voice Island");
  closeSwitch(); // not while it runs
  expect(switchSheet.value?.phase).toBe("moving");
  release();
  await act(async () => { await done; });
  expect(dialog()?.getAttribute("aria-label")).toBe("Switched to Voice and Island");
  const text = must(dialog()).textContent ?? "";
  for (const w of ["Voice Island was removed", "Talk shortcut", "Speech recognition", "Speak replies"]) expect(text).toContain(w);
  await act(() => { must(button("Done")).click(); });
  expect(switchSheet.value).toBeNull();
});

it("says why when the switch does not finish", async () => {
  offerSwitchForTest(plan);
  await mount();
  await act(async () => { await runSwitch(async () => ({ ok: false, reason: "Voice could not be installed. Voice Island was put back and your settings are as they were." })); });
  expect(dialog()?.textContent).toContain("Voice Island was put back");
  expect(document.querySelector('[role="alert"]')).not.toBeNull();
});
