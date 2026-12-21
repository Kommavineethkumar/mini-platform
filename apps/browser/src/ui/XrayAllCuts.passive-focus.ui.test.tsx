// @vitest-environment happy-dom
import { h, render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AllCuts } from "../core/xrayAllCuts";

let parked = false;
const deny = vi.hoisted(() => vi.fn((): never => { throw new Error("Unexpected X-ray action"); }));
vi.mock("@mini/sdk", () => { throw new Error("No SDK in X-ray projection fixture"); });
vi.mock("@mini/kit", () => ({
  Button: ({ title, expanded, children, onClick }: {
    title?: string; expanded?: boolean; children?: ComponentChildren; onClick?: (e: MouseEvent) => void;
  }) => h("button", { type: "button", title, "aria-expanded": expanded, onClick }, children),
  frameHidden: () => parked,
}));
const { XrayAllCuts } = await import("./XrayAllCuts");
const actions = { onCuts: deny, onLetThrough: deny, onLift: deny };
const row = (name: string): AllCuts["sites"][number] => ({
  page: name, cut: ["display-only.example.invalid"], cutOutside: [],
  letThrough: [], letThroughOutside: [], paused: false,
});
const a = row("a.example.invalid"), b = row("b.example.invalid");
let root: HTMLDivElement;
let outside: HTMLButtonElement;
const show = (sites: AllCuts["sites"], focusOwner = "owner-a") =>
  act(() => render(h(XrayAllCuts, { data: { sites, everywhere: [] }, isPrivate: false, actions, focusOwner }), root));
const disclosure = () => root.querySelector<HTMLButtonElement>("button[aria-expanded]");
const rows = () => [...root.querySelectorAll<HTMLLIElement>(".xray-allcuts-sites li")];
const button = (entry: string) => rows().find(r => r.textContent?.startsWith(entry))?.querySelector("button");

beforeEach(() => {
  deny.mockClear();
  parked = false;
  vi.stubGlobal("fetch", deny);
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  root = document.body.appendChild(document.createElement("div"));
  outside = document.body.appendChild(document.createElement("button"));
  outside.textContent = "Already focused outside";
});
afterEach(async () => {
  try {
    await act(() => render(null, root));
    expect(deny).not.toHaveBeenCalled();
  } finally {
    root.remove();
    outside.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it.each(["retired", "outside", "surviving", "retargeted", "parked"] as const)(
  "retains keyboard ownership as an other-site row disappears (%s)",
  async (ownership) => {
    await show([a, b]);
    const toggle = disclosure();
    if (!toggle) throw new Error("Expected real disclosure");
    await act(() => toggle.click()); // Only local expansion, not a cut/uncut/Undo.
    const retired = button(a.page), surviving = button(b.page);
    if (!retired || !surviving) throw new Error("Expected both projected row controls");
    await act(() => retired.focus());
    expect(document.activeElement).toBe(retired);
    if (ownership === "outside" || ownership === "surviving") {
      const intended = ownership === "outside" ? outside : surviving;
      await act(() => intended.focus());
      expect(document.activeElement).toBe(intended);
    }

    parked = ownership === "parked";
    await show([b], ownership === "retargeted" ? "owner-b" : "owner-a");
    expect(retired.isConnected).toBe(false);
    expect(button(b.page)).toBe(surviving);
    expect(disclosure()).toBe(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const expected = ownership === "outside" ? outside : ownership === "surviving" ? surviving : ownership === "retired" ? toggle : document.body;
    expect(document.activeElement).toBe(expected);
  },
);

it.each(["retired button", "surviving button"] as const)(
  "keeps focus when a site's projected buttons change (%s)",
  async ownership => {
    const both = { ...a, letThrough: ["second-display-only.example.invalid"] };
    await show([both, b]);
    const toggle = disclosure();
    if (!toggle) throw new Error("Expected disclosure");
    await act(() => toggle.click()); // local disclosure only
    const original = rows().find(r => r.textContent?.startsWith(a.page));
    if (!original) throw new Error("Expected site row A");
    const [uncut, cutAgain] = [...original.querySelectorAll("button")];
    if (!uncut || !cutAgain) throw new Error("Expected both projected controls");
    const focusOwner = ownership === "retired button" ? uncut : cutAgain;
    await act(() => focusOwner.focus());
    expect(document.activeElement).toBe(focusOwner);
    await show([{ ...both, cut: [] }, b]); // fake props, no filter action
    expect(rows().find(r => r.textContent?.startsWith(a.page))).toBe(original);
    expect(uncut.isConnected).toBe(false);
    expect(original.querySelector("button")).toBe(cutAgain);
    expect(disclosure()).toBe(toggle);
    expect(document.activeElement).toBe(ownership === "retired button" ? toggle : cutAgain);
  },
);
