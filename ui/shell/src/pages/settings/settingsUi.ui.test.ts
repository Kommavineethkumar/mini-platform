// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { Choice, ChoiceGroup, RowMenu, focusSetting, focusSettingSoon, Setting, SettingGroup, settingEl } from "./SettingsUi";
import { engineOptions, mergeVoiceSettings, readVoicePrefs } from "./voiceModel";
import { must } from "../../testSupport";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

const mount = (node: unknown) => act(() => render(node as never, root));

it("draws a group as one card with a title, and rows with one line each", () => {
  mount(h(SettingGroup, { title: "Look" }, h(Setting, { id: "theme", title: "Theme", sub: "Light or dark." }), h(Setting, { id: "motion", title: "Motion", sub: "Fades only." })));
  expect(root.querySelectorAll(".set-group")).toHaveLength(1);
  expect(root.querySelector(".set-group-head .t")?.textContent).toBe("Look");
  expect([...root.querySelectorAll(".set-row .ti")].map((n) => n.textContent)).toEqual(["Theme", "Motion"]);
  expect(root.querySelectorAll(".set-help-btn")).toHaveLength(0); // no "?" without a tip
});

it("keeps the long part behind a ? that opens and closes", () => {
  mount(h(Setting, { id: "motion", title: "Motion", sub: "Fades only.", help: "Reduced keeps fades and drops movement." }));
  const btn = root.querySelector<HTMLButtonElement>(".set-help-btn")!;
  expect(btn.getAttribute("aria-label")).toBe("About Motion");
  expect(btn.getAttribute("aria-expanded")).toBe("false");
  expect(root.textContent).not.toContain("drops movement");
  act(() => btn.click());
  expect(btn.getAttribute("aria-expanded")).toBe("true");
  const tip = must(root.querySelector('[role="tooltip"]'), "the tip");
  expect(tip.textContent).toContain("drops movement");
  expect(btn.getAttribute("aria-describedby")).toBe(tip.id);
  // A tip, not help text: it sits inside the title line, floating, so the rows below never move.
  expect(tip.closest(".ti")).not.toBeNull();
  expect(root.querySelector(".set-help")).toBeNull();
  act(() => btn.click());
  expect(root.querySelector('[role="tooltip"]')).toBeNull();
});

