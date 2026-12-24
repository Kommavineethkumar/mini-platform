// @vitest-environment happy-dom
// The four-cell approval card in a real DOM: what it carries, which verbs it offers (TRUST-SPEC 5.4), the click-through
// guard and one-send rule, focus, keys, what it announces, the compact form, and that its stylesheet takes every value
// from a token.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { render } from "preact";
import { act } from "preact/test-utils";
import {
  ApprovalCard, GUARD_MS, approvalDecisions, approvalPrimary, approvalRisk, decisionLabel, decisionResult, type ApprovalCardProps,
} from "./approvalCard";
import { HAND_PRESS_ATTR } from "@mini/types/remoteHand";

let root: HTMLElement;
beforeEach(() => { vi.useFakeTimers(); root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.useRealTimers(); });

const base: ApprovalCardProps = {
  who: "agent", source: "Mini", title: "Move 12 files to Archive", because: "Because you asked it to tidy the launch folder.",
  what: "Move 12 files", where: "Files, Atlas folder", cost: "Free", undo: "Undo for 30 days", alwaysScope: "this folder", risk: "low", onDecide: () => {},
};
const mount = (p: Partial<ApprovalCardProps> = {}) => { act(() => { render(<ApprovalCard {...base} {...p} />, root); }); return root.querySelector<HTMLElement>(".mini-approval")!; };
/** Mount and let the click-through guard pass. */
const ready = (p: Partial<ApprovalCardProps> = {}) => { const c = mount(p); act(() => { vi.advanceTimersByTime(GUARD_MS); }); return c; };
const verbs = () => [...root.querySelectorAll<HTMLButtonElement>(".mini-approval-verbs button[data-decision]")];
const verb = (d: string) => root.querySelector<HTMLButtonElement>(`.mini-approval-verbs button[data-decision="${d}"]`)!;
const click = (b: HTMLElement) => act(() => { b.click(); });
const key = (target: Element, k: string, init: KeyboardEventInit = {}) => {
  const ev = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init });
  act(() => { target.dispatchEvent(ev); });
  return ev;
};

