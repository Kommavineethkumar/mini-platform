// @vitest-environment happy-dom
// When a panel's content, or the board itself, settles: only as the answer to a press, never the first time it is there.
import { render } from "preact";
import { act } from "preact/test-utils";
import { useRef } from "preact/hooks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const kit = vi.hoisted(() => ({ pressed: true, settle: vi.fn() }));
vi.mock("@mini/kit", () => ({ personActed: () => kit.pressed, settle: kit.settle, SETTLE_SM: { size: "sm" } }));
import { useSettleBoard, useSettlePicked } from "../src/settlePicked";

let el: HTMLElement;
beforeEach(() => { el = document.createElement("div"); document.body.append(el); kit.pressed = true; kit.settle.mockClear(); });
afterEach(() => { act(() => render(null, el)); el.remove(); });

describe("useSettlePicked", () => {
  function Panel({ k }: { k: string | null }) { const ref = useRef<HTMLDivElement>(null); useSettlePicked(ref, k); return <div ref={ref} />; }
  const show = (k: string | null) => act(() => render(<Panel k={k} />, el));
  it("settles for another key after a press, and not when a panel opens", () => {
    show(null); show("a");
    expect(kit.settle).not.toHaveBeenCalled();
    show("b"); show("b");
    expect(kit.settle).toHaveBeenCalledTimes(1);
  });
  it("does not start again while it is still settling", () => {
    const run = { playState: "running" };
    kit.settle.mockReturnValueOnce(run);
    show("a"); show("b"); show("c");
    expect(kit.settle).toHaveBeenCalledTimes(1);
    run.playState = "finished";
    show("d");
    expect(kit.settle).toHaveBeenCalledTimes(2);
  });
  it("stands still when nobody pressed anything", () => {
    show("a"); kit.pressed = false; show("b");
    expect(kit.settle).not.toHaveBeenCalled();
  });
});

describe("useSettleBoard", () => {
  function Board({ b, ready }: { b: string; ready: boolean }) { const ref = useRef<HTMLCanvasElement>(null); useSettleBoard(ref, b, ready); return <canvas ref={ref} />; }
  const show = (b: string, ready = true) => act(() => render(<Board b={b} ready={ready} />, el));
  it("settles once another board has loaded, not for the first one or one that reads again", () => {
    show("", false); show("one", false); show("one"); show("one", false); show("one");
    expect(kit.settle).not.toHaveBeenCalled();
    show("two", false);
    expect(kit.settle).not.toHaveBeenCalled();
    show("two");
    expect(kit.settle).toHaveBeenCalledTimes(1);
  });
});