it("shows the tip while pointed at, and a pinned tip closes on Escape or a press elsewhere", () => {
  mount(h(Setting, { id: "motion", title: "Motion", help: "Reduced keeps fades and drops movement." }));
  const wrap = must(root.querySelector<HTMLElement>(".set-tip-wrap"), "the tip's wrapper");
  act(() => { wrap.dispatchEvent(new PointerEvent("pointerenter")); });
  expect(root.querySelector('[role="tooltip"]')).not.toBeNull();
  act(() => { wrap.dispatchEvent(new PointerEvent("pointerleave")); });
  expect(root.querySelector('[role="tooltip"]')).toBeNull();
  const btn = must(root.querySelector<HTMLButtonElement>(".set-help-btn"), "the ? button");
  act(() => btn.click());
  act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
  expect(root.querySelector('[role="tooltip"]')).toBeNull();
  act(() => btn.click());
  act(() => { document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
  expect(root.querySelector('[role="tooltip"]')).toBeNull();
});

it("a press on the ? that the pointer already opened keeps the tip open, also after the pointer leaves", () => {
  mount(h(Setting, { id: "motion", title: "Motion", help: "Reduced keeps fades and drops movement." }));
  const wrap = must(root.querySelector<HTMLElement>(".set-tip-wrap"), "the tip's wrapper"), btn = must(root.querySelector<HTMLButtonElement>(".set-help-btn"), "the ? button");
  act(() => { wrap.dispatchEvent(new PointerEvent("pointerenter")); });
  act(() => btn.click());
  expect(btn.getAttribute("aria-expanded")).toBe("true");
  act(() => { wrap.dispatchEvent(new PointerEvent("pointerleave")); });
  expect(root.querySelector('[role="tooltip"]')).not.toBeNull();
  act(() => { wrap.dispatchEvent(new PointerEvent("pointerenter")); });
  act(() => btn.click());
  expect(root.querySelector('[role="tooltip"]')).toBeNull();
});

it("finds a row by its id, scrolls to it and flashes it once", () => {
  vi.useFakeTimers();
  try {
    mount(h(SettingGroup, {}, h(Setting, { id: "theme", title: "Theme" }), h(Setting, { id: "motion", title: "Motion" })));
    const scroll = vi.fn();
    settingEl("motion", root)!.scrollIntoView = scroll;
    expect(focusSetting("nothing", root)).toBe(false);
    expect(focusSetting("motion", root, { ms: 500 })).toBe(true);
    expect(scroll).toHaveBeenCalledOnce();
    expect(settingEl("motion", root)!.classList.contains("set-flash")).toBe(true);
    expect(settingEl("theme", root)!.classList.contains("set-flash")).toBe(false);
    vi.advanceTimersByTime(600);
    expect(settingEl("motion", root)!.classList.contains("set-flash")).toBe(false);
  } finally { vi.useRealTimers(); }
});

it("reads Voice's settings the way the app does, and merges without dropping what it already had", () => {
  expect(readVoicePrefs(undefined)).toMatchObject({ speakReplies: true, rate: 1, noiseGate: true, narrate: true, wake: "listen" });
  expect(readVoicePrefs({ rate: 9, wake: "tap", noiseGate: "yes", voice: 3 })).toMatchObject({ rate: 2, wake: "tap", noiseGate: true, voice: "" });
  // VOI-04: one line unless Each step is saved; the Labs switch "Narrate each step" is Voice's own setting, off unless saved true.
  expect(readVoicePrefs(undefined)).toMatchObject({ narration: "line", labsNarrateSteps: false });
  expect(readVoicePrefs({ narration: "steps", labsNarrateSteps: true })).toMatchObject({ narration: "steps", labsNarrateSteps: true });
  expect(readVoicePrefs({ narration: "every", labsNarrateSteps: 1 })).toMatchObject({ narration: "line", labsNarrateSteps: false });
  expect(mergeVoiceSettings({ shortcut: "Mod+Shift+KeyM", language: "de-DE" }, { rate: 1.2 })).toEqual({ shortcut: "Mod+Shift+KeyM", language: "de-DE", rate: 1.2 });
  expect(engineOptions([{ id: "oa" }], "gone").map((o) => o.value)).toEqual(["", "browser", "oa", "gone"]);
});

it("makes a titled card a named group with a heading, and leaves an untitled card a plain box", () => {
  mount(h("div", {}, h(SettingGroup, { title: "Look", sub: "How Mini looks." }, h(Setting, { id: "theme", title: "Theme" })), h(SettingGroup, {}, h(Setting, { id: "motion", title: "Motion" }))));
  const [titled, plain] = [...root.querySelectorAll<HTMLElement>(".set-group")];
  const head = must(titled?.querySelector(".set-group-head .t"), "group heading");
  expect(head.tagName).toBe("H3");
  expect(titled?.getAttribute("role")).toBe("group");
  expect(titled?.getAttribute("aria-labelledby")).toBe(head.id);
  expect(document.getElementById(titled?.getAttribute("aria-describedby") ?? "")?.textContent).toBe("How Mini looks.");
  expect(plain?.hasAttribute("role")).toBe(false);
  expect(plain?.hasAttribute("aria-labelledby")).toBe(false);
});

it("scrolls smoothly only when motion is not reduced", () => {
  mount(h(SettingGroup, {}, h(Setting, { id: "motion", title: "Motion" })));
  const scroll = vi.fn();
  must(settingEl("motion", root), "motion setting").scrollIntoView = scroll;
  focusSetting("motion", root);
  expect(scroll).toHaveBeenLastCalledWith({ block: "center", behavior: "smooth" });
  document.documentElement.setAttribute("data-motion", "reduced");
  try {
    focusSetting("motion", root);
    expect(scroll).toHaveBeenLastCalledWith({ block: "center", behavior: "auto" });
  } finally { document.documentElement.removeAttribute("data-motion"); }
});

it("moves the keyboard to the row's control only when asked (a search pick), past the ? tip", () => {
  mount(h(SettingGroup, {}, h(Setting, { id: "motion", title: "Motion", help: "Fades only.", control: h("button", { type: "button", class: "ctl" }, "Reduce") })));
  must(settingEl("motion", root), "motion setting").scrollIntoView = vi.fn();
  const before = document.activeElement;
  focusSetting("motion", root);
  expect(document.activeElement).toBe(before);
  focusSetting("motion", root, { focus: true });
  expect(document.activeElement).toBe(root.querySelector(".ctl"));
});

it("after a link shows a row, Tab goes on from the row, unless the keyboard is on a control already", async () => {
  mount(h("section", { tabIndex: -1, class: "page" }, h("button", { type: "button", class: "first" }, "First"),
    h(SettingGroup, {}, h(Setting, { id: "motion", title: "Motion", control: h("button", { type: "button", class: "ctl" }, "Reduce") }))));
  const row = must(settingEl("motion", root), "motion setting");
  row.scrollIntoView = vi.fn();
  const show = async () => { const stop = focusSettingSoon("motion", root, { every: 1 }); await vi.waitFor(() => expect(row.classList.contains("set-flash")).toBe(true)); stop(); row.classList.remove("set-flash"); };
  root.querySelector<HTMLElement>(".page")?.focus();
  await show();
  expect(document.activeElement).toBe(row);
  root.querySelector<HTMLElement>(".first")?.focus();
  expect(row.hasAttribute("tabindex")).toBe(false);
  await show();
  expect(document.activeElement).toBe(root.querySelector(".first"));
});

it("draws a choice card from classes, so forced colours can mark the chosen one", () => {
  mount(h("div", {}, h(Choice, { selected: true, title: "On", onClick: () => {} }), h(Choice, { selected: false, title: "Off", onClick: () => {} })));
  const [on, off] = [...root.querySelectorAll<HTMLElement>('[role="radio"]')];
  expect(on?.classList.contains("set-choice")).toBe(true);
  expect(on?.hasAttribute("data-selected")).toBe(true);
  expect(off?.hasAttribute("data-selected")).toBe(false);
  expect(on?.getAttribute("style")).toBeNull();
  expect(on?.querySelector(".set-choice-dot")?.getAttribute("aria-hidden")).toBe("true");
  // A lone card keeps a button's own Tab behaviour unless told otherwise.
  expect(off?.hasAttribute("tabindex")).toBe(false);
});

describe("ChoiceGroup", () => {
  const Cards = ({ start, selectOnMove, onPick }: { start?: string; selectOnMove?: boolean; onPick?: (v: string) => void }) => {
    const [v, setV] = useState(start);
    return h(ChoiceGroup, { label: "Speed", selectOnMove }, ["slow", "mid", "off", "fast"].map((n) => h(Choice, { name: n, title: n, selected: v === n, disabled: n === "off", onClick: () => { setV(n); onPick?.(n); } })));
  };
  const radios = () => [...root.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
  const stop = () => radios().filter((r) => r.tabIndex === 0).map((r) => r.dataset.name);
  const chosen = () => radios().find((r) => r.getAttribute("aria-checked") === "true")?.dataset.name;
  const press = (k: string, on: Element = document.activeElement ?? root) => act(() => { on.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

  it("is one Tab stop: the chosen card, else the first that can be pressed", () => {
    mount(h(Cards, { start: "mid" }));
    expect(root.querySelector('[role="radiogroup"]')?.getAttribute("aria-label")).toBe("Speed");
    expect(stop()).toEqual(["mid"]);
    mount(h(Cards, { key: "none" }));
    expect(stop()).toEqual(["slow"]);
  });

  it("chooses and focuses the next card with the arrows, skips a disabled one, wraps, and goes to the ends with Home and End", () => {
    const onPick = vi.fn();
    mount(h(Cards, { start: "slow", onPick }));
    act(() => must(radios()[0], "first radio").focus());
    press("ArrowDown");
    expect(chosen()).toBe("mid");
    expect((document.activeElement as HTMLElement).dataset.name).toBe("mid");
    press("ArrowRight");
    expect(chosen()).toBe("fast"); // "off" is disabled
    expect(stop()).toEqual(["fast"]);
    press("ArrowDown");
    expect(chosen()).toBe("slow");
    press("ArrowUp");
    expect(chosen()).toBe("fast");
    press("Home");
    expect(chosen()).toBe("slow");
    press("End");
    expect(chosen()).toBe("fast");
    expect(onPick.mock.calls.map((c) => c[0])).toEqual(["mid", "fast", "slow", "fast", "slow", "fast"]);
  });

  it("starts from the chosen card when the key lands on the group itself", () => {
    mount(h(Cards, { start: "mid" }));
    press("ArrowDown", must(root.querySelector('[role="radiogroup"]'), "radiogroup"));
    expect(chosen()).toBe("fast");
  });

  it("only moves focus when choosing has a cost (selectOnMove off)", () => {
    const onPick = vi.fn();
    mount(h(Cards, { start: "slow", selectOnMove: false, onPick }));
    act(() => must(radios()[0], "first radio").focus());
    press("ArrowDown");
    expect((document.activeElement as HTMLElement).dataset.name).toBe("mid");
    expect(chosen()).toBe("slow");
    expect(onPick).not.toHaveBeenCalled();
  });
});

it("says the row menu button opens a menu, and whether it is open", () => {
  mount(h(RowMenu, { label: "Workspace actions", items: [{ text: "Rename", run: () => {} }] }));
  const btn = must(root.querySelector<HTMLButtonElement>('button[aria-label="Workspace actions"]'), "workspace actions button");
  expect(btn.getAttribute("aria-haspopup")).toBe("menu");
  expect(btn.getAttribute("aria-expanded")).toBe("false");
  act(() => btn.click());
  expect(btn.getAttribute("aria-expanded")).toBe("true");
});
