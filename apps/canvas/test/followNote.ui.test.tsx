// @vitest-environment happy-dom
// Follow along (Labs): the note and the ring while I ride along with a teammate, and the offer after a tab takes me to them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { FollowNote } from "../src/FollowNote";
import { liveOf } from "../src/collab";

const asha = { key: "sa", name: "Asha", hue: 10 };
let host: HTMLDivElement;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); });
afterEach(() => { act(() => { render(null, host); }); host.remove(); });

describe("the Follow along note", () => {
  it("shows nothing with no one to follow", () => {
    act(() => { render(<FollowNote offer={null} following={null} start={() => {}} stop={() => {}} />, host); });
    expect(host.innerHTML).toBe("");
  });

  it("offers to follow someone a tab took me to", () => {
    const start = vi.fn();
    act(() => { render(<FollowNote offer={asha} following={null} start={start} stop={() => {}} />, host); });
    const note = host.querySelector(".follow-pill");
    expect(note?.getAttribute("role")).toBe("status");
    expect(note?.textContent).toContain("At Asha's pointer.");
    expect(host.querySelector(".follow-ring")).toBeNull();
    const button = [...host.querySelectorAll("button")].find((b) => b.textContent === "Follow");
    act(() => { button?.click(); });
    expect(start).toHaveBeenCalledWith(asha);
  });

  it("says whom I follow, rings the board in their colour, and stops", () => {
    const stop = vi.fn();
    act(() => { render(<FollowNote offer={null} following={asha} start={() => {}} stop={stop} />, host); });
    expect(host.querySelector(".follow-pill")?.textContent).toContain("Following Asha.");
    expect(host.querySelector(".follow-ring")?.getAttribute("data-peer-hue")).toBe("2");
    expect(host.querySelector(".follow-ring")?.getAttribute("aria-hidden")).toBe("true");
    const button = [...host.querySelectorAll("button")].find((b) => b.textContent === "Stop");
    act(() => { button?.click(); });
    expect(stop).toHaveBeenCalled();
  });
});

describe("my view in presence", () => {
  it("rides in live alongside the rest, and alone keeps live from being empty", () => {
    expect(liveOf({ view: { cx: 1, cy: 2, zoom: 1.5 } })).toEqual({ view: { cx: 1, cy: 2, zoom: 1.5 } });
    expect(liveOf({ say: { text: "hi", done: false }, view: { cx: 1, cy: 2, zoom: 1 } })).toEqual({ say: { text: "hi", done: false }, view: { cx: 1, cy: 2, zoom: 1 } });
    expect(liveOf({ view: null })).toBeNull();
  });
});
