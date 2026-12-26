// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildAppDoc } from "../src/core/preview";
import type { TeamComment } from "../src/core/teamApps";
import { bootSpots, MAX_SPOTS, readSpot, spotsOf } from "../src/core/teamSpots";

const say = (id: string, path?: string, o: Partial<TeamComment> = {}): TeamComment => ({ id, app: "a", text: id, by: "Ben", mine: false, at: 1, number: 2, version: "v2", done: false, ...(path ? { part: { label: path, path } } : {}), ...o });

describe("where the team's comments are in the app", () => {
  it("numbers the parts of this version that open comments are about", () => {
    const spots = spotsOf([say("one", "h1"), say("two"), say("three", "ul"), say("four", "h1"), say("done", "p", { done: true }), say("reply", "p", { to: "one" }), say("old", "p", { version: "v1" })], "v2");
    expect(spots).toEqual([{ n: 1, path: "h1", ids: ["one", "four"] }, { n: 2, path: "ul", ids: ["three"] }]);
    expect(spotsOf(Array.from({ length: 40 }, (_, i) => say(`c${i}`, `#p${i}`)), "v2")).toHaveLength(MAX_SPOTS);
    expect(readSpot({ type: "spot", n: 2 }, spots)?.path).toBe("ul");
    for (const bad of [{ type: "spot", n: 3 }, { type: "spot", n: "1" }, { type: "spot" }, { type: "pointed", n: 1 }]) expect(readSpot(bad, spots)).toBeNull();
  });
  it("is only in a preview that asks for it", () => {
    const html = "<!doctype html><html><body><p>Hi</p></body></html>";
    expect(buildAppDoc(html, { theme: "light" }, "c1")).not.toContain("data-spot");
    expect(buildAppDoc(html, { theme: "light", spots: true }, "c1")).toContain("data-spot");
    expect(buildAppDoc(html, { theme: "light", spots: true, smoke: "function(){}" }, "c1")).not.toContain("data-spot");
  });
});

