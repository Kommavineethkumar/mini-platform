// @vitest-environment happy-dom
// ErrorState with Kind failures (labs.kind): with the switch off the markup is exactly what it is today (with Pre-mended on
// or off); with it on, the card's words come from the shared catalogue: plain sentences, the code behind Details, and the
// one fix Mini can make itself when trying again cannot help. A staged fix (Pre-mended) still comes first.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import { HostError } from "../../api/client";
import { humanError } from "../common/errors";
import { setKindFixRunner } from "../common/kindFailures";
import { ErrorState, useStagedFix } from "../common/ui";
import type { StagedFix } from "../common/fixPlanners";
import { labKind, labPremended, resetLabsForTest } from "../../state/labs";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); resetLabsForTest(); setKindFixRunner(null); });

const mount = (vnode: ComponentChild) => act(() => { render(vnode, root); });
const html = (vnode: ComponentChild) => { const el = document.createElement("div"); act(() => { render(vnode, el); }); const out = el.innerHTML.replace(/fail-t\d+/g, "fail-t"); act(() => { render(null, el); }); return out; };
const one = <T extends Element = HTMLElement>(sel: string): T => { const el = root.querySelector<T>(sel); if (!el) throw new Error(`missing ${sel}`); return el; };
const buttons = () => [...root.querySelectorAll<HTMLButtonElement>(".mini-fail-acts button")].map((b) => b.textContent?.trim()).filter((t) => t !== "Details");
const button = (label: string) => { const b = [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === label); if (!b) throw new Error(`missing button ${label}`); return b; };
const fact = (n: number) => root.querySelector(`.mini-fail-fact[data-step="${n}"] dd`)?.textContent;

const disk = new HostError(500, { code: "internal", message: "No space left on device (os error 28)" });
const session = new HostError(401, { code: "unauthenticated", message: "missing token" });

describe("Kind failures off", () => {
  it("the switch defaults to off", () => { expect(labKind.value).toBe(false); });

  it("draws the same markup whether or not a cause is passed, with Pre-mended off and on", () => {
    const retry = () => {};
    const props = { error: humanError(disk), onRetry: retry, title: "Mini cannot load activity" };
    const today = html(h(ErrorState, props));
    expect(html(h(ErrorState, { ...props, cause: disk }))).toBe(today);
    expect(today).not.toContain("mini-error-card");
    labPremended.value = true;
    const mended = html(h(ErrorState, props));
    expect(html(h(ErrorState, { ...props, cause: disk }))).toBe(mended);
    expect(mended).not.toContain("data-kind");
  });
});