describe("ApprovalCard rendering", () => {
  it("draws the badge, risk word, title, because line and the four cells in order", () => {
    const card = mount();
    expect(card.getAttribute("role")).toBe("group");
    expect(card.dataset.who).toBe("agent");
    expect(card.querySelector(".mini-approval-badge")!.textContent).toBe("Agent · Mini");
    expect(card.querySelector(".mini-approval-risk")!.textContent).toBe("Low risk");
    const t = card.querySelector(".mini-approval-title")!;
    expect(t.textContent).toBe("Move 12 files to Archive");
    expect(card.getAttribute("aria-labelledby")).toBe(t.id);
    expect(card.getAttribute("aria-describedby")).toBe(card.querySelector(".mini-approval-because")!.id);
    expect([...card.querySelectorAll("dt")].map((d) => d.textContent)).toEqual(["What", "Where", "Cost", "Undo"]);
    expect([...card.querySelectorAll("dd")].map((d) => d.textContent)).toEqual(["Move 12 files", "Files, Atlas folder", "Free", "Can be undone: Undo for 30 days"]);
  });

  it("marks a guest with its own badge word, not colour alone", () => {
    const card = mount({ who: "guest", source: "codex-bridge" });
    expect(card.dataset.who).toBe("guest");
    expect(card.querySelector(".mini-approval-badge")!.textContent).toBe("Guest · codex-bridge");
  });

  it("defaults the risk by kind and lets the host override the words", () => {
    expect(approvalRisk({ kind: "read" })).toBe("low");
    expect(approvalRisk({ kind: "pay" })).toBe("high");
    expect(approvalRisk({})).toBe("medium");
    const card = mount({ risk: "high", riskLabel: "High risk. Sends or publishes." });
    expect(card.dataset.risk).toBe("high");
    expect(card.querySelector(".mini-approval-risk")!.textContent).toBe("High risk. Sends or publishes.");
  });

  it.each(["read", "change", "send", "pay", "delete"] as const)("draws a glyph for kind %s", (kind) => {
    const card = mount({ kind });
    expect(card.dataset.kind).toBe(kind);
    expect(card.querySelector(".mini-approval-title svg")).not.toBeNull();
  });

  it("carries a muted sub line under a cell", () => {
    const card = mount({ what: { text: "Send 1 email", sub: "86 words" } });
    const dd = card.querySelector(".mini-approval-cell dd")!;
    expect(dd.querySelector(".mini-approval-sub")!.textContent).toBe("86 words");
    expect(dd.textContent).toBe("Send 1 email86 words");
  });

  it.each([["undoable", "Can be undone"], ["partly", "Partly undoable"], ["no", "Cannot be undone"], ["readonly", "Read only"]] as const)(
    "the Undo cell for %s is a glyph and words", (undoState, word) => {
      const cell = mount({ undoState }).querySelector<HTMLElement>(`.mini-approval-cell[data-undo="${undoState}"]`)!;
      expect(cell.querySelector("svg")).not.toBeNull();
      expect(cell.querySelector(".sr-only")!.textContent).toContain(word);
    });

  it("omits the because line, preview, expiry, note and review when not given", () => {
    const card = mount({ because: undefined });
    expect(card.hasAttribute("aria-describedby")).toBe(false);
    for (const sel of [".mini-approval-because", ".mini-approval-preview", ".mini-approval-expires", ".mini-approval-note", ".mini-approval-error", '[data-action="review"]']) expect(card.querySelector(sel)).toBeNull();
  });

  it("shows the preview, note and the expiry as hidden text in a <time>", () => {
    const card = mount({ children: <pre>diff</pre>, expires: "Expires in 4 min.", expiresAt: "2030-01-01T10:04:00Z", note: "A 30-day undo." });
    expect(card.querySelector(".mini-approval-preview pre")!.textContent).toBe("diff");
    const time = card.querySelector("time.mini-approval-expires")!;
    expect(time.getAttribute("datetime")).toBe("2030-01-01T10:04:00Z");
    expect(time.getAttribute("aria-hidden")).toBe("true");
    expect(card.querySelector(".mini-approval-note")!.textContent).toBe("A 30-day undo.");
  });

  it("keeps the expiry out of the spoken text without a date", () => {
    expect(mount({ expires: "Expires soon" }).querySelector("span.mini-approval-expires")!.getAttribute("aria-hidden")).toBe("true");
  });

  it("passes id, class and attrs through to the root", () => {
    const card = mount({ id: "req-1", class: "extra", attrs: { "data-test": "x" } });
    expect(card.id).toBe("req-1");
    expect(card.classList.contains("mini-approval")).toBe(true);
    expect(card.classList.contains("extra")).toBe(true);
    expect(card.dataset.test).toBe("x");
  });
});