describe("the marks in the frame", () => {
  afterEach(() => { vi.useRealTimers(); document.querySelectorAll("[data-mini-point]").forEach((e) => { e.remove(); }); });
  const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
  function boot() {
    document.body.innerHTML = '<h1 id="t">Habits</h1><div id="box" style="overflow:auto"><button id="in">In</button><button id="below">Below</button></div><p id="none">Hidden</p>';
    const at: Record<string, DOMRect> = { t: rect(20, 30, 200, 40), box: rect(0, 100, 300, 50), in: rect(10, 110, 80, 30), below: rect(10, 400, 80, 30), none: rect(0, 0, 0, 0) };
    for (const id of Object.keys(at)) vi.spyOn(document.getElementById(id) as HTMLElement, "getBoundingClientRect").mockImplementation(() => at[id]);
    const posted: unknown[] = [], parent = { postMessage: (m: { payload: string }) => posted.push(JSON.parse(m.payload)) }, heard: [string, EventListener, unknown][] = [];
    const win = {
      document, parent, innerWidth: 400, innerHeight: 600, setTimeout: (f: () => void, ms: number) => window.setTimeout(f, ms), getComputedStyle: window.getComputedStyle.bind(window),
      addEventListener: (t: string, f: EventListener, o: unknown) => { heard.push([t, f, o]); window.addEventListener(t, f, o as boolean); },
    } as unknown as Window;
    bootSpots(win, { channel: "c1", max: 30 });
    const cmd = (type: string, body: object, source: unknown = parent) => window.dispatchEvent(new MessageEvent("message", { data: { mini_preview_cmd: 1, channel: "c1", type, ...body }, source: source as Window }));
    return { at, posted, cmd, marks: () => [...document.querySelectorAll<HTMLElement>("[data-spot]")], stop: () => { for (const [t, f, o] of heard) window.removeEventListener(t, f, o as boolean); } };
  }

  it("puts a mark on each part that is to be seen, and follows it", async () => {
    vi.useFakeTimers();
    const f = boot();
    f.cmd("spots", { paths: ["#t", "#in", "#below", "#none", "#gone", "((", 7] }, window);
    expect(f.marks()).toEqual([]);
    f.cmd("spots", { paths: ["#t", "#in", "#below", "#none", "#gone", "((", 7] });
    expect(f.marks().map((m) => [m.textContent, m.style.left, m.style.top])).toEqual([["1", "210px", "20px"], ["2", "80px", "100px"]]);
    // The third is scrolled out of its box; then the box is scrolled, and the first moves off the edge.
    f.at.below = rect(10, 115, 80, 30); f.at.in = rect(10, 20, 80, 30); f.at.t = rect(20, 30, 500, 40);
    window.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(80);
    expect(f.marks().map((m) => [m.textContent, m.style.left])).toEqual([["1", "378px"], ["3", "80px"]]);
    f.cmd("spots", { paths: [] });
    expect(f.marks()).toEqual([]);
    f.stop();
  });
  it("puts the mark where a heading's words end, and on the corner of what has a box of its own", () => {
    const f = boot(), range = document.createRange(), words = vi.spyOn(Object.getPrototypeOf(range), "getBoundingClientRect").mockImplementation(() => rect(20, 30, 90, 40));
    (document.getElementById("in") as HTMLElement).style.backgroundColor = "rgb(20, 20, 20)";
    f.at.in = rect(10, 110, 180, 30);
    f.cmd("spots", { paths: ["#t", "#in"] });
    expect(f.marks().map((m) => m.style.left)).toEqual(["110px", "180px"]);
    words.mockRestore();
    f.stop();
  });
  it("rings what others have selected, under their names, and brings a part into view", () => {
    const f = boot(), names = () => [...document.querySelectorAll<HTMLElement>("[data-person]")], below = document.getElementById("below") as HTMLElement, into = vi.fn();
    f.cmd("people", { people: [{ path: "#t", name: "● Ben <b>", colour: "#1d63d8", on: "#ffffff" }, { path: "#below", name: "■ Chen", colour: "#15803d", on: "#ffffff" }] });
    // Chen's is scrolled out of its box, so only Ben's is to be seen.
    expect(names().map((n) => [n.textContent, n.style.left, n.style.top])).toEqual([["● Ben <b>", "17px", "7px"]]);
    const ring = names()[0].previousElementSibling as HTMLElement;
    expect([ring.style.left, ring.style.width, ring.style.height, ring.style.pointerEvents]).toEqual(["17px", "206px", "46px", "none"]);
    expect(f.marks()).toEqual([]);
    for (const id of ["below", "t"]) (document.getElementById(id) as HTMLElement).scrollIntoView = into;
    f.cmd("reach", { path: "#t" }); f.cmd("reach", { path: "#gone" });
    expect(into).not.toHaveBeenCalled();
    f.cmd("reach", { path: "#below" });
    expect(into).toHaveBeenCalledTimes(1); expect(below.isConnected).toBe(true);
    f.cmd("people", { people: [] });
    expect(names()).toEqual([]);
    f.stop();
  });
  it("shows other words in the place of a part's own, and gives those back", async () => {
    vi.useFakeTimers();
    const f = boot(), button = document.getElementById("in") as HTMLElement, title = document.getElementById("t") as HTMLElement, turn = async () => { await Promise.resolve(); vi.advanceTimersByTime(80); await Promise.resolve(); };
    button.textContent = " In ";
    f.cmd("reword", { path: "#in", was: "In", to: "Come <b>in</b>" });
    expect([button.textContent, button.children.length]).toEqual([" Come <b>in</b> ", 0]);
    f.cmd("reword", { path: "#in", was: "In", to: "Come" });
    expect(button.textContent).toBe(" Come ");
    // The app draws the button again, and later writes something else into it: that stays.
    button.textContent = "In"; await turn();
    expect(button.textContent).toBe("Come");
    f.cmd("reword", { path: "#t", was: "Habits", to: "My habits" });
    expect([button.textContent, title.textContent]).toEqual(["In", "My habits"]);
    title.textContent = "3 habits"; await turn();
    f.cmd("reword", {});
    expect(title.textContent).toBe("3 habits");
    for (const bad of [{ path: "((", was: "In", to: "Out" }, { path: "#gone", was: "In", to: "Out" }, { path: "#in", was: "Not this", to: "Out" }]) f.cmd("reword", bad);
    expect(button.textContent).toBe("In");
    f.stop();
  });
  it("says which mark was pressed, and the app hears nothing of it", () => {
    const f = boot(), app = vi.fn();
    document.addEventListener("click", app); document.addEventListener("pointerdown", app);
    f.cmd("spots", { paths: ["#t", "#in"] });
    f.marks()[1].dispatchEvent(new Event("pointerdown", { bubbles: true, cancelable: true }));
    f.marks()[1].click();
    expect(f.posted).toEqual([{ type: "spot", n: 2 }]); expect(app).not.toHaveBeenCalled();
    // An element of the app's own that calls itself a mark is only that.
    document.getElementById("in")?.setAttribute("data-spot", "1"); document.getElementById("in")?.click();
    expect(f.posted).toHaveLength(1); expect(app).toHaveBeenCalledTimes(1);
    expect(f.marks()[1].style.pointerEvents).toBe("auto");
    f.cmd("point", { on: true });
    expect(f.marks().filter((m) => m.textContent === "1" || m.textContent === "2").map((m) => m.style.pointerEvents)).toEqual(["none", "none"]);
    document.removeEventListener("click", app); document.removeEventListener("pointerdown", app);
    f.stop();
  });
});
