// @vitest-environment happy-dom
// A comment that names this person was in sight in the opened task: their inbox is told, up to that one, once, and only then.
import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Comment } from "../src/core";

const h = vi.hoisted(() => ({ visible: true }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: { get visible() { return h.visible; } } }));
import { namesMe, useInboxSeen } from "../src/inboxSeen";

type Saw = { target: Element; isIntersecting: boolean; intersectionRatio: number; intersectionRect: { height: number } };
let watching: Map<Element, (e: Saw[]) => void>;
const read = vi.fn((_id: string, _upTo: string): Promise<unknown> => Promise.resolve({}));
const say = (n: number, by: string, body: string, o: Partial<Comment> = {}): Comment => ({ id: `c${n}`, taskId: "t", author: { id: `u-${by}`, name: by }, via: null, body, createdAt: n, ...o });
const api = { readComments: read };
function Sheet({ comments, on = true, task = "t" }: { comments: Comment[] | null; on?: boolean; task?: string }) {
  const end = useRef<HTMLDivElement>(null);
  useInboxSeen({ on, api, taskId: task, comments, meId: "u-me", end });
  return <div class="mini-sheet"><ul class="cm-list">{comments?.map((c, i) => [i === 1 && <li key="line" class="cm-line">New</li>, <li key={c.id} class="cm" id={c.id}>{c.body}</li>])}</ul><div ref={end} /></div>;
}
let root: HTMLElement;
const draw = (props: Parameters<typeof Sheet>[0]) => act(() => render(<Sheet {...props} />, root));
const see = (ids: string[], o: Partial<Saw> = {}) => { for (const id of ids) { const el = document.getElementById(id); if (el) watching.get(el)?.([{ target: el, isIntersecting: true, intersectionRatio: 1, intersectionRect: { height: 40 }, ...o }]); } };
const watched = () => [...watching.keys()].map((e) => e.id);
beforeEach(() => {
  watching = new Map(); read.mockClear(); h.visible = true;
  vi.stubGlobal("IntersectionObserver", class {
    mine = new Set<Element>();
    constructor(private readonly told: (e: Saw[]) => void) {}
    observe(e: Element) { this.mine.add(e); watching.set(e, this.told); }
    unobserve(e: Element) { this.mine.delete(e); watching.delete(e); }
    disconnect() { for (const e of this.mine) watching.delete(e); }
  });
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.unstubAllGlobals(); });

const three = [say(1, "ana", "the logo is ready @{u-me}"), say(2, "ana", "no names here"), say(3, "ben", "@{u-me} and the text"), say(4, "me", "I told @{u-me}")];

it("knows the comments that name this person, and leaves out their own", () => {
  expect(namesMe(three, "u-me")).toEqual([0, 2]);
  expect(namesMe([say(1, "me", "@{u-me} from my bot", { from: "bot:u-me/b1" as Comment["from"] & string })], "u-me")).toEqual([0]);
});

it("tells the inbox once a comment was in sight, not when it was only drawn", async () => {
  await draw({ comments: three });
  expect(watched()).toEqual(["c1", "c3"]);
  expect(read).not.toHaveBeenCalled();
  see(["c1"], { intersectionRatio: 0.2 });
  expect(read).not.toHaveBeenCalled();
  see(["c1"], { intersectionRatio: 0.2, intersectionRect: { height: 200 } }); // a long one never fits
  expect(read.mock.calls).toEqual([["t", "c1"]]);
  see(["c3"]);
  expect(read.mock.calls).toEqual([["t", "c1"], ["t", "c3"]]);
  expect(watched()).toEqual([]);
});

it("reads everything before the last one seen, and only what is new after that", async () => {
  await draw({ comments: three });
  see(["c3"]);
  await draw({ comments: [...three, say(5, "ana", "@{u-me} one more")] });
  expect(watched()).toEqual(["c5"]);
  read.mockRejectedValueOnce(new Error("an older portal"));
  see(["c5"]);
  expect(read.mock.calls).toEqual([["t", "c3"], ["t", "c5"]]);
  await draw({ comments: three, task: "other" });
  expect(watched()).toEqual(["c1", "c3"]);
});

it("does nothing in a window that nobody can see, or on one's own board", async () => {
  await draw({ comments: three });
  h.visible = false;
  see(["c1", "c3"]);
  expect(read).not.toHaveBeenCalled();
  h.visible = true;
  await draw({ comments: three, on: false });
  expect(watched()).toEqual([]);
});
