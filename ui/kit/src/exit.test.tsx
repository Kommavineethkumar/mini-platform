// @vitest-environment happy-dom
// Exits (exit.ts): a surface that opted in leaves an inert, fading copy behind when it unmounts; the copy always goes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { applyMotion, clearGhosts, ghostCount, leaveGhost, useExit, useLeaving } from "./index";

/** Narrows a lookup the test has already established; throws rather than letting `null` flow on. */
const present = <T,>(value: T): NonNullable<T> => {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value as NonNullable<T>;
};

interface FakeAnim { frames: Keyframe[]; opts: KeyframeAnimationOptions; onfinish: (() => void) | null; oncancel: (() => void) | null }
let anims: FakeAnim[] = [];
let root: HTMLElement;
const proto = HTMLElement.prototype as unknown as { animate?: unknown };

beforeEach(() => {
  anims = [];
  vi.useFakeTimers();
  proto.animate = (frames: Keyframe[], opts: KeyframeAnimationOptions) => { const a: FakeAnim = { frames, opts, onfinish: null, oncancel: null }; anims.push(a); return a; };
  root = document.createElement("div");
  document.body.appendChild(root);
  applyMotion("full");
});
afterEach(() => { clearGhosts(); act(() => { render(null, root); }); root.remove(); delete proto.animate; applyMotion("system"); vi.useRealTimers(); });

/** An overlay as motion.css marks one: out of flow, opted in. */
function overlay(extra: Record<string, string> = {}): HTMLElement {
  const el = document.createElement("div");
  el.className = "mini-dialog";
  el.id = "dlg";
  el.style.position = "fixed";
  el.style.setProperty("--exit", "on");
  for (const [k, v] of Object.entries(extra)) el.style.setProperty(k, v);
  el.innerHTML = '<input id="f" name="choice" type="radio" autofocus><iframe src="https://example.test/"></iframe><button data-testid="ok">OK</button>';
  root.appendChild(el);
  return el;
}

describe("leaveGhost", () => {
  it("leaves a copy that cannot be pressed, focused, read aloud or found by id", () => {
    const el = overlay();
    const ghost = present(leaveGhost(el));
    expect(ghost).not.toBeNull();
    expect(ghost.previousSibling).toBe(el);
    expect(ghost.hasAttribute("data-exit")).toBe(true);
    expect(ghost.getAttribute("aria-hidden")).toBe("true");
    expect(ghost.hasAttribute("inert")).toBe(true);
    expect(ghost.style.getPropertyValue("pointer-events")).toBe("none");
    expect(ghost.style.getPropertyPriority("pointer-events")).toBe("important");
    expect(ghost.id).toBe("");
    expect(ghost.querySelector("[id], [name], [autofocus], [data-testid]")).toBeNull();
    expect(present(ghost.querySelector("iframe")).hasAttribute("src")).toBe(false);
    expect(document.querySelectorAll("#dlg").length).toBe(1);
  });

  it("fades to nothing with the surface's own distance and scale, and its entrance does not start again", () => {
    const el = overlay({ "--exit-y": "-4px", "--exit-scale": ".98", "--exit-dur": "80ms", "--exit-ease": "linear" });
    const ghost = present(leaveGhost(el));
    expect(ghost.style.getPropertyValue("animation")).toContain("none");
    const a = present(anims[0]);
    expect(a.opts).toMatchObject({ duration: 80, easing: "linear", fill: "forwards" });
    expect(present(a.frames[1]).opacity).toBe("0");
    expect(String(present(a.frames[1]).transform)).toContain("translate(0px, -4px) scale(.98)");
  });

  it("removes the copy when the animation ends", () => {
    const ghost = present(leaveGhost(overlay()));
    expect(ghostCount()).toBe(1);
    present(present(anims[0]).onfinish)();
    expect(ghost.isConnected).toBe(false);
    expect(ghostCount()).toBe(0);
  });

  it("removes the copy by timer when the animation never reports back (a hidden window)", () => {
    const ghost = present(leaveGhost(overlay({ "--exit-dur": "100ms" })));
    vi.advanceTimersByTime(99);
    expect(ghost.isConnected).toBe(true);
    vi.advanceTimersByTime(200);
    expect(ghost.isConnected).toBe(false);
    expect(ghostCount()).toBe(0);
  });

  it("removes every copy when the window is hidden", () => {
    const ghost = present(leaveGhost(overlay()));
    const vis = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    try {
      document.dispatchEvent(new Event("visibilitychange"));
      expect(ghost.isConnected).toBe(false);
      expect(leaveGhost(overlay())).toBeNull();
    } finally { vis.mockRestore(); }
  });

  it("reduced motion keeps the fade and drops the movement", () => {
    applyMotion("reduced");
    leaveGhost(overlay({ "--exit-y": "-4px", "--exit-scale": ".98" }));
    const a = present(anims[0]);
    expect(present(a.frames[1]).opacity).toBe("0");
    expect(String(present(a.frames[1]).transform)).not.toContain("scale");
    expect(String(present(a.frames[1]).transform)).not.toContain("translate");
  });

  it("motion off leaves nothing behind", () => {
    applyMotion("off");
    expect(leaveGhost(overlay())).toBeNull();
    expect(anims.length).toBe(0);
    expect(root.querySelectorAll("[data-exit]").length).toBe(0);
  });

  it("leaves nothing for a surface that did not opt in, or that is in the flow of the page", () => {
    const plain = overlay();
    plain.style.removeProperty("--exit");
    expect(leaveGhost(plain)).toBeNull();
    const inFlow = overlay();
    inFlow.style.position = "static";
    expect(leaveGhost(inFlow)).toBeNull();
    expect(root.querySelectorAll("[data-exit]").length).toBe(0);
  });

  it("leaves nothing where elements cannot animate", () => {
    proto.animate = undefined;
    expect(leaveGhost(overlay())).toBeNull();
    expect(root.querySelectorAll("[data-exit]").length).toBe(0);
  });

  it("a copy that cannot be animated is removed at once", () => {
    proto.animate = () => { throw new TypeError("bad easing"); };
    expect(leaveGhost(overlay())).toBeNull();
    expect(root.querySelectorAll("[data-exit]").length).toBe(0);
    expect(ghostCount()).toBe(0);
  });
});

