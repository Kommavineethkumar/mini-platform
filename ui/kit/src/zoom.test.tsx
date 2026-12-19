// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { useState } from "preact/hooks";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CondenseRequest, CondenseResult, ZoomLevel } from "@mini/types";
import { Condensed, PINCH_IDLE_MS, ZoomControl, ZoomRegion, listenForPinch, type Condenser } from "./index";

const root = document.createElement("div");
document.body.appendChild(root);
afterEach(() => { render(null, root); vi.useRealTimers(); });
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

const LONG = "Sales had a strong week: revenue is up 12% on last week. Support was quiet, nine tickets, all answered in under ten minutes. "
  + "Marketing shipped the launch post and it brought in 140 signups. Hiring: the designer accepted the offer. Cash: 19 months of runway.";

function fakeCondenser(answer: (r: CondenseRequest) => string = (r) => (r.level === "line" ? "Revenue is up 12%." : "Revenue is up 12%. 140 signups. 19 months of runway.")) {
  const calls: CondenseRequest[] = [];
  const c: Condenser = {
    async text(req) { calls.push(req); return { text: answer(req), level: req.level, words: 4, sourceWords: 44, unchanged: false } satisfies CondenseResult; },
  };
  return { c, calls };
}

function Thread({ condenser, start = "full", locked }: { condenser: Condenser | null; start?: ZoomLevel; locked?: boolean }) {
  const [level, setLevel] = useState<ZoomLevel>(start);
  return (
    <ZoomRegion level={level} onLevel={setLevel} condenser={condenser} label="Answers" tabIndex={0}>
      <ZoomControl level={level} onLevel={setLevel} />
      <Condensed text={LONG} kind="reply" locked={locked}><p class="full">{LONG}</p></Condensed>
      <Condensed text="Done." kind="reply"><p class="tiny">Done.</p></Condensed>
    </ZoomRegion>
  );
}

const region = () => root.querySelector(".zoom-region") as HTMLElement;
// happy-dom drops ctrlKey from WheelEvent's init, so it is set on the event itself (a trackpad pinch arrives with it set).
const wheel = (deltaY: number, ctrlKey: boolean) => { const e = new WheelEvent("wheel", { deltaY, bubbles: true, cancelable: true }); Object.defineProperty(e, "ctrlKey", { value: ctrlKey }); return e; };
const pinch = (deltaY: number) => region().dispatchEvent(wheel(deltaY, true));