describe("ApprovalCard verbs (TRUST-SPEC 5.4)", () => {
  const offers = (p: Partial<ApprovalCardProps>) => approvalDecisions({ alwaysScope: "this", ...p });

  it("puts Don't allow first and Allow for this task primary at low risk", () => {
    mount();
    expect(verbs().map((b) => b.dataset.decision)).toEqual(["deny", "once", "task", "always"]);
    expect(verbs().map((b) => b.textContent)).toEqual(["Don't allow", "Allow once", "Allow for this task", "Always for this folder"]);
    expect(verbs().filter((b) => b.classList.contains("primary")).map((b) => b.dataset.decision)).toEqual(["task"]);
  });

  it("makes Allow once primary at medium and high, never Don't allow", () => {
    mount({ risk: "medium" });
    expect(verb("once").classList.contains("primary")).toBe(true);
    expect(approvalPrimary(["deny"], "high")).toBeUndefined();
  });

  it("offers only once and deny at high risk and when it cannot be undone", () => {
    expect(offers({ kind: "change", risk: "high" })).toEqual(["deny", "once"]);
    expect(offers({ kind: "change", risk: "low", undoState: "no" })).toEqual(["deny", "once"]);
  });

  it("never offers Always for send, pay or delete", () => {
    for (const kind of ["send", "delete"] as const) expect(offers({ kind, risk: "medium", taskScope: "x" })).toEqual(["deny", "once", "task"]);
    expect(offers({ kind: "pay", risk: "medium" })).toEqual(["deny", "once"]);
  });

  it("binds the task yes for send and delete to a place, and says the place", () => {
    expect(offers({ kind: "send", risk: "medium" })).toEqual(["deny", "once"]);
    mount({ kind: "send", risk: "medium", taskScope: "northwind.example" });
    expect(verb("task").textContent).toBe("Allow for this task, northwind.example only");
    expect(decisionResult("task", { taskScope: "northwind.example" })).toBe("Allowed for this task, northwind.example only.");
  });

  it("has no Always without a scope and takes a host task label", () => {
    mount({ alwaysScope: undefined, taskLabel: "Allow for this conversation" });
    expect(verbs().map((b) => b.dataset.decision)).toEqual(["deny", "once", "task"]);
    expect(verb("task").textContent).toBe("Allow for this conversation");
  });

  it("lets decisions narrow the table, never widen it", () => {
    expect(offers({ kind: "change", risk: "low", decisions: ["always", "deny"] })).toEqual(["deny", "always"]);
    expect(offers({ kind: "pay", decisions: ["always", "task", "once", "deny"] })).toEqual(["deny", "once"]);
  });

  it("labels and results", () => {
    expect(decisionLabel("always", { alwaysScope: "this sheet" })).toBe("Always for this sheet");
    expect(decisionResult("deny")).toBe("Not allowed. Nothing happened.");
  });

  it("adds host actions after the verbs", () => {
    mount({ actions: <button type="button" class="btn ghost sm" data-x="steer">Deny & steer…</button> });
    const row = root.querySelector(".mini-approval-verbs")!;
    expect(row.lastElementChild!.getAttribute("data-x")).toBe("steer");
  });
});

describe("ApprovalCard guard and sending", () => {
  it("keeps grants inert for the guard after mount, but Don't allow works at once", () => {
    const onDecide = vi.fn();
    mount({ onDecide });
    expect(verb("once").getAttribute("aria-disabled")).toBe("true");
    expect(verb("deny").hasAttribute("aria-disabled")).toBe(false);
    click(verb("once"));
    expect(onDecide).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(GUARD_MS); });
    expect(verb("once").hasAttribute("aria-disabled")).toBe(false);
    click(verb("once"));
    expect(onDecide).toHaveBeenCalledWith("once");
  });

  it("re-arms the guard when the request changes under the pointer", () => {
    const onDecide = vi.fn();
    ready({ onDecide });
    mount({ onDecide, title: "Delete 12 files" });
    click(verb("once"));
    expect(onDecide).not.toHaveBeenCalled();
  });

  it("sends one decision until the host clears busy without deciding", () => {
    const onDecide = vi.fn();
    ready({ onDecide });
    click(verb("once"));
    click(verb("deny"));
    expect(onDecide.mock.calls.map((c) => c[0])).toEqual(["once"]);
    mount({ onDecide, busy: "once" });
    mount({ onDecide, error: "The answer could not be sent." });
    click(verb("deny"));
    expect(onDecide.mock.calls.map((c) => c[0])).toEqual(["once", "deny"]);
  });

  it("ignores every grant while a remote-hand press is being dispatched, but still takes Don't allow", () => {
    const onDecide = vi.fn();
    ready({ onDecide });
    document.documentElement.setAttribute(HAND_PRESS_ATTR, "");
    try {
      for (const d of ["once", "task", "always"]) click(verb(d));
      expect(onDecide).not.toHaveBeenCalled();
      click(verb("deny"));
      expect(onDecide).toHaveBeenCalledWith("deny");
    } finally {
      document.documentElement.removeAttribute(HAND_PRESS_ATTR);
    }
    mount({ onDecide, error: "The answer could not be sent." });
    click(verb("once"));
    expect(onDecide.mock.calls.map((c) => c[0])).toEqual(["deny", "once"]);
  });

  it("marks every verb inert while sending, the sent one busy, and keeps focus", () => {
    const onDecide = vi.fn();
    const card = ready({ onDecide });
    verb("task").focus();
    mount({ busy: "task", onDecide });
    expect(card.getAttribute("aria-busy")).toBe("true");
    expect(verbs().every((b) => b.getAttribute("aria-disabled") === "true" && !b.disabled)).toBe(true);
    expect(verb("task").getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(verb("task"));
    click(verb("deny"));
    expect(onDecide).not.toHaveBeenCalled();
  });
});