describe("useExit", () => {
  function Box() {
    const ref = useRef<HTMLDivElement>(null);
    useExit(ref);
    return <div ref={ref} class="box" style={{ position: "fixed", "--exit": "on" } as never}>hello</div>;
  }
  it("the component is gone at once and its copy follows", () => {
    act(() => { render(<Box />, root); });
    expect(root.querySelectorAll(".box").length).toBe(1);
    act(() => { render(null, root); });
    const left = root.querySelectorAll<HTMLElement>(".box");
    expect(left.length).toBe(1);
    expect(present(left[0]).hasAttribute("data-exit")).toBe(true);
    present(present(anims[0]).onfinish)();
    expect(root.querySelectorAll(".box").length).toBe(0);
  });
  it("with motion off the component simply goes", () => {
    applyMotion("off");
    act(() => { render(<Box />, root); });
    act(() => { render(null, root); });
    expect(root.querySelectorAll(".box").length).toBe(0);
  });
});

describe("useLeaving", () => {
  const style = "position: fixed; --exit: on";
  const kept: { current: HTMLDivElement | null } = { current: null };
  function Host({ open, n = 0 }: { open: boolean; n?: number }) {
    const leaving = useLeaving(kept);
    return <section>{open && <div ref={leaving} class="card" role="dialog" aria-modal="true" style={style}>{n}</div>}</section>;
  }
  const copies = () => [...root.querySelectorAll<HTMLElement>("[data-exit]")];

  it("leaves a copy when its component stops drawing it, and none while it only changes", () => {
    act(() => { render(<Host open />, root); });
    const el = present(kept.current);
    act(() => { render(<Host open n={1} />, root); });
    expect(kept.current).toBe(el);
    expect(copies()).toHaveLength(0);
    act(() => { render(<Host open={false} />, root); });
    expect(kept.current).toBeNull();
    expect(copies()).toHaveLength(1);
    // Nothing that asks whether a dialog is up takes the copy for one.
    expect(root.querySelector('[aria-modal="true"]')).toBeNull();
    expect(present(copies()[0]).style.pointerEvents).toBe("none");
    act(() => { vi.runAllTimers(); });
    expect(copies()).toHaveLength(0);
  });

  it("opening again starts afresh beside a copy still leaving, and motion off leaves none", () => {
    act(() => { render(<Host open />, root); });
    act(() => { render(<Host open={false} />, root); });
    act(() => { render(<Host open />, root); });
    expect(copies()).toHaveLength(1);
    expect(present(kept.current).hasAttribute("data-exit")).toBe(false);
    act(() => { vi.runAllTimers(); });
    expect(root.querySelectorAll(".card")).toHaveLength(1);
    applyMotion("off");
    act(() => { render(<Host open={false} />, root); });
    expect(root.querySelectorAll(".card")).toHaveLength(0);
  });

  it("stands beside a box that goes with it, when the box says so", () => {
    const One = () => <div class="host" data-exit-host=""><i ref={useLeaving<HTMLElement>()} style={style} /></div>;
    act(() => { render(<section>{<One />}</section>, root); });
    act(() => { render(<section />, root); });
    expect(root.querySelector(".host")).toBeNull();
    expect(copies()).toHaveLength(1);
  });
});