describe("semantic zoom", () => {
  it("draws items as they are at full and with no condenser", async () => {
    const { c, calls } = fakeCondenser();
    act(() => { render(<Thread condenser={c} />, root); });
    expect(root.querySelector(".full")).toBeTruthy();
    act(() => { render(<Thread condenser={null} start="short" />, root); });
    await flush();
    expect(root.querySelector(".full")).toBeTruthy();
    expect(region().dataset.zoom).toBe("full");
    expect(calls).toEqual([]);
  });

  it("a pinch shortens the long item, keeps the short one and shows the way back", async () => {
    const { c, calls } = fakeCondenser();
    act(() => { render(<Thread condenser={c} />, root); });
    act(() => { pinch(30); pinch(40); });
    expect(region().dataset.zoom).toBe("short");
    expect(root.querySelector(".zoom-pending")).toBeTruthy();
    await flush();
    expect(calls).toEqual([{ text: LONG, level: "short", kind: "reply" }]);
    const shrunk = root.querySelector(".zoom-shrunk")!;
    expect(shrunk.querySelector(".zoom-sr")!.textContent).toBe("Revenue is up 12%. 140 signups. 19 months of runway.");
    // "signups." is in the source; "140 signups." lines up, so nothing is new here but the spacing is the model's own.
    expect(shrunk.querySelectorAll(".zoom-new").length).toBe(0);
    expect(shrunk.querySelector(".zoom-meta")!.textContent).toContain("Pinch again for one line");
    expect(root.querySelector(".tiny")).toBeTruthy();
    expect(root.querySelector(".zoom-sr[role=status]")!.textContent).toBe("Answers: shortened");

    // Show all on this item, then the region's next step applies again.
    act(() => (shrunk.querySelector(".zoom-link") as HTMLButtonElement).click());
    expect(root.querySelector(".full")).toBeTruthy();
    expect(root.querySelector(".zoom-link")!.textContent).toBe("Shorten again");
  });

  it("keeps Show all for one region-level visit, not a return to the same level", async () => {
    const { c, calls } = fakeCondenser(r => r.level === "line" ? "Fixture one line." : "Fixture shortened reply.");
    const control = async (selector: string, label: string) => {
      const target = [...root.querySelectorAll<HTMLButtonElement>(selector)].find(button => button.textContent === label);
      if (!target) throw new Error(`missing button: ${label}`);
      await act(async () => { target.click(); });
      await flush();
    };
    const shown = () => root.querySelector(".zoom-shrunk .zoom-sr")?.textContent;
    const display = () => { act(() => { render(<Thread condenser={c} start="short" />, root); }); };
    display();
    await flush();
    expect(shown()).toBe("Fixture shortened reply.");

    await control(".zoom-link", "Show all");
    expect(root.querySelector(".full")?.textContent).toBe(LONG);
    display(); // A same-level rerender is still the visit where Show all was chosen.
    await flush();
    expect(root.querySelector(".full")?.textContent).toBe(LONG);
    expect(root.querySelector(".zoom-link")?.textContent).toBe("Shorten again");
    expect(calls.map(call => call.level)).toEqual(["short"]);

    await control('.zoom-control button[role="tab"]', "One line");
    expect(region().dataset.zoom).toBe("line");
    expect(shown()).toBe("Fixture one line.");
    await control('.zoom-control button[role="tab"]', "Short");
    expect(region().dataset.zoom).toBe("short");
    expect(root.querySelector(".tiny")?.textContent).toBe("Done.");
    expect(shown()).toBe("Fixture shortened reply.");
    expect(root.querySelector(".full")).toBeNull();
    expect(calls.map(call => call.level)).toEqual(["short", "line", "short"]);
  });

  it("steps once per pinch, both ways, and from the keyboard", async () => {
    vi.useFakeTimers();
    const { c } = fakeCondenser();
    act(() => { render(<Thread condenser={c} />, root); });
    act(() => { pinch(200); pinch(200); });
    expect(region().dataset.zoom).toBe("short");
    act(() => { vi.advanceTimersByTime(PINCH_IDLE_MS + 10); pinch(80); });
    expect(region().dataset.zoom).toBe("line");
    act(() => { vi.advanceTimersByTime(PINCH_IDLE_MS + 10); pinch(-80); });
    expect(region().dataset.zoom).toBe("short");
    act(() => { region().dispatchEvent(new KeyboardEvent("keydown", { key: "=", code: "Equal", altKey: true, bubbles: true })); });
    expect(region().dataset.zoom).toBe("full");
    // Wheel without Ctrl is a scroll, not a pinch.
    act(() => { vi.advanceTimersByTime(PINCH_IDLE_MS + 10); region().dispatchEvent(wheel(500, false)); });
    expect(region().dataset.zoom).toBe("full");
  });

  it("a locked item asks first, and a failure offers to try again", async () => {
    let fail = true;
    const { c, calls } = fakeCondenser();
    const flaky: Condenser = { text: (r) => (fail ? Promise.reject(new Error("No model is set up.")) : c.text(r)) };
    act(() => { render(<Thread condenser={flaky} start="line" locked />, root); });
    await flush();
    expect(root.querySelector(".zoom-meta")!.textContent).toContain("Shorten it with your model anyway?");
    act(() => (root.querySelector(".zoom-link") as HTMLButtonElement).click());
    await flush();
    expect(root.querySelector(".zoom-meta")!.textContent).toContain("Couldn't shorten this: No model is set up.");
    fail = false;
    act(() => (root.querySelector(".zoom-link") as HTMLButtonElement).click());
    await flush();
    expect(calls.at(-1)?.level).toBe("line");
    expect(root.querySelector(".zoom-shrunk .zoom-sr")!.textContent).toBe("Revenue is up 12%.");
  });

  it("listenForPinch reads WebKit gesture events and lets go", () => {
    const el = document.createElement("div");
    const steps: string[] = [];
    const stop = listenForPinch(el, (d) => steps.push(d));
    const g = (type: string, scale: number) => { const e = new Event(type, { cancelable: true }); Object.assign(e, { scale }); el.dispatchEvent(e); };
    g("gesturestart", 1); g("gesturechange", 0.9); g("gesturechange", 0.7); g("gesturechange", 0.5); g("gestureend", 0.5);
    g("gesturestart", 1); g("gesturechange", 1.4); g("gestureend", 1.4);
    expect(steps).toEqual(["out", "in"]);
    stop();
    g("gesturestart", 1); g("gesturechange", 0.5);
    expect(steps.length).toBe(2);
  });
});

describe("kept passages", () => {
  it("are sent at the short level and marked in the shortened text", async () => {
    const { c, calls } = fakeCondenser(() => "Revenue is up 12% on last week. 140 signups.");
    function One() {
      const [level, setLevel] = useState<ZoomLevel>("short");
      return <ZoomRegion level={level} onLevel={setLevel} condenser={c}><Condensed text={LONG} keep={["revenue is up 12% on last week", "up 12% on last week.", "not there"]}><p>{LONG}</p></Condensed></ZoomRegion>;
    }
    act(() => { render(<One />, root); });
    await flush();
    expect(calls[0]!.keep).toEqual(["revenue is up 12% on last week", "up 12% on last week."]);
    const keepers = [...root.querySelectorAll(".zoom-keep")].map((e) => e.textContent).join("");
    expect(keepers).toBe("up 12% on last week.");
  });
});
