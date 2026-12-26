// @vitest-environment happy-dom
// What changes live in Remote: what a press changed moves, what came by itself only fades in, and nothing changes its width or loses
// its words on the way.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { emptySnapshot } from "../src/model";
import type { RemoteLiveActivity } from "../src/protocol";
import { NOTICE_GONE_MS, NoticePill } from "../src/ui/NoticePill";
import { TopbarList } from "../src/ui/Topbar";
import type { Notice, RemoteCtl } from "../src/ui/state";

let root: HTMLElement;
const animate = HTMLElement.prototype.animate;
let played: { el: HTMLElement; from: Record<string, unknown> }[] = [];
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  played = [];
  HTMLElement.prototype.animate = function (this: HTMLElement, frames: unknown) {
    played.push({ el: this, from: (frames as Record<string, unknown>[])[0] ?? {} });
    return { cancel() {}, finish() {}, addEventListener() {}, finished: new Promise(() => {}), onfinish: null, oncancel: null } as unknown as Animation;
  };
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return new DOMRect(0, 100 + 50 * [...(this.parentElement?.children ?? [])].indexOf(this), 300, 40);
  });
});
afterEach(() => { act(() => render(null, root)); root.remove(); HTMLElement.prototype.animate = animate; vi.restoreAllMocks(); vi.useRealTimers(); });

const live = (id: string): RemoteLiveActivity => ({ key: id, appId: "dev.mini.creative", appName: "Creative", id, kind: "progress", title: id, progress: 0.4, actions: [{ id: "stop", label: "Stop it" }] });
const show = (activities: RemoteLiveActivity[], feedback: Record<string, string> = {}) => {
  const empty = emptySnapshot();
  act(() => render(<TopbarList ctl={{ snapshot: { ...empty, shell: { ...empty.shell, activities } }, settings: { showTopbarActivities: true }, feedback, visible: false, haptic() {}, send: async () => ({ ok: true }) } as unknown as RemoteCtl} />, root));
};
const later = () => vi.spyOn(performance, "now").mockReturnValue(performance.now() + 60_000);

it("a live activity that starts by itself fades in at its place, and the first ones are simply there", () => {
  later();
  show([live("Export")]);
  expect(played).toEqual([]);
  show([live("Export"), live("Upload")]);
  expect(played.map((p) => [p.el.getAttribute("aria-label"), p.from])).toEqual([["Upload", { opacity: 0 }]]);
});

it("one that is dismissed here leaves a fading copy where it stood", () => {
  show([live("Export"), live("Upload")]);
  act(() => root.querySelector<HTMLElement>('[aria-label="Dismiss Export"]')!.click());
  show([live("Upload")]);
  expect([...document.querySelectorAll("[data-exit]")].map((x) => x.getAttribute("aria-label") ?? x.querySelector("[aria-label]")?.getAttribute("aria-label"))).toEqual(["Export"]);
});

it("a button with words and no picture keeps its words, and its name, while it runs", () => {
  show([live("Export")], { "actv:Export:stop": "run" });
  const b = [...root.querySelectorAll("button")].find((x) => x.textContent === "Stop it")!;
  expect(b.querySelector(":scope > .fb-over")?.getAttribute("aria-hidden")).toBe("true");
  show([live("Export")]);
  expect(b.querySelector(".fb-over")).toBeNull();
});

it("a notice keeps its words and its colour until it has faded, and is empty after that", () => {
  vi.useFakeTimers();
  const say = (notice: Notice | null) => act(() => render(<NoticePill notice={notice} />, root));
  const pill = () => root.querySelector(".notice")!;
  say({ text: "Allowed once", kind: "ok" });
  expect(pill().className).toBe("notice ok show");
  say(null);
  expect([pill().className, pill().textContent]).toEqual(["notice ok", "Allowed once"]);
  act(() => { vi.advanceTimersByTime(NOTICE_GONE_MS); });
  expect([pill().className, pill().textContent]).toEqual(["notice", ""]);
  // One that comes while another is leaving is not taken away with it.
  say({ text: "Answered", kind: "ok" });
  say(null);
  say({ text: "That did not work.", kind: "err" });
  act(() => { vi.advanceTimersByTime(NOTICE_GONE_MS * 2); });
  expect([pill().className, pill().textContent]).toEqual(["notice err show", "That did not work."]);
});