describe("Kind failures on", () => {
  beforeEach(() => { labKind.value = true; });

  it("a full disk: plain words, the system's words behind Details, and See what uses space opens Settings › Advanced › Diagnostics", () => {
    const run = vi.fn();
    setKindFixRunner(run);
    const retry = vi.fn();
    mount(h(ErrorState, { error: humanError(disk), cause: disk, onRetry: retry, title: "Mini cannot load activity" }));
    const card = one(".mini-error-card");
    expect(card.getAttribute("data-kind")).toBe("storage");
    expect(card.getAttribute("data-kind-fix")).toBe("settings");
    expect(fact(1)).toBe("This computer’s disk is full, so Mini could not write what it needed to.");
    expect(root.querySelector(".mini-fail-fact dd")?.textContent).not.toContain("os error");
    expect(buttons()).toContain("See what uses space");
    expect(buttons()).not.toContain("Try again");
    act(() => { button("See what uses space").click(); });
    expect(run).toHaveBeenCalledWith({ id: "settings", label: "See what uses space", section: "diagnostics" });
    expect(retry).not.toHaveBeenCalled();
    act(() => { button("Details").click(); });
    expect(root.textContent).toContain("internal · HTTP 500: No space left on device (os error 28)");
  });

  it("finds the kind from the shell's own words when the page passes no cause: a lost session offers Reload the window", () => {
    const run = vi.fn();
    setKindFixRunner(run);
    mount(h(ErrorState, { error: humanError(session), onRetry: () => {} }));
    expect(one(".mini-error-card").getAttribute("data-kind")).toBe("session");
    expect(fact(1)).toBe("Mini lost its connection to its own host on this computer, so it could not do that.");
    act(() => { button("Reload the window").click(); });
    expect(run).toHaveBeenCalledWith({ id: "reload", label: "Reload the window" });
  });

  it("with no runner registered (an app drawing ErrorState on its own) the card falls back to the caller's Try again", () => {
    const retry = vi.fn();
    mount(h(ErrorState, { error: humanError(session), onRetry: retry }));
    expect(buttons()).toEqual(["Try again"]);
    act(() => { button("Try again").click(); });
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("a timeout keeps the caller's Try again, and the caller's own safe line wins over the catalogue's", () => {
    const retry = vi.fn();
    const t = new HostError(504, { code: "timeout", message: "" });
    mount(h(ErrorState, { error: humanError(t), cause: t, onRetry: retry, safe: "Nothing was changed. Mini was only reading." }));
    expect(fact(1)).toBe("That took too long, so Mini stopped waiting.");
    expect(root.textContent).toContain("Nothing was changed. Mini was only reading.");
    expect(buttons()).toEqual(["Try again"]);
  });

  it("a rule is drawn as blocked and opens Agent and access", () => {
    setKindFixRunner(() => {});
    const r = new HostError(403, { code: "denied_by_rule", message: "Never let the agent send mail." });
    mount(h(ErrorState, { error: humanError(r), cause: r, onRetry: () => {} }));
    expect(one(".mini-error-card").getAttribute("data-tone")).toBe("blocked");
    expect(fact(1)).toBe("Never let the agent send mail.");
    expect(buttons()).toContain("Open Agent and access");
  });

  it("a refusal with nothing to mend offers no button: not permitted, and something this Mini cannot do", () => {
    const retry = vi.fn();
    const f = new HostError(403, { code: "forbidden", message: "forbidden" });
    mount(h(ErrorState, { error: humanError(f), cause: f, onRetry: retry }));
    expect(one(".mini-error-card").getAttribute("data-kind")).toBe("forbidden");
    expect(one(".mini-error-card").getAttribute("data-tone")).toBe("blocked");
    expect(fact(3)).toBe("Ask whoever manages this Mini or your organisation.");
    expect(buttons()).toEqual([]);
    act(() => { render(null, root); });

    const u = new HostError(501, { code: "unsupported_role", message: "" });
    mount(h(ErrorState, { error: humanError(u), cause: u, onRetry: retry }));
    expect(one(".mini-error-card").getAttribute("data-kind")).toBe("unsupported");
    expect(buttons()).toEqual([]);
    expect(root.textContent).not.toContain("Try again");
  });

  it("a caller that says its own thing to do keeps its Try again, even for a refusal", () => {
    const f = new HostError(403, { code: "forbidden", message: "forbidden" });
    mount(h(ErrorState, { error: humanError(f), cause: f, onRetry: () => {}, todo: "Sign in as an admin, then try again." }));
    expect(buttons()).toEqual(["Try again"]);
  });

  it("locked keeps Try again: it works once the person has unlocked Mini", () => {
    const l = new HostError(423, { code: "internal", message: "locked", detail: { reason: "sealed_locked" } });
    mount(h(ErrorState, { error: humanError(l), cause: l, onRetry: () => {} }));
    expect(one(".mini-error-card").getAttribute("data-kind")).toBe("locked");
    expect(buttons()).toEqual(["Try again"]);
  });

  it("an error it does not know keeps the caller's plain words", () => {
    mount(h(ErrorState, { error: "This snapshot is gone, has expired, or is not shared with you." }));
    expect(one(".mini-error-card").getAttribute("data-kind")).toBe("unknown");
    expect(fact(1)).toBe("This snapshot is gone, has expired, or is not shared with you.");
  });

  it("a lost host: the card tries again by itself and says so", () => {
    vi.useFakeTimers();
    try {
      const retry = vi.fn(() => Promise.resolve());
      mount(h(ErrorState, { error: humanError(new TypeError("Failed to fetch")), onRetry: retry }));
      expect(one(".mini-error-card").getAttribute("data-kind")).toBe("host");
      expect(root.textContent).toContain("Mini will try again when it reconnects.");
      act(() => { vi.advanceTimersByTime(2100); });
      expect(retry).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it("a portal 429: the rate kind on main's warning card, with its countdown and Try again now", async () => {
    vi.useFakeTimers();
    try {
      const limited = new HostError(429, { code: "rate_limited" as never, message: "Too Many Requests", detail: { portalStatus: 429, retryAfterMs: 12_000 } });
      const retry = vi.fn(() => Promise.resolve());
      mount(h(ErrorState, { error: humanError(limited), cause: limited, onRetry: retry, title: "Mini cannot load the team" }));
      const card = one(".mini-error-card");
      expect(card.getAttribute("data-kind")).toBe("rate");
      expect(card.getAttribute("data-failure")).toBe("limit");
      expect(card.getAttribute("data-tone")).toBe("warn");
      expect(fact(1)).toBe("The service asked Mini to slow down for a moment.");
      expect(fact(2)).toBe("Nothing was lost. Mini will try again in 12 seconds.");
      expect(fact(3)).toBe("Mini tries again by itself once the wait is over, or press Try again now.");
      expect(buttons()).toContain("Try again now");
      await act(async () => { vi.advanceTimersByTime(12_000); });
      expect(retry).toHaveBeenCalledTimes(1);
      // Without the error itself, the shell's own words still read as the same kind.
      mount(h(ErrorState, { error: humanError(limited), onRetry: retry }));
      expect(one(".mini-error-card").getAttribute("data-kind")).toBe("rate");
    } finally { vi.useRealTimers(); }
  });

  it("a staged fix (Pre-mended) still comes first", () => {
    labPremended.value = true;
    const plan: StagedFix = { id: "x", summary: "Put it back.", diff: ["− a", "+ b"], done: "Done.", apply: async () => {}, undo: async () => {} };
    function Page() {
      const held = useStagedFix(plan, "A setting is wrong.");
      return h(ErrorState, { title: "A setting is wrong", error: held!.message, fix: held });
    }
    mount(h(Page, {}));
    expect(one(".mini-error-card").getAttribute("data-fix")).toBe("x");
    expect(root.querySelector("[data-kind]")).toBeNull();
    expect(buttons()).toContain("Fix it");
  });
});
