// @vitest-environment happy-dom
// A badge pops when its count changes, and only then (bump.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { BUMP_SCALE, applyMotion, useBump } from "./index";

let played: { frames: Keyframe[]; opts: KeyframeAnimationOptions }[] = [];
let root: HTMLElement;
const proto = HTMLElement.prototype as unknown as { animate?: unknown };

function Badge({ n }: { n: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useBump(ref, n);
  return <span ref={ref} class="badge">{n}</span>;
}
const show = (n: number) => act(() => { render(<Badge n={n} />, root); });

beforeEach(() => {
  played = [];
  proto.animate = function (frames: Keyframe[], opts: KeyframeAnimationOptions) { played.push({ frames, opts }); return {}; };
  root = document.createElement("div");
  document.body.appendChild(root);
  applyMotion("full");
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); delete proto.animate; applyMotion("system"); });

describe("useBump", () => {
  it("does not move a badge that is simply there", () => {
    show(3);
    show(3);
    expect(played.length).toBe(0);
  });
  it("pops once per change, back to rest, leaving nothing behind", () => {
    show(3);
    show(4);
    expect(played.length).toBe(1);
    const a = played[0]!;
    expect(String(a.frames[0]!.transform)).toContain(`scale(${BUMP_SCALE})`);
    expect(a.frames[1]!.transform).toBe("none");
    expect(a.opts.fill).toBeUndefined();
    show(5);
    expect(played.length).toBe(2);
  });
  it("reduced motion dips the opacity and scales nothing", () => {
    applyMotion("reduced");
    show(1);
    show(2);
    expect(played.length).toBe(1);
    expect(played[0]!.frames[0]!.transform).toBeUndefined();
    expect(played[0]!.frames[1]!.opacity).toBe(1);
  });
  it("motion off plays nothing", () => {
    applyMotion("off");
    show(1);
    show(2);
    expect(played.length).toBe(0);
  });
  it("plays nothing in a hidden window", () => {
    const vis = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    try { show(1); show(2); expect(played.length).toBe(0); } finally { vis.mockRestore(); }
  });
});
