// @vitest-environment happy-dom
// Fifteen seconds (Labs, `labs.fifteen`, off by default), rendered: setup's first screen asks one sentence only with the
// switch on; Set me up shows every choice as a plain sentence with its own Undo; changing a blank changes the choices on
// the spot; That's it keeps nothing yet, it carries the answers to the last step, which applies the kept ones.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { CatalogEntry } from "@mini/types";
import { api } from "../../api/client";
import { OnboardingPage } from "../onboarding";
import { FifteenSentence, setupPlanContext } from "../onboarding/Fifteen";
import { DEFAULT_APPS, PROGRESS_KEY } from "../onboarding/logic";
import { labFifteen, labSeasons } from "../../state/labSignals";
import { FIFTEEN_KEY } from "../../state/fifteen";
import { onboarded } from "../../state/store";

const entry = (id: string, o: Partial<CatalogEntry> = {}): CatalogEntry => ({ packageId: `dev.mini.${id}`, version: "1.0.0", name: id === "teamboard" ? "Team Board" : id[0].toUpperCase() + id.slice(1), publisher: "Mini", description: `${id} app`, category: "other", scopeKind: "public", availability: "available", installed: false, updateAvailable: false, source: "local", ...o });
const catalog = () => DEFAULT_APPS.map((id) => entry(id));

