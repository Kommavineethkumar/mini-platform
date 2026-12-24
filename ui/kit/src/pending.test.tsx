// @vitest-environment happy-dom
// The feedback ladder (developer/ui-guidelines.md, "Loading"): the rule as a pure function, the two hooks on a fake
// clock, and BusyButton at each stage. How the dimming, the spinner on a filled button and the stacked label look
// is not covered here; that takes the running shell.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Button } from "./components";
import { BusyButton, FEEDBACK_MS, pendingStage, useDelayed, usePending, type PendingStage } from "./pending";

let root: HTMLElement;

beforeEach(() => {
  vi.useFakeTimers();
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  vi.useRealTimers();
});

const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const must = <T,>(value: T | null | undefined): T => {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value;
};
const button = () => must(root.querySelector<HTMLButtonElement>("button"));
const press = () => {
  const e = new MouseEvent("click", { bubbles: true, cancelable: true });
  act(() => { button().dispatchEvent(e); });
  return e;
};

describe("pendingStage", () => {
  it("maps elapsed time to a stage", () => {
    expect([0, 99].map((ms) => pendingStage(ms))).toEqual(["quiet", "quiet"]);
    expect([100, 999].map((ms) => pendingStage(ms))).toEqual(["hold", "hold"]);
    expect([1000, 2999].map((ms) => pendingStage(ms))).toEqual(["spin", "spin"]);
    expect(pendingStage(3000)).toBe("stage");
    expect(pendingStage(Number.POSITIVE_INFINITY)).toBe("stage");
  });

  it("counts a negative or NaN time as 0", () => {
    expect(pendingStage(-5)).toBe("quiet");
    expect(pendingStage(Number.NaN)).toBe("quiet");
  });

  it("honours custom thresholds", () => {
    const at = { quiet: 10, spin: 20, stage: 30 };
    expect([9, 10, 19, 20, 29, 30].map((ms) => pendingStage(ms, at))).toEqual(["quiet", "hold", "hold", "spin", "spin", "stage"]);
  });

  it("the ladder is 100 ms, 1 s, 3 s, with a 200 ms reveal", () => {
    expect(FEEDBACK_MS).toEqual({ quiet: 100, spin: 1000, stage: 3000, reveal: 200 });
  });
});