describe("ApprovalCard states and announcements", () => {
  it("announces the wait politely while undecided", () => {
    const status = mount().querySelector<HTMLElement>('[role="status"]')!;
    expect(status.classList.contains("sr-only")).toBe(true);
    expect(status.textContent).toBe("Mini is waiting for you to allow: Move 12 files to Archive.");
  });

  it("announces the last minute once, from expiresAt", () => {
    vi.setSystemTime(new Date("2030-01-01T10:00:00Z"));
    const card = mount({ expires: "Expires in 3 min.", expiresAt: "2030-01-01T10:03:00Z" });
    const status = card.querySelector('[role="status"]')!;
    expect(status.textContent).toContain("waiting");
    act(() => { vi.advanceTimersByTime(2 * 60_000); });
    expect(status.textContent).toBe("One minute left to answer: Move 12 files to Archive.");
  });

  it.each([
    ["once", "allow", "Allowed once."],
    ["task", "allow", "Allowed for this task."],
    ["always", "allow", "Always allowed for this folder."],
    ["deny", "deny", "Not allowed. Nothing happened."],
  ] as const)("replaces the verbs with a visible result once decided %s", (decided, result, text) => {
    const card = mount({ decided });
    expect(card.querySelector(".mini-approval-verbs")).toBeNull();
    const status = card.querySelector<HTMLElement>('[role="status"]')!;
    expect(status.classList.contains("sr-only")).toBe(false);
    expect(status.dataset.result).toBe(result);
    expect(status.textContent).toBe(text);
    expect(card.dataset.decided).toBe(decided);
  });

  it("moves focus to the result when the pressed verb goes away", () => {
    ready();
    verb("once").focus();
    mount({ decided: "once" });
    expect(document.activeElement).toBe(root.querySelector('[role="status"]'));
  });

  it("does not take focus when it mounts already decided", () => {
    mount({ decided: "deny" });
    expect(document.activeElement).toBe(document.body);
  });

  it("shows a send error as an alert", () => {
    expect(mount({ error: "The answer could not be sent." }).querySelector('[role="alert"]')!.textContent).toBe("The answer could not be sent.");
  });

  it("names the verb group", () => {
    expect(mount().querySelector(".mini-approval-verbs")!.getAttribute("aria-label")).toBe("Your answer");
  });
});

describe("ApprovalCard keyboard and focus", () => {
  it("leaves Escape to the host and has no shortcut for a yes or a no", () => {
    const onDecide = vi.fn();
    ready({ onDecide });
    const ev = key(verb("once"), "Escape");
    expect(ev.defaultPrevented).toBe(false);
    key(verb("once"), "Enter", { metaKey: true, ctrlKey: true });
    expect(onDecide).not.toHaveBeenCalled();
    for (const b of verbs()) expect(b.hasAttribute("aria-keyshortcuts")).toBe(false);
  });

  it("Mod+Enter is Review, except in a text field", () => {
    const onReview = vi.fn();
    ready({ onReview, children: <input aria-label="Note" /> });
    const r = root.querySelector<HTMLButtonElement>('[data-action="review"]')!;
    expect(r.getAttribute("aria-keyshortcuts")).toMatch(/^(Meta|Control)\+Enter$/);
    key(verb("once"), "Enter", { metaKey: true, ctrlKey: true });
    expect(onReview).toHaveBeenCalledOnce();
    key(root.querySelector("input")!, "Enter", { metaKey: true, ctrlKey: true });
    expect(onReview).toHaveBeenCalledOnce();
    click(r);
    expect(onReview).toHaveBeenCalledTimes(2);
  });

  it("never takes focus without autoFocus", () => {
    mount();
    expect(document.activeElement).toBe(document.body);
  });

  it("autoFocus lands on the primary at low and medium, Don't allow at high or when it cannot be undone", () => {
    mount({ autoFocus: true });
    expect(document.activeElement).toBe(verb("task"));
    act(() => { render(null, root); });
    mount({ autoFocus: true, risk: "high" });
    expect(document.activeElement).toBe(verb("deny"));
    act(() => { render(null, root); });
    mount({ autoFocus: true, undoState: "no" });
    expect(document.activeElement).toBe(verb("deny"));
  });

  it("the verbs are buttons in Tab order", () => {
    mount();
    for (const b of verbs()) { expect(b.type).toBe("button"); expect(b.tabIndex).toBe(0); }
  });
});

