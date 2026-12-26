// @vitest-environment happy-dom
// Focus dims the world (Labs), drawn: the Controls menu opens the start sheet (pane to keep lit, length, the 20 to 90 dial, one
// pane lit); the band chip says until when and how much is held, wears a soft dot (never a toast) while something waits for you,
// and ends the block in one press; the toast stack leaves a block's requests out; and the digest lists what waited and what was
// held, each with one press to open it (a review, an inbox row, the pane that raised a notice). Nothing is answered from it.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";

const stack = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));
vi.mock("@mini/kit", async (importOriginal) => {
  const kit = await importOriginal<typeof import("@mini/kit")>();
  return { ...kit, ToastStack: (p: Record<string, unknown>) => { stack.props.push(p); return null; } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
const opened = vi.hoisted(() => ({ keys: [] as string[] }));
vi.mock("../state/inbox", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/inbox")>();
  return { ...real, openInboxItem: (k: string) => { opened.keys.push(k); } };
});

import { api } from "../api/client";
import { inboxItems } from "../state/inbox";
import { labFocusDim } from "../state/labSignals";
import { focusedId, layout, pendingRequests, reviewRequestId, toasts } from "../state/store";
import { endFocus, focusDigest, focusDigestOpen, focusPrefs, focusRun, focusSheetOpen, resetFocusDimForTest, startFocus, wireFocusDim } from "../state/focusDim";
import type { FocusDigest } from "../state/focusDimModel";
import { Toasts } from "./Overlays";
import { FocusChip, FocusDigestMount, FocusMenuItems, FocusSheetMount } from "./FocusDim";

const T0 = new Date(2026, 11, 9, 14, 0, 0).getTime();
const req = (id: string): ApprovalRequest => ({
  id, kind: "action", actor: { kind: "agent", runId: "r1", appId: "dev.mini.agent" }, summary: `Send invite ${id}`, detail: {}, risk: "low",
  status: "pending", limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 3_600_000, routedTo: "shell",
});
const PANES = { mode: 2, items: [
  { id: "notes", appId: "dev.mini.notes", viewId: "main", slot: "pane" },
  { id: "browser", appId: "dev.mini.browser", viewId: "main", slot: "pane" },
] };
let root: HTMLElement;
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const byText = (text: string, scope: ParentNode = document) => [...scope.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.includes(text));
const press = async (el: Element | null | undefined) => { await act(async () => { (el as HTMLElement).click(); for (let i = 0; i < 6; i++) await Promise.resolve(); }); };
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing in the test"); return v; };
const draw = (node: ComponentChild) => act(() => { render(node, root); });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(T0);
  localStorage.clear();
  resetFocusDimForTest();
  stack.props = [];
  opened.keys = [];
  layout.value = PANES as never;
  focusedId.value = "notes";
  vi.spyOn(api, "requests").mockResolvedValue([]);
  vi.spyOn(api, "decide").mockResolvedValue({} as never);
  labFocusDim.value = true;
  wireFocusDim();
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  resetFocusDimForTest();
  labFocusDim.value = false;
  toasts.value = []; pendingRequests.value = []; reviewRequestId.value = null;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("Focus dims the world, drawn", () => {
  it("draws nothing with the lab off", () => {
    labFocusDim.value = false;
    draw(h("div", {}, h(FocusMenuItems, { close: () => {} }), h(FocusChip, {}), h(FocusSheetMount, {})));
    expect(root.innerHTML).toBe("<div></div>");
  });

  it("starts from the Controls menu through the sheet, with the pane, length, dial and one pane lit", async () => {
    const close = vi.fn();
    draw(h("div", {}, h(FocusMenuItems, { close }), h(FocusSheetMount, {})));
    await press(byText("Focus block…"));
    expect(close).toHaveBeenCalled();
    expect(focusSheetOpen.value).toBe(true);
    const sheet = must($("[data-testid=focus-sheet]"));
    expect(sheet.textContent).toContain("Keep this pane lit");
    const radios = [...sheet.querySelectorAll<HTMLInputElement>("input[type=radio]")];
    expect(radios.filter((r) => r.name === "fd-lit")).toHaveLength(2);
    const slider = must(sheet.querySelector<HTMLInputElement>("input[type=range]"));
    expect([slider.min, slider.max, slider.value]).toEqual(["20", "90", "62"]);
    act(() => { slider.value = "80"; slider.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(focusPrefs.value.scrim).toBe(80);
    expect(sheet.textContent).toContain("80%");
    await act(async () => { must(radios.find((r) => r.name === "fd-lit" && r.parentElement?.textContent?.includes("dev.mini.browser"))).click(); });
    await act(async () => { must(radios.find((r) => r.name === "fd-len" && r.parentElement?.textContent?.includes("50 min"))).click(); });
    const one = must([...sheet.querySelectorAll<HTMLInputElement>("input[type=checkbox]")][0]);
    await act(async () => { one.click(); });
    expect(focusPrefs.value.onePaneLit).toBe(true);
    expect(sheet.textContent).toContain("nobody is told");
    await press(byText("Start 50 min"));
    expect(focusRun.value).toMatchObject({ lit: "browser", minutes: 50, scrim: 80, onePaneLit: true });
    expect(focusSheetOpen.value).toBe(false);
    expect(focusPrefs.value.minutes).toBe(50);
  });

  it("the chip shows what is held, a soft dot for what waits for you, and ends the block in one press", async () => {
    startFocus();
    draw(h(FocusChip, {}));
    let chip = must($("[data-testid=focus-chip]"));
    expect(chip.textContent).toContain("Focus ·");
    expect($("[data-testid=focus-dot]")).toBeNull();
    act(() => { toasts.value; });
    await act(async () => { pendingRequests.value = [req("a")]; });
    draw(h(FocusChip, {}));
    chip = must($("[data-testid=focus-chip]"));
    expect($("[data-testid=focus-dot]")).not.toBeNull();
    expect(chip.getAttribute("aria-label")).toBe("End focus block now. 0 notices held so far. 1 thing is waiting for you.");
    // The request is kept out of the toast stack: a dot, never a banner.
    draw(h(Toasts, {}));
    expect((must(stack.props.at(-1)).items as { id: string | number }[]).map((i) => i.id)).not.toContain("req:a");
    draw(h(FocusChip, {}));
    await press($("[data-testid=focus-chip]"));
    expect(focusRun.value).toBeNull();
    expect(focusDigest.value?.endedBy).toBe("you");
    draw(h(Toasts, {}));
    expect((must(stack.props.at(-1)).items as { id: string | number }[]).map((i) => i.id)).toContain("req:a");
  });

  it.each(["same visit", "turned off", "ended then turned off"] as const)("keeps a delayed digest in its own Lab visit (%s)", async (when) => {
    let finish!: (rows: ApprovalRequest[]) => void;
    const held = new Promise<ApprovalRequest[]>(resolve => { finish = resolve; });
    vi.mocked(api.requests).mockReturnValueOnce(held);
    const dashboard = () => draw(h("div", {}, h("button", { id: "focusdim-other" }, "Keep typing"), h(FocusChip, {}),
      h(FocusMenuItems, { close: () => {} }), h(FocusDigestMount, {})));
    await act(() => { startFocus(); pendingRequests.value = [req("fixture")]; });
    dashboard();
    await act(() => { pendingRequests.value = []; });

    if (when !== "turned off") await press($("[data-testid=focus-chip]"));
    if (when !== "same visit") await act(() => { labFocusDim.value = false; });
    expect(api.requests).toHaveBeenCalledExactlyOnceWith("all");
    expect(document.documentElement.dataset.focusdim).toBeUndefined();
    expect($("[data-testid=focus-digest]")).toBeNull();
    if (when !== "same visit") await act(() => { labFocusDim.value = true; });
    const other = must($("#focusdim-other"));
    other.focus();

    await act(async () => { finish([]); await held; });
    dashboard();
    expect(focusDigest.value?.endedBy).toBe(when === "turned off" ? "lab-off" : "you");
    if (when !== "same visit") {
      expect($("[data-testid=focus-digest]")).toBeNull();
      expect(document.activeElement).toBe(other);
      expect(document.documentElement.dataset.focusdim).toBeUndefined();
      await press(byText("What waited during the last block"));
      dashboard();
    }
    expect($("[data-testid=focus-digest]")).not.toBeNull();
    expect(api.decide).not.toHaveBeenCalled();
  });

  it("the digest lists what waited and what was held, each one press to open, and answers nothing", async () => {
    const undo = vi.fn();
    const d: FocusDigest = {
      startedAt: T0, endedAt: T0 + 25 * 60_000, plannedEnd: T0 + 25 * 60_000, endedBy: "time", litName: "Notes", dropped: 0,
      requestState: { a: "waiting", b: "denied" },
      entries: [
        { id: "ra", kind: "request", outcome: "dot", from: "Agent", text: "Send the invite to 12 people", at: T0 + 60_000, requestId: "a", why: "An approval waiting for you." },
        { id: "rb", kind: "request", outcome: "dot", from: "Agent", text: "Read your calendar", at: T0 + 2 * 60_000, requestId: "b", why: "An approval waiting for you." },
        { id: "im", kind: "mention", outcome: "dot", from: "Tomas", text: "mentioned you in Launch", at: T0 + 3 * 60_000, inboxKey: "k1", why: "It mentions you." },
        { id: "n1", kind: "notice", outcome: "held", from: "Browser", text: "Download finished", at: T0 + 4 * 60_000, source: { app: "dev.mini.browser", item: "browser" }, action: "Undo", onAction: undo, actionUntil: T0 + 60 * 60_000 },
        { id: "n2", kind: "notice", outcome: "held", from: "Mail", text: "New mail", at: T0 + 5 * 60_000, source: { app: "dev.mini.mail" } },
      ],
    };
    vi.setSystemTime(T0 + 25 * 60_000);
    act(() => { inboxItems.value = [{ key: "k1", note: {} } as never]; focusDigest.value = d; focusDigestOpen.value = true; });
    draw(h(FocusDigestMount, {}));
    const dig = must($("[data-testid=focus-digest]"));
    expect(dig.textContent).toContain("25 minutes focused. 3 things waited for you, and 2 notices were held. 1 request is still waiting for your answer; nothing was answered for you.");
    const waited = must($('[aria-label="Waited for you"]'));
    expect(waited.textContent).toContain("Still waiting for your answer. Nothing was answered for you.");
    expect(waited.textContent).toContain("Answered elsewhere during the block: declined.");
    // No Approve or Deny anywhere: only ways to open.
    expect([...document.querySelectorAll("[data-testid=focus-digest] button")].map((b) => b.textContent)).toEqual(["Review", "Open", "Open", "Undo"]);
    const held = must($('[aria-label="Held"]'));
    expect(held.textContent).toContain("Mail is not open in this workspace.");

    await press(byText("Undo", held));
    expect(undo).toHaveBeenCalledTimes(1);
    expect(byText("Undo", must($('[aria-label="Held"]')))).toBeUndefined();

    await press(byText("Open", must($('[aria-label="Held"]'))));
    expect(focusedId.value).toBe("browser");
    expect(focusDigestOpen.value).toBe(false);

    act(() => { focusDigestOpen.value = true; });
    draw(h(FocusDigestMount, {}));
    await press(byText("Open", must($('[aria-label="Waited for you"]'))));
    expect(opened.keys).toEqual(["k1"]);

    act(() => { focusDigestOpen.value = true; });
    draw(h(FocusDigestMount, {}));
    await press(byText("Review", must($('[aria-label="Waited for you"]'))));
    expect(reviewRequestId.value).toBe("a");
    expect(api.decide).not.toHaveBeenCalled();
  });

  it("the digest has no scroll box of its own: the dialog's is the one the keyboard reaches", () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "focusDim.css"), "utf8");
    expect(css.match(/\.fd-digest \{[^}]*\}/)?.[0]).not.toMatch(/overflow|max-height/);
  });

  it("the menu ends a running block and reopens the last digest", async () => {
    startFocus();
    const close = vi.fn();
    draw(h(FocusMenuItems, { close }));
    await press(byText("Focus block"));
    expect(focusRun.value).toBeNull();
    await act(async () => { await endFocus("you"); });
    act(() => { focusDigestOpen.value = false; });
    draw(h(FocusMenuItems, { close }));
    await press(byText("What waited during the last block"));
    expect(focusDigestOpen.value).toBe(true);
  });
});
