// @vitest-environment happy-dom
// A surface settles into place when what it shows is replaced, and only then (settle.ts).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { SETTLE_SCALE, SETTLE_SM, applyMotion, settle, useSettle } from "./index";

/** Narrows a lookup the test has already established; throws rather than letting `null` flow on. */
const present = <T,>(value: T): NonNullable<T> => {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value as NonNullable<T>;
};

let played: { frames: Keyframe[]; opts: KeyframeAnimationOptions }[] = [];
let root: HTMLElement;
const proto = HTMLElement.prototype as unknown as { animate?: unknown };

function Panel({ page }: { page: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useSettle(ref, page);
  return <div ref={ref} class="panel">{page}</div>;
}
const show = (page: string) => act(() => { render(<Panel page={page} />, root); });

beforeEach(() => {
  played = [];
  proto.animate = (frames: Keyframe[], opts: KeyframeAnimationOptions) => { played.push({ frames, opts }); return {}; };
  root = document.createElement("div");
  document.body.appendChild(root);
  applyMotion("full");
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); delete proto.animate; applyMotion("system"); });

describe("useSettle", () => {
  it("does not move a surface that is simply there", () => {
    show("a");
    show("a");
    expect(played.length).toBe(0);
  });
  it("grows from just under full size around the centre, to rest, leaving nothing behind", () => {
    show("a");
    show("b");
    expect(played.length).toBe(1);
    const a = present(played[0]);
    expect(present(a.frames[0]).transform).toBe(`scale(${SETTLE_SCALE})`);
    expect(present(a.frames[0]).opacity).toBe(0);
    expect(present(a.frames[1]).transform).toBe("none");
    expect(present(a.frames[1]).opacity).toBe(1);
    expect(a.opts.fill).toBeUndefined();
    expect(a.opts.duration).toBe(320);
  });
  it("reduced motion fades and scales nothing", () => {
    applyMotion("reduced");
    show("a");
    show("b");
    expect(played.length).toBe(1);
    expect(present(present(played[0]).frames[0]).transform).toBeUndefined();
    expect(present(present(played[0]).frames[1]).opacity).toBe(1);
  });
  it("motion off plays nothing", () => {
    applyMotion("off");
    show("a");
    show("b");
    expect(played.length).toBe(0);
  });
});

describe("settle", () => {
  it("takes its scale and starting opacity from the caller", () => {
    const el = document.createElement("div");
    root.appendChild(el);
    settle(el, { scale: 0.985, opacity: 0.5 });
    expect(present(present(played[0]).frames[0]).transform).toBe("scale(0.985)");
    expect(present(present(played[0]).frames[0]).opacity).toBe(0.5);
  });
  it("waits a beat, still unseen, when something leaves its place for it first", () => {
    const el = document.body.appendChild(document.createElement("div"));
    settle(el, { ...SETTLE_SM, after: true });
    expect(played[0]?.opts).toMatchObject({ delay: 70, fill: "backwards" });
    el.remove();
  });

  it("takes the smaller step for content inside a surface", () => {
    const el = document.createElement("div");
    root.appendChild(el);
    settle(el, SETTLE_SM);
    expect(present(present(played[0]).frames[0]).transform).toBe("scale(0.985)");
  });
  it("settles a surface taller than the window around the middle of the part that shows", () => {
    const el = document.createElement("div");
    root.appendChild(el);
    const vh = window.innerHeight;
    el.getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: vh * 3, width: 400, height: vh * 3, x: 0, y: 0, toJSON: () => ({}) });
    settle(el);
    const dy = Math.round(vh / 2 - (vh * 3) / 2);
    expect(present(present(played[0]).frames[0]).transform).toBe(`translate(0px, ${dy}px) scale(${SETTLE_SCALE}) translate(0px, ${-dy}px)`);
    expect(present(present(played[0]).frames[1]).transform).toBe("none");
  });
  it("plays nothing on an element that is not in the document", () => {
    expect(settle(document.createElement("div"))).toBeNull();
    expect(played.length).toBe(0);
  });
});