describe("usePending", () => {
  // Every render's answer, so a stage that showed for one render only is still seen.
  let seen: PendingStage[] = [];
  function Probe({ busy, at }: { busy: boolean; at?: { quiet?: number; spin?: number; stage?: number } }) {
    seen.push(usePending(busy, at));
    return null;
  }
  const show = (busy: boolean, at?: { quiet?: number; spin?: number; stage?: number }) => act(() => { render(<Probe busy={busy} at={at} />, root); });
  const last = () => seen[seen.length - 1];
  beforeEach(() => { seen = []; });

  it("is idle when not busy, and stays idle", () => {
    show(false);
    wait(5000);
    expect(seen).toEqual(["idle"]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("is quiet on the first busy render, then climbs the ladder", () => {
    show(false);
    seen = [];
    show(true);
    expect(seen).toEqual(["quiet"]);
    wait(99);
    expect(last()).toBe("quiet");
    wait(1);
    expect(last()).toBe("hold");
    wait(899);
    expect(last()).toBe("hold");
    wait(1);
    expect(last()).toBe("spin");
    wait(1999);
    expect(last()).toBe("spin");
    wait(1);
    expect(last()).toBe("stage");
    wait(60_000);
    expect(last()).toBe("stage");
  });

  it("renders once per stage, not once per tick", () => {
    show(true);
    for (let ms = 0; ms < 5000; ms += 50) wait(50);
    expect(seen).toEqual(["quiet", "hold", "spin", "stage"]);
  });

  it("is idle at once when busy ends, and a second run starts at quiet", () => {
    show(true);
    wait(1500);
    expect(last()).toBe("spin");
    seen = [];
    show(false);
    expect(seen[0]).toBe("idle");
    expect(vi.getTimerCount()).toBe(0);
    seen = [];
    show(true);
    expect(seen).toEqual(["quiet"]);
    wait(100);
    expect(last()).toBe("hold");
  });

  it("honours custom thresholds, keeping the default for one left out", () => {
    show(true, { quiet: 10, spin: 50 });
    wait(10);
    expect(last()).toBe("hold");
    wait(40);
    expect(last()).toBe("spin");
    wait(2949);
    expect(last()).toBe("spin");
    wait(1);
    expect(last()).toBe("stage");
  });

  it("leaves no timer after unmount", () => {
    show(true);
    wait(150);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    act(() => { render(null, root); });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("useDelayed", () => {
  let seen: boolean[] = [];
  function Probe({ active, delayMs }: { active: boolean; delayMs?: number }) {
    seen.push(useDelayed(active, delayMs));
    return null;
  }
  const show = (active: boolean, delayMs?: number) => act(() => { render(<Probe active={active} delayMs={delayMs} />, root); });
  const last = () => seen[seen.length - 1];
  beforeEach(() => { seen = []; });

  it("turns true after 200 ms of unbroken activity", () => {
    show(true);
    wait(199);
    expect(last()).toBe(false);
    wait(1);
    expect(last()).toBe(true);
  });

  it("is false at once when the activity ends", () => {
    show(true);
    wait(500);
    seen = [];
    show(false);
    expect(seen[0]).toBe(false);
    expect(seen).not.toContain(true);
  });

  it("never turns true for work that ends at 150 ms", () => {
    show(true);
    wait(150);
    show(false);
    wait(1000);
    expect(seen).not.toContain(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("starts the wait again after a break", () => {
    show(true);
    wait(150);
    show(false);
    show(true);
    wait(199);
    expect(last()).toBe(false);
    wait(1);
    expect(last()).toBe(true);
  });

  it("takes its own delay", () => {
    show(true, 50);
    wait(49);
    expect(last()).toBe(false);
    wait(1);
    expect(last()).toBe(true);
  });
});

describe("BusyButton and the keyboard", () => {
  const field = document.createElement("input");
  const draw = (busy: boolean, gone = false) => act(() => { render(gone ? null : <BusyButton busy={busy}>Install</BusyButton>, root); });
  // An engine drops the focus of a button that turns itself off; the test page keeps it there, so it is taken off by hand.
  const dropped = () => { expect(button().disabled).toBe(true); field.focus(); field.blur(); expect(document.activeElement).toBe(document.body); };
  beforeEach(() => { document.body.append(field); draw(false); button().focus(); draw(true); wait(100); });
  afterEach(() => field.remove());
  it("gets the keyboard back once the work is over", () => {
    dropped(); draw(false);
    expect(document.activeElement).toBe(button());
  });
  it("leaves the keyboard where the person went meanwhile, a press on the page included", () => {
    dropped(); field.focus(); draw(false);
    expect(document.activeElement).toBe(field);
    button().focus(); draw(true); wait(100); dropped();
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    draw(false);
    expect(document.activeElement).toBe(document.body);
  });
});

describe("BusyButton", () => {
  let clicks = 0;
  type Extra = { busyLabel?: string; disabled?: boolean; icon?: string; type?: "button" | "submit" };
  const show = (busy: boolean, extra: Extra = {}) => act(() => {
    render(<BusyButton busy={busy} onClick={() => { clicks++; }} {...extra}>Install</BusyButton>, root);
  });
  const spinners = () => root.querySelectorAll(".mini-spin");
  beforeEach(() => { clicks = 0; });

  it("is the kit button when not busy", () => {
    show(false, { icon: "plus" });
    expect(button().hasAttribute("aria-busy")).toBe(false);
    expect(button().disabled).toBe(false);
    expect(button().className).toBe("btn");
    expect(button().textContent).toBe("Install");
    expect(button().querySelectorAll("svg").length).toBe(1);
    const e = press();
    expect(clicks).toBe(1);
    expect(e.defaultPrevented).toBe(false);
  });

  it("at 0 ms looks the same and swallows a repeat press", () => {
    show(true);
    expect(button().getAttribute("aria-busy")).toBe("true");
    expect(button().disabled).toBe(false);
    expect(button().textContent).toBe("Install");
    expect(spinners().length).toBe(0);
    const e = press();
    expect(clicks).toBe(0);
    expect(e.defaultPrevented).toBe(true);
  });

  it("a busy submit button does not send its form again", () => {
    let submits = 0;
    act(() => {
      render(<form onSubmit={(e) => { e.preventDefault(); submits++; }}><BusyButton busy type="submit">Save</BusyButton></form>, root);
    });
    act(() => { button().click(); });
    expect(submits).toBe(0);
  });

  it("is disabled from 100 ms", () => {
    show(true);
    wait(99);
    expect(button().disabled).toBe(false);
    wait(1);
    expect(button().disabled).toBe(true);
    expect(button().getAttribute("aria-busy")).toBe("true");
    expect(spinners().length).toBe(0);
  });

  it("a call that finishes at 60 ms never renders disabled", () => {
    const dimmed: boolean[] = [];
    const watch = new MutationObserver(() => { dimmed.push(button().disabled); });
    show(true);
    watch.observe(button(), { attributes: true });
    wait(60);
    show(false);
    wait(5000);
    watch.disconnect();
    expect(dimmed).not.toContain(true);
    expect(button().disabled).toBe(false);
    expect(button().hasAttribute("aria-busy")).toBe(false);
    press();
    expect(clicks).toBe(1);
  });

  it("adds one hidden spinner at 1 s and drops the icon", () => {
    show(true, { icon: "plus" });
    wait(999);
    expect(spinners().length).toBe(0);
    expect(button().querySelectorAll("svg").length).toBe(1);
    wait(1);
    expect(spinners().length).toBe(1);
    const wrapper = must(must(spinners()[0]).parentElement);
    expect(wrapper.getAttribute("aria-hidden")).toBe("true");
    expect(button().firstElementChild).toBe(wrapper);
    expect(button().textContent).toBe("Install");
    expect(button().querySelectorAll("svg").length).toBe(0);
  });

  it("a call that finishes at 500 ms never renders a spinner", () => {
    let spun = 0;
    const watch = new MutationObserver(() => { spun += spinners().length; });
    show(true, { icon: "plus" });
    watch.observe(button(), { childList: true, subtree: true });
    wait(500);
    show(false, { icon: "plus" });
    wait(5000);
    watch.disconnect();
    expect(spun).toBe(0);
    expect(spinners().length).toBe(0);
    expect(button().querySelectorAll("svg").length).toBe(1);
  });

  it("at 3 s shows busyLabel over the original label, which keeps its width", () => {
    show(true, { busyLabel: "Installing…" });
    wait(2999);
    expect(button().textContent).toBe("Install");
    wait(1);
    const slot = must(button().querySelector<HTMLElement>("span[style*='inline-grid']"));
    const cells = Array.from(slot.children) as HTMLElement[];
    expect(cells.length).toBe(2);
    const was = must(cells[0]);
    const now = must(cells[1]);
    expect(was.textContent).toBe("Install");
    expect(was.getAttribute("aria-hidden")).toBe("true");
    expect(was.style.visibility).toBe("hidden");
    expect(now.textContent).toBe("Installing…");
    expect(now.hasAttribute("aria-hidden")).toBe(false);
    expect(now.style.visibility).toBe("");
    expect(was.style.gridArea).toBe(now.style.gridArea);
    expect(spinners().length).toBe(1);
  });

  it("at 3 s without busyLabel keeps the label and the spinner", () => {
    show(true);
    wait(3000);
    expect(button().textContent).toBe("Install");
    expect(button().querySelector("span[style*='inline-grid']")).toBeNull();
    expect(spinners().length).toBe(1);
  });

  it("goes back to the plain button when the work ends", () => {
    show(true, { busyLabel: "Installing…", icon: "plus" });
    wait(4000);
    show(false, { busyLabel: "Installing…", icon: "plus" });
    expect(button().hasAttribute("aria-busy")).toBe(false);
    expect(button().disabled).toBe(false);
    expect(button().textContent).toBe("Install");
    expect(spinners().length).toBe(0);
    expect(button().querySelectorAll("svg").length).toBe(1);
  });

  it("keeps the caller's disabled at every stage, busy or not", () => {
    show(false, { disabled: true });
    expect(button().disabled).toBe(true);
    show(true, { disabled: true });
    expect(button().disabled).toBe(true);
    for (const ms of [100, 900, 2000]) {
      wait(ms);
      expect(button().disabled).toBe(true);
    }
    show(false, { disabled: true });
    expect(button().disabled).toBe(true);
  });
});

describe("Button busy", () => {
  it("renders aria-busy only when busy", () => {
    act(() => { render(<Button busy>Save</Button>, root); });
    expect(button().getAttribute("aria-busy")).toBe("true");
    expect(button().disabled).toBe(false);
    act(() => { render(<Button busy={false}>Save</Button>, root); });
    expect(button().hasAttribute("aria-busy")).toBe(false);
    act(() => { render(<Button>Save</Button>, root); });
    expect(button().hasAttribute("aria-busy")).toBe(false);
  });
});
