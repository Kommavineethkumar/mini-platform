// Press and hold on the docked pill (the shell's lab "One island as a controller"): timed by the shell's own rule, told to the
// shell as a gesture only, and a short press is still a click.
import { describe, expect, it } from "vitest";
import { ISLAND_HOLD } from "@mini/sdk/island";
import { PillHold, pillPress, type HoldTimers } from "../src/model/hold";

function fakeTimers() {
  let now = 0;
  const due: { at: number; fn: () => void; id: number }[] = [];
  let seq = 0;
  const timers: HoldTimers = {
    set: (fn, ms) => { const id = ++seq; due.push({ at: now + ms, fn, id }); return id; },
    clear: (id) => { const i = due.findIndex((d) => d.id === id); if (i >= 0) due.splice(i, 1); },
  };
  const advance = (ms: number) => {
    now += ms;
    for (const d of due.filter((x) => x.at <= now)) { due.splice(due.indexOf(d), 1); d.fn(); }
  };
  return { timers, advance, pending: () => due.length };
}

const make = () => {
  const sent: string[] = [];
  const t = fakeTimers();
  return { hold: new PillHold((p) => sent.push(p), t.timers), sent, ...t };
};

describe("press and hold on the pill", () => {
  it("a short press is a click: start, then end, and no hold", () => {
    const { hold, sent, advance } = make();
    hold.down({ x: 10, y: 10 });
    advance(ISLAND_HOLD.ms - 1);
    expect(hold.up()).toBe("click");
    advance(1000);
    expect(sent).toEqual(["start", "end"]);
  });

  it("held for the shell's time it says held once, and the release ends it", () => {
    const { hold, sent, advance } = make();
    hold.down({ x: 10, y: 10 });
    hold.move({ x: 10 + ISLAND_HOLD.slop, y: 10 }); // within the slop
    advance(ISLAND_HOLD.ms);
    expect(hold.state).toBe("held");
    expect(hold.up()).toBe("held");
    expect(sent).toEqual(["start", "held", "end"]);
  });

  it("moving past the slop is neither a hold nor a click, and says end at once", () => {
    const { hold, sent, advance, pending } = make();
    hold.down({ x: 10, y: 10 });
    hold.move({ x: 10, y: 10 + ISLAND_HOLD.slop + 1 });
    expect(pending()).toBe(0);
    advance(ISLAND_HOLD.ms);
    expect(hold.up()).toBe("moved");
    expect(sent).toEqual(["start", "end"]);
  });

  it("Enter has no point: held Enter is a hold, a quick Enter a click", () => {
    const { hold, sent, advance } = make();
    hold.down();
    hold.move({ x: 500, y: 500 }); // no point to measure from: ignored
    advance(ISLAND_HOLD.ms);
    expect(hold.up()).toBe("held");
    hold.down();
    expect(hold.up()).toBe("click");
    expect(sent).toEqual(["start", "held", "end", "start", "end"]);
  });

  it("losing the press says end, reports what it had become, and a stale press is let go by the next one", () => {
    const { hold, sent, advance } = make();
    hold.down({ x: 0, y: 0 });
    advance(ISLAND_HOLD.ms);
    expect(hold.cancel()).toBe("held");
    expect(hold.up()).toBe("none");
    expect(hold.cancel()).toBe("idle");
    hold.down({ x: 0, y: 0 });
    hold.down({ x: 0, y: 0 }); // the first one never ended
    expect(sent).toEqual(["start", "held", "end", "start", "end", "start"]);
  });

  it("sends only phases: no position, key or entry", () => {
    const seen: unknown[] = [];
    const t = fakeTimers();
    const hold = new PillHold((p) => seen.push(p), t.timers);
    hold.down({ x: 123, y: 456 });
    t.advance(ISLAND_HOLD.ms);
    hold.up();
    expect(seen.every((p) => p === "start" || p === "held" || p === "end")).toBe(true);
  });
});

describe("the pill's handlers", () => {
  const ptr = (x = 10, y = 10) => ({ button: 0, clientX: x, clientY: y });
  const key = (k: string, o: Partial<{ repeat: boolean; shiftKey: boolean }> = {}) => {
    let prevented = false;
    return { ev: { key: k, altKey: false, metaKey: false, ctrlKey: false, shiftKey: !!o.shiftKey, repeat: !!o.repeat, preventDefault: () => { prevented = true; } }, prevented: () => prevented };
  };
  const setup = () => {
    const sent: string[] = [];
    const t = fakeTimers();
    let toggles = 0;
    const h = pillPress(new PillHold((p) => sent.push(p), t.timers), () => { toggles++; });
    return { h, sent, t, toggles: () => toggles };
  };

  it("a short press toggles the card; a held one opens the controls and its click does not also open the card", () => {
    const { h, sent, t, toggles } = setup();
    h.onPointerDown(ptr()); h.onPointerUp(); h.onClick();
    expect(toggles()).toBe(1);
    h.onPointerDown(ptr()); t.advance(ISLAND_HOLD.ms); h.onPointerUp(); h.onClick();
    expect(toggles()).toBe(1);
    expect(sent).toEqual(["start", "end", "start", "held", "end"]);
    // The next short press is a click again.
    h.onPointerDown(ptr()); h.onPointerUp(); h.onClick();
    expect(toggles()).toBe(2);
  });

  it("a dragged press is not a click; a right button press is left alone", () => {
    const { h, sent, toggles } = setup();
    h.onPointerDown(ptr()); h.onPointerMove(ptr(40, 10)); h.onPointerUp(); h.onClick();
    expect(toggles()).toBe(0);
    h.onPointerDown({ ...ptr(), button: 2 });
    expect(sent).toEqual(["start", "end"]);
  });

  it("when the controls take focus mid-hold (the frame loses it), the click that still follows is swallowed", () => {
    const { h, sent, t, toggles } = setup();
    h.onPointerDown(ptr()); t.advance(ISLAND_HOLD.ms);
    h.lost();
    h.onPointerUp(); h.onClick();
    expect(toggles()).toBe(0);
    expect(sent).toEqual(["start", "held", "end"]);
  });

  it("Enter: held is a hold, a short one toggles on its release, never on the way down; other keys are the button's", () => {
    const { h, sent, t, toggles } = setup();
    const d1 = key("Enter");
    h.onKeyDown(d1.ev);
    expect(d1.prevented()).toBe(true);
    expect(toggles()).toBe(0);
    h.onKeyDown(key("Enter", { repeat: true }).ev);
    t.advance(ISLAND_HOLD.ms);
    h.onKeyUp(key("Enter").ev);
    expect(toggles()).toBe(0);
    h.onKeyDown(key("Enter").ev); h.onKeyUp(key("Enter").ev);
    expect(toggles()).toBe(1);
    const other = key("Enter", { shiftKey: true });
    h.onKeyDown(other.ev);
    expect(other.prevented()).toBe(false);
    expect(sent).toEqual(["start", "held", "end", "start", "end"]);
  });

  it("keeps the system menu away during a long press", () => {
    const { h, t } = setup();
    let prevented = 0;
    const menu = { preventDefault: () => { prevented++; } };
    h.onContextMenu(menu);
    expect(prevented).toBe(0);
    h.onPointerDown(ptr()); t.advance(ISLAND_HOLD.ms);
    h.onContextMenu(menu);
    expect(prevented).toBe(1);
  });
});