describe("ApprovalCard compact", () => {
  it("is the thread form: cells, Review and actions, no because, sub lines, preview or decisions", () => {
    const onReview = vi.fn();
    const card = mount({ variant: "compact", onReview, children: <pre>diff</pre>, what: { text: "Send 1 email", sub: "86 words" } });
    expect(card.dataset.variant).toBe("compact");
    expect(card.hasAttribute("aria-describedby")).toBe(false);
    for (const sel of [".mini-approval-because", ".mini-approval-preview", ".mini-approval-sub"]) expect(card.querySelector(sel)).toBeNull();
    expect(verbs()).toEqual([]);
    expect(card.querySelectorAll("dt").length).toBe(4);
    expect(card.querySelector('[data-action="review"]')?.className).toBe("btn primary sm");
  });
});

describe("approvalCard.css", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const css = readFileSync(join(here, "approvalCard.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const tokens = readFileSync(join(here, "..", "tokens.css"), "utf8");
  const decls = [...css.matchAll(/([a-z-]+)\s*:\s*([^;{}]+)[;}]/g)].map((m) => ({ prop: m[1], value: m[2].trim() }))
    .filter((d) => !/^(hover|focus|not|nth|is|where|last|first)/.test(d.prop));
  const sized = /^(color|background|border|outline|box-shadow|font-size|font-weight|line-height|letter-spacing|border-radius|padding|margin|gap|opacity|transition|animation|min-height|max-height|height|width)/;

  it("has no colour literals", () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/i);
  });

  it("takes every colour, size, weight, radius, space, width, opacity and duration from var()", () => {
    const bad = decls.filter((d) => sized.test(d.prop)).filter((d) => {
      const rest = d.value.replace(/var\(--[a-z0-9-]+\)/g, "").replace(/calc\(\s*\*\s*\d+\s*\)/g, "");
      return /\d/.test(rest.replace(/\b0\b/g, "").replace(/\b1fr\b/g, ""));
    });
    expect(bad, JSON.stringify(bad)).toEqual([]);
  });

  it("only uses tokens that tokens.css declares (or the card's own --approval-* locals)", () => {
    const used = new Set([...css.matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1]));
    const missing = [...used].filter((t) => !t.startsWith("--approval-") && !new RegExp(`${t}\\s*:`).test(tokens));
    expect(missing).toEqual([]);
  });

  it("adds no motion of its own and draws edges in forced colours", () => {
    expect(css).not.toMatch(/\b(transition|animation)\s*:/);
    expect(css).toMatch(/forced-colors: active/);
  });

  it("text uses only inks the liquid material adjusts, never the --private fill", () => {
    const colours = decls.filter((d) => d.prop === "color").map((d) => d.value);
    expect(colours.some((v) => v.includes("--private"))).toBe(false);
  });
});

describe("ApprovalCard cells without data", () => {
  it("leaves out a cell the host has no data for and keeps the others in order", () => {
    const c = mount({ where: undefined, cost: undefined });
    expect([...c.querySelectorAll(".mini-approval-cell dt")].map((d) => d.textContent)).toEqual(["What", "Undo"]);
  });
  it("draws no cell list when no cell has data", () => {
    const c = mount({ what: undefined, where: undefined, cost: undefined, undo: undefined });
    expect(c.querySelector(".mini-approval-cells")).toBeNull();
  });
});
