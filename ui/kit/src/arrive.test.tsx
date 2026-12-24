// @vitest-environment happy-dom
// Loading to loaded (arrive.ts): the content fades in where the skeleton was, only after a wait that could be seen.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { applyMotion, Waiting } from "./index";

let played: { el: HTMLElement; frames: Keyframe[] }[] = [];
let root: HTMLElement;
let clock = 0;
const proto = HTMLElement.prototype as unknown as { animate?: unknown };

beforeEach(() => {
  played = [];
  clock = 0;
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  proto.animate = function (this: HTMLElement, frames: Keyframe[]) { played.push({ el: this, frames }); return {}; };
  root = document.createElement("div");
  document.body.appendChild(root);
  applyMotion("full");
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); delete proto.animate; applyMotion("system"); vi.restoreAllMocks(); });

const Page = ({ rows }: { rows: string[] | null }) => <main><h1>Title</h1>{rows === null ? <Waiting role="status">wait</Waiting> : <div class="rows">{rows.map((r) => <p key={r}>{r}</p>)}</div>}</main>;
const show = async (node: preact.ComponentChild) => { await act(async () => { render(node, root); await Promise.resolve(); }); };

describe("Waiting", () => {
  it("fades the content in, with no travel, after a skeleton that was seen", async () => {
    await show(<Page rows={null} />);
    clock = 400;
    await show(<Page rows={["a"]} />);
    expect(played.map((p) => p.el.tagName)).toEqual(["DIV"]);
    expect(played[0]?.frames[0]).toEqual({ opacity: 0 });
    expect(played[0]?.frames.some((f) => "transform" in f)).toBe(false);
  });
  it("adds nothing to a short wait, to content that was there from the start, or to a refresh", async () => {
    await show(<Page rows={null} />);
    clock = 120;
    await show(<Page rows={["a"]} />);
    clock = 900;
    await show(<Page rows={["a", "b"]} />);
    expect(played.length).toBe(0);
  });
  it("keeps the fade under reduced motion and does nothing when motion is off", async () => {
    applyMotion("reduced");
    await show(<Page rows={null} />);
    clock = 400;
    await show(<Page rows={["a"]} />);
    expect(played.length).toBe(1);
    applyMotion("off");
    await show(<Page rows={null} />);
    clock = 900;
    await show(<Page rows={["a"]} />);
    expect(played.length).toBe(1);
  });
});

describe("Waiting, elsewhere", () => {
  it("does nothing when the whole page went away with the skeleton", async () => {
    await show(<Page rows={null} />);
    clock = 400;
    await show(<section>Another page</section>);
    expect(played.length).toBe(0);
  });
});