let root: HTMLDivElement;
let saved: Record<string, unknown>[] = [];
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.removeItem(PROGRESS_KEY);
  localStorage.removeItem(FIFTEEN_KEY);
  saved = [];
  vi.stubGlobal("WebSocket", class { close() {} });
  vi.spyOn(api, "contexts").mockResolvedValue({ local: [{ id: "local:ws_1", name: "My Workspace" }], accounts: [], active: { workspace: "local:ws_1" } } as never);
  vi.spyOn(api, "apps").mockResolvedValue([]);
  vi.spyOn(api, "catalog").mockResolvedValue(catalog());
  vi.spyOn(api, "coreSettings").mockResolvedValue({ agent: { mode: "ask" }, general: { startPage: "app:dev.mini.dashboard" } });
  vi.spyOn(api, "saveCoreSettings").mockImplementation(async (s: Record<string, unknown>) => { saved.push(s); return undefined as never; });
  vi.spyOn(api, "providers").mockResolvedValue([]);
  vi.spyOn(api, "detected").mockResolvedValue({ locked: false, agents: [], envProviders: [] });
  vi.spyOn(api, "install").mockImplementation(async (source: any) => ({ status: "installed", app: { id: source.packageId } as never }));
  vi.spyOn(api, "dpStatus").mockResolvedValue({ state: "ready", keystore: { backend: "x", level: "Standard", available: true }, recoveryPending: false, recovery: { acknowledged: true }, migration: { needed: false, unsealed: 0, running: false } } as never);
  vi.spyOn(api, "settings").mockResolvedValue({});
});
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; labFifteen.value = false; labSeasons.value = false; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const text = () => document.body.textContent ?? "";
const button = (label: string | RegExp) => [...document.querySelectorAll("button")].find((b) => (typeof label === "string" ? b.textContent?.trim() === label || b.getAttribute("aria-label") === label : label.test(b.textContent ?? "")));
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(() => { (el as HTMLElement).click(); }); };
const settle = async (ms = 20) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const choose = async (label: string, value: string) => {
  const s = document.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`);
  expect(s).toBeTruthy();
  await act(() => { s!.value = value; s!.dispatchEvent(new Event("change", { bubbles: true })); });
};
const open = async () => { await act(() => { render(h(OnboardingPage, { toast: vi.fn(), navigate: vi.fn(), openApp: vi.fn(), params: {} } as never), root); }); await settle(); };
const choiceText = (id: string) => document.querySelector(`[data-choice="${id}"] .fif-text`)?.textContent ?? "";

describe("Fifteen seconds on setup's first screen", () => {
  it("is not there while the lab is off: Welcome is as it was", async () => {
    await open();
    expect(text()).toContain("Welcome to Mini");
    expect(document.querySelector("[data-fifteen]")).toBeNull();
    expect(document.querySelectorAll("select").length).toBe(0);
  });

  it("a sentence kept earlier is forgotten when the ordinary path is taken instead", async () => {
    labFifteen.value = true;
    localStorage.setItem(FIFTEEN_KEY, JSON.stringify({ v: 1, answers: { purpose: "ship", leash: "read", dayStart: 540 }, undone: [], startedAt: 1, savedAt: 2 }));
    await open();
    await click(button(/^Choose each step/));
    await settle();
    expect(localStorage.getItem(FIFTEEN_KEY)).toBeNull();
  });

  it("asks one sentence with three named blanks, beside Get started and Quick start", async () => {
    labFifteen.value = true;
    await open();
    const sec = document.querySelector("[data-fifteen]");
    expect(sec?.textContent).toContain("I mostly use Mini for");
    expect(sec?.textContent).toContain("before acting, and my day starts at");
    expect([...document.querySelectorAll("select")].map((s) => s.getAttribute("aria-label"))).toEqual(["What you mostly use Mini for", "What the agent does before acting", "When your day starts"]);
    // No blank offers more room than Mini's default.
    const leash = [...document.querySelectorAll<HTMLOptionElement>('select[aria-label="What the agent does before acting"] option')].map((o) => o.value);
    expect(leash).toEqual(["ask", "plan", "read"]);
    expect(button(/^Choose each step/)).toBeTruthy();
    expect(button("Quick start")).toBeTruthy();
    expect(document.querySelector(".fif-choices")).toBeNull();
  });

  it("shows each choice as a sentence with its own Undo, and a changed blank changes the choices on the spot", async () => {
    labFifteen.value = true;
    await open();
    await choose("What you mostly use Mini for", "ship");
    await click(document.querySelector("[data-fif-show]"));
    expect([...document.querySelectorAll("[data-choice]")].map((li) => li.getAttribute("data-choice"))).toEqual(["room", "start", "quiet", "leash"]);
    expect(choiceText("room")).toBe("Your first room, Shipping: Editor and Terminal side by side, Editor wider. It sits at the top of Rooms.");
    expect(choiceText("leash")).toContain("Mini's default; nothing gets more room");
    expect(document.querySelectorAll(".fif-sketch .fif-pane").length).toBe(2);
    for (const name of ["Undo the first room", "Undo the start page", "Undo quiet hours", "Undo what the Agent may do"]) expect(button(name)).toBeTruthy();

    await choose("What you mostly use Mini for", "write");
    expect(choiceText("room")).toContain("Writing: Notes and Browser side by side at equal width");
    expect(document.querySelector("[data-fif-said]")?.textContent).toContain("Changed: Your first room, Writing");

    await choose("When your day starts", String(7 * 60));
    expect(choiceText("quiet")).toMatch(/from 8:00\s?PM until your day starts at 7:00\s?AM/);
  });

  it("Undo takes a choice back and Put back returns it, before anything is kept", async () => {
    labFifteen.value = true;
    await open();
    await click(document.querySelector("[data-fif-show]"));
    await click(button("Undo quiet hours"));
    const li = document.querySelector('[data-choice="quiet"]');
    expect(li?.classList.contains("off")).toBe(true);
    expect(choiceText("quiet")).toBe("Left as it is: quiet hours.");
    expect(button("Put back quiet hours")?.getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector("[data-fif-said]")?.textContent).toContain("Undone: Mini will leave quiet hours as it is");
    await click(button("Put back quiet hours"));
    expect(document.querySelector('[data-choice="quiet"]')?.classList.contains("off")).toBe(false);
    // Nothing was written while choosing.
    expect(saved).toEqual([]);
    expect(localStorage.getItem(FIFTEEN_KEY)).toBeNull();
  });

  it("That's it carries the answers to the last step, which installs the starter apps and lists what it will set", async () => {
    labFifteen.value = true;
    await open();
    await choose("What the agent does before acting", "read");
    await click(document.querySelector("[data-fif-show]"));
    await click(button("Undo the first room"));
    await click(document.querySelector("[data-fif-go]"));
    const pending = JSON.parse(localStorage.getItem(FIFTEEN_KEY) ?? "null");
    expect(pending).toMatchObject({ v: 1, answers: { purpose: "look", leash: "read", dayStart: 540 }, undone: ["room"] });
    expect(saved).toEqual([]);
    await settle();
    expect(text()).toContain("You’re all set");
    expect(api.install).toHaveBeenCalled();
    expect(text()).toContain("From your sentence: The agent only reads and answers.");
    expect(text()).not.toContain("From your sentence: Your first room");
  });

  it("applies the kept choices when setup finishes, and only then", async () => {
    labFifteen.value = true;
    await open();
    await choose("What the agent does before acting", "read");
    await click(document.querySelector("[data-fif-show]"));
    await click(button("Undo quiet hours"));
    await click(document.querySelector("[data-fif-go]"));
    await settle();
    expect(saved).toEqual([]);
    await click(button(/^(Open Dashboard|Start using Mini)/));
    await settle();
    const modes = saved.map((s) => (s.agent as { mode?: string } | undefined)?.mode ?? s["agent.mode"]).filter(Boolean);
    expect(modes).toEqual(["read"]);
    expect(saved.some((s) => JSON.stringify(s).includes("full"))).toBe(false);
    expect(labSeasons.value).toBe(false);
    expect(localStorage.getItem(FIFTEEN_KEY)).toBeNull();
    expect(onboarded.value).toBe(true);
  });
});

describe("the plan during setup", () => {
  it("counts the starter pack as what will be installed, and reads the settings as they are", () => {
    const c = setupPlanContext(catalog(), [], { agent: { mode: "read" }, general: { startPage: "restore", startPageLocked: true } });
    expect(c.available("dev.mini.editor")).toBe(true);
    expect(c.available("dev.mini.creative")).toBe(false);
    expect(c.appName("dev.mini.teamboard")).toBe("Team Board");
    expect(c.current).toMatchObject({ mode: "read", interaction: "act", startPage: "restore", startLocked: true });
  });

  it("moves from Set me up to the first Undo only while focus still belongs to the sentence", async () => {
    vi.useFakeTimers();
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const onKeep = vi.fn();
    const outside = document.createElement("button");
    outside.textContent = "Another control";
    root.before(outside);
    try {
      const mount = async () => {
        await act(() => render(h(FifteenSentence, { entries: catalog(), installed: [], onKeep, now: () => 1000 }), root));
        const show = root.querySelector<HTMLButtonElement>("[data-fif-show]");
        if (!show) throw new Error("Expected Set me up");
        act(() => { show.focus(); show.click(); });
      };
      await mount();
      outside.focus();
      expect(document.activeElement).toBe(outside);
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(document.activeElement).toBe(outside);
      expect(root.querySelector(".fif-choices")).not.toBeNull();
      expect(onKeep).not.toHaveBeenCalled();

      act(() => render(null, root));
      await mount();
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      const first = root.querySelector<HTMLButtonElement>(".fif-choices button");
      expect(first).not.toBeNull();
      expect(document.activeElement).toBe(first);
      expect(onKeep).not.toHaveBeenCalled();
      expect(saved).toEqual([]);
      expect(api.install).not.toHaveBeenCalled();
      expect(localStorage.getItem(FIFTEEN_KEY)).toBeNull();
    } finally {
      act(() => render(null, root));
      outside.remove();
      vi.useRealTimers();
    }
  });

  it("renders on its own with every button named", async () => {
    const onKeep = vi.fn();
    await act(() => { render(h(FifteenSentence, { entries: catalog(), installed: [], onKeep, now: () => 1000 }), root); });
    await click(document.querySelector("[data-fif-show]"));
    const unnamed = [...document.querySelectorAll("button")].filter((b) => !(b.getAttribute("aria-label") || b.textContent?.trim()));
    expect(unnamed).toEqual([]);
    await click(document.querySelector("[data-fif-go]"));
    expect(onKeep).toHaveBeenCalledWith({ purpose: "look", leash: "ask", dayStart: 540 }, [], 1000);
  });
});
