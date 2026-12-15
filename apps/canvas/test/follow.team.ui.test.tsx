// @vitest-environment happy-dom
// Following a presenter (navigation.tsx, PresentMode.tsx, slides.ts `followSlide`, collab.ts `livePresent`): one
// Canvas on a team board, and teammates' rooms beside it on the same portal (teamNet.ts). The teammates present by
// what their presence carries, exactly as a Canvas does, and read back what this Canvas's presence carries.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { collabScopeKey, type CollabRole, type CollabScope } from "@mini/types";
import type { MiniCollab } from "@mini/sdk";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "ws_1" }; }, settings: {},
      view: { params: {} }, on: () => () => {}, handle, duplicate: real.makeDuplicate(handle),
      ui: { setTitle: () => {}, toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import { PresentMode } from "../src/PresentMode";
import { App } from "../src/App";
import { liveOf, livePresent, type CanvasRoom } from "../src/collab";
import type { BoxShape, Shape, ShapeId } from "../src/model";
import { followSlide, type PresentState } from "../src/slides";
import { fakeCollab, relay, teamScope } from "./teamNet";

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, {
  get: (_t, k) => (k === "measureText" ? (t: string) => ({ width: 7 * String(t).length }) : () => {}),
  set: () => true,
})) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const F1 = "s1:1" as ShapeId, F2 = "s1:2" as ShapeId, F3 = "s1:3" as ShapeId;
const frame = (pos: string, x: number, text: string, o: Partial<BoxShape> = {}): BoxShape => ({ kind: "frame", parent: { id: "root", pos }, x, y: 0, w: 400, h: 300, rot: 0, fill: "accent", stroke: "accent", text, ...o });

const el = document.createElement("div");
document.body.append(el);
const tick = async (ms = 40) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
/** Long enough for presence to cross: it is sent at most ten times a second. */
const cross = () => tick(180);
const button = (label: string) => [...el.querySelectorAll("button")].find((x) => x.getAttribute("aria-label") === label || x.textContent?.trim() === label);
const click = async (label: string) => {
  const b = button(label);
  if (!b) throw new Error(`no button "${label}"`);
  await act(async () => { b.click(); });
  await tick();
};
const key = async (k: string) => { await act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await tick(); };
const notices = () => [...el.querySelectorAll(".canvas-follow-who")].map((n) => n.textContent);
const view = () => el.querySelector(".canvas-present");
const following = () => view()?.hasAttribute("data-following") === true;
const said = () => view()?.querySelector('.sr-only[role="status"]')?.textContent ?? null;
const title = () => [...(view()?.querySelectorAll(".canvas-present-title") ?? [])].map((n) => n.textContent).join(" | ");

let net: ReturnType<typeof relay>;
let asha: CanvasRoom, ben: CanvasRoom;
const teammate = async (id: string, name: string) => {
  const c = fakeCollab(teamScope("member", { id, name }), net);
  return (await c.collab.room<Shape, never>("canvas")) as CanvasRoom;
};
const mount = async (role: CollabRole) => {
  mocks.collab = fakeCollab(teamScope(role), net).collab;
  await act(async () => { render(<App />, el); });
  await tick();
};
const shows = async (room: CanvasRoom, state: PresentState | null) => { room.setPresence({ live: liveOf({ present: state }) }); await cross(); };
/** Where this Canvas's presentation stands, as a teammate's room reads it from presence. */
const mine = (room: CanvasRoom) => { const me = room.presence().find((p) => p.id === "usr_me"); return me ? livePresent(me) : null; };
const board = () => JSON.stringify(asha.entries().map((e) => [e.id, e.seq, e.value]).sort());

beforeEach(async () => {
  net = relay();
  asha = await teammate("usr_asha", "Asha");
  ben = await teammate("usr_ben", "Ben");
  await asha.batch([
    { op: "set", id: F1, value: frame("a", 0, "Intro"), ifSeq: 0 },
    { op: "set", id: F2, value: frame("c", 1000, "Plan"), ifSeq: 0 },
  ]);
});
afterEach(() => { render(null, el); asha.close(); ben.close(); mocks.collab = undefined; });

describe("where a follower stands", () => {
  const order = [F1, F2, F3], here: PresentState = { slide: F1, index: 0 };
  it("is the presenter's frame when this board has it, counted in this board's deck", () => {
    expect(followSlide(order, order, { slide: F3, index: 7 }, here)).toEqual({ slide: F3, index: 2 });
    // A frame this board skips is still shown: the presenter is showing it.
    expect(followSlide(order, [F1, F3], { slide: F2, index: 1 }, here)).toEqual({ slide: F2, index: 1 });
  });
  it("is where they already were when the frame is not here, or the presenter has none", () => {
    expect(followSlide([F1, F2], [F1, F2], { slide: F3, index: 2 }, here)).toEqual(here);
    expect(followSlide(order, order, { slide: null, index: 0 }, here)).toEqual(here);
  });
});

describe("a presentation in presence", () => {
  it("is read only when well formed, and travels beside a drag", () => {
    expect(livePresent({ live: { present: { slide: F1, index: 2 } } })).toEqual({ slide: F1, index: 2 });
    expect(livePresent({ live: { present: { slide: null, index: 0 } } })).toEqual({ slide: null, index: 0 });
    for (const bad of [undefined, null, 3, {}, { slide: "nope", index: 0 }, { slide: F1 }, { slide: F1, index: -1 }, { slide: F1, index: 1.5 }, { slide: F1, index: "1" }]) {
      expect(livePresent({ live: { present: bad } })).toBeNull();
    }
    expect(livePresent({})).toBeNull();
    const drag = { ids: [F1], dx: 1, dy: 2 };
    expect(liveOf({ drag, present: { slide: F2, index: 1 } })).toEqual({ drag, present: { slide: F2, index: 1 } });
    expect(liveOf({ drag })).toEqual({ drag });
    expect(liveOf({ drag: null, present: null })).toBeNull();
  });
});

describe("following a presenter", () => {
  it("offers whoever is presenting, follows them from slide to slide, and writes nothing", async () => {
    await mount("member");
    expect(notices()).toEqual([]);
    await shows(asha, { slide: F1, index: 0 });
    expect(notices()).toEqual(["Asha is presenting"]);
    // The notice blocks nothing: the board's tools are still there.
    expect(view()).toBeNull();
    const before = board(), sent = net.log.length;

    await click("Follow");
    expect(following()).toBe(true);
    expect(title()).toBe("Following Asha | Intro");
    expect(said()).toBe("Slide 1 of 2: Intro");
    expect(notices()).toEqual([]);

    await shows(asha, { slide: F2, index: 1 });
    expect(said()).toBe("Slide 2 of 2: Plan");

    // The view is the presenter's to move: the follower's keys and the stage do not step it.
    await key("ArrowLeft");
    await key("Home");
    await act(async () => { el.querySelector<HTMLButtonElement>(".canvas-present-stage")?.click(); });
    expect(said()).toBe("Slide 2 of 2: Plan");
    expect(button("Next slide")).toBeUndefined();

    // Presence only: no entry changed, and the follower's presence says nothing of a presentation.
    expect(board()).toBe(before);
    expect(net.log.length).toBe(sent);
    expect(mine(asha)).toBeNull();
  });

  it.each(["menu", "queued Present", "queued Follow"] as const)("keeps new presentations out of Board History (%s)", async action => {
    await mount("viewer");
    await shows(asha, { slide: F2, index: 1 });
    const openHistory = button("Board history"), present = button("Present frames as slides"), follow = button("Follow");
    if (!openHistory || !present || !follow) throw new Error("Missing History or presentation controls");
    const history = () => el.querySelector(".canvas-history");
    const options = () => [...el.querySelectorAll<HTMLElement>('[role="option"]')];
    const findPresent = async () => {
      await key("/");
      const search = el.querySelector<HTMLInputElement>('input[role="combobox"]');
      if (!search) throw new Error("Missing command menu");
      await act(() => { search.value = "present"; search.dispatchEvent(new Event("input", { bubbles: true })); });
      return options().find(row => row.textContent?.startsWith("Present frames as slides"));
    };
    const before = [board(), net.log.length];
    if (action === "menu") {
      await click("Board history");
      expect(history()).toBeTruthy();
      const offered = await findPresent();
      if (offered) await act(() => offered.click());
      await cross();
      expect(mine(asha), "the command menu must not announce a live show covered by Board History").toBeNull();
      expect(offered).toBeUndefined();
      const search = el.querySelector<HTMLInputElement>('input[role="combobox"]');
      if (search) await act(() => {
        search.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
    } else {
      const stale = action === "queued Present" ? present : follow;
      await act(() => {
        openHistory.click();
        expect(stale.isConnected).toBe(true);
        stale.click(); // The old control is painted, but the exact History opening already owns the board.
      });
      await cross();
      expect(view() === null, "a queued presentation activation must not start a covered show").toBe(true);
    }
    expect(history()).toBeTruthy();
    expect(view()).toBeNull();
    expect(notices()).toEqual([]);
    expect(button("Present frames as slides")).toBeUndefined();
    expect(mine(asha)).toBeNull();
    expect([board(), net.log.length]).toEqual(before);

    await click("Close history");
    expect(history()).toBeNull();
    expect(notices()).toEqual(["Asha is presenting"]);
    if (action === "queued Follow") {
      await click("Follow");
      expect(following()).toBe(true);
      expect(title()).toBe("Following Asha | Plan");
      expect(mine(asha)).toBeNull();
    } else {
      if (action === "menu") {
        const fresh = await findPresent();
        if (!fresh) throw new Error("A viewer should be able to present after closing History");
        await act(() => fresh.click());
      } else await click("Present frames as slides");
      await cross();
      expect(following()).toBe(false);
      expect(mine(asha)).toEqual({ slide: F1, index: 0 });
    }
    expect([board(), net.log.length]).toEqual(before);
  });

  it("keeps an already-running Canvas presentation if an old History control activates", async () => {
    await mount("viewer");
    const history = button("Board history");
    if (!history) throw new Error("Missing Board History");
    await click("Present frames as slides");
    await cross();
    const original = view(), before = [board(), net.log.length];
    expect(mine(asha)).toEqual({ slide: F1, index: 0 });
    await act(() => history.click());
    await cross();
    expect(view()).toBe(original);
    expect(mine(asha)).toEqual({ slide: F1, index: 0 });
    expect([board(), net.log.length]).toEqual(before);
  });

  it("does not let an already-queued Follow activation replace the user's own show", async () => {
    await mount("member");
    await shows(asha, { slide: F2, index: 1 });
    const present = button("Present frames as slides"), follow = button("Follow");
    if (!present || !follow) throw new Error("Missing Present or Follow controls");
    const sent = net.log.length;
    await act(() => {
      present.click();
      // The peer's notice is still on screen until Preact paints the locally started presentation.
      expect(follow.isConnected).toBe(true);
      follow.click();
    });
    await cross();
    expect(following()).toBe(false);
    expect(said()).toBe("Slide 1 of 2: Intro");
    expect(mine(asha)).toMatchObject({ slide: F1, index: 0 });
    expect(net.log.length).toBe(sent);
  });

  it("holds the last teammate slide offline and resumes following on reconnect", async () => {
    await mount("member");
    await shows(asha, { slide: F1, index: 0 });
    const writes = net.log.length;
    await click("Follow");
    expect(said()).toBe("Slide 1 of 2: Intro");
    await act(() => net.status("offline"));
    await vi.waitFor(() => expect(said()).toBe("Offline. Still showing Intro."));
    expect(following()).toBe(true);
    expect(button("Stop following")).toBeTruthy();
    await act(() => net.status("live"));
    await shows(asha, { slide: F2, index: 1 });
    expect(said()).toBe("Slide 2 of 2: Plan");
    expect(net.log).toHaveLength(writes);
  });

  it("does not offer a cached teammate's presentation as live while offline", async () => {
    await mount("member");
    await shows(asha, { slide: F1, index: 0 });
    const offer = button("Follow");
    expect(offer).toBeTruthy();
    await act(() => net.status("offline"));
    await vi.waitFor(() => expect(button("Follow")).toBeUndefined());
    await act(() => offer?.click());
    expect(view()).toBeNull();
    await act(() => net.status("live"));
    await vi.waitFor(() => expect(button("Follow")).toBeTruthy());
    await click("Follow");
    expect(said()).toBe("Slide 1 of 2: Intro");
  });

  it("can be stopped at any time, and the view comes back as it was", async () => {
    await mount("member");
    await shows(asha, { slide: F1, index: 0 });
    await click("Follow");
    await click("Stop following");
    expect(view()).toBeNull();
    expect(notices()).toEqual(["Asha is presenting"]);
    await click("Follow");
    await key("Escape");
    expect(view()).toBeNull();
  });

  it.each(["presenter", "follower"] as const)("returns keyboard focus to Canvas when the %s stops following", async (who) => {
    await mount("member");
    await shows(asha, { slide: F1, index: 0 });
    const sent = net.log.length;
    expect(el.querySelector<HTMLCanvasElement>(".stage canvas")?.tabIndex).toBe(0);
    await click("Follow");
    const stop = button("Stop following");
    const stage = el.querySelector<HTMLCanvasElement>(".stage canvas");
    if (!stop || !stage) throw new Error("Missing follower controls or board");
    expect(stage.tabIndex).toBe(-1);
    stop.focus();
    expect(document.activeElement).toBe(stop);
    if (who === "presenter") await shows(asha, null); else await click("Stop following");
    expect(view()).toBeNull();
    expect(document.activeElement?.tagName, "focus must return to Canvas from the closed follower view").toBe("CANVAS");
    expect(document.activeElement).toBe(stage);
    expect(stage.tabIndex).toBe(0);
    expect(net.log.length).toBe(sent);
  });

  it("does not move focus out of the command menu when a presenter stops", async () => {
    await mount("member");
    await shows(asha, { slide: F1, index: 0 });
    await click("Follow");
    await act(() => {
      view()?.dispatchEvent(new KeyboardEvent("keydown", { key: "j", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    await vi.waitFor(() => expect(el.querySelector('[aria-label="Search commands"]')).toBe(document.activeElement));
    const focused = document.activeElement;
    await shows(asha, null);
    expect(view()).toBeNull();
    expect(document.activeElement).toBe(focused);
  });

  it("ends when the presenter stops", async () => {
    await mount("member");
    await shows(asha, { slide: F1, index: 0 });
    await click("Follow");
    const writes = net.log.length;
    await shows(asha, null);
    expect(view()).toBeNull();
    expect(notices()).toEqual([]);
    expect(el.querySelector('.canvas-app > [aria-live="polite"]')?.textContent).toBe("Asha stopped presenting.");
    expect(net.log).toHaveLength(writes);
  });

  it("ends when the presenter leaves", async () => {
    await mount("member");
    await shows(ben, { slide: F2, index: 1 });
    await click("Follow");
    const writes = net.log.length;
    expect(said()).toBe("Slide 2 of 2: Plan");
    await act(async () => { net.leave("usr_ben"); });
    await cross();
    expect(view()).toBeNull();
    expect(notices()).toEqual([]);
    expect(el.querySelector('.canvas-app > [aria-live="polite"]')?.textContent).toBe("Lost contact with Ben’s presentation.");
    expect(net.log).toHaveLength(writes);
  });

  it("stays put when the presenter's frame is not on this board, and catches up when it arrives", async () => {
    await mount("member");
    await shows(asha, { slide: F1, index: 0 });
    await click("Follow");
    const count = () => view()?.querySelector(".canvas-present-count");
    const writes = net.log.length;
    expect(count()?.textContent).toBe("1 of 2");
    // The presenter moves to a frame this board does not have yet.
    await shows(asha, { slide: F3, index: 2 });
    expect(title()).toBe("Following Asha | Intro");
    expect(count(), "a retained frame is not the presenter's numbered slide").toBeNull();
    const waiting = "Waiting for the frame Asha is showing to arrive on this board. Still showing Intro.";
    expect(view()?.querySelector(".canvas-present-empty")?.textContent).toBe(waiting);
    expect(said()).toBe(waiting);
    expect(button("Stop following")).toBeTruthy();
    expect(mine(asha)).toBeNull();
    expect(net.log).toHaveLength(writes);
    await act(async () => { await asha.batch([{ op: "set", id: F3, value: frame("e", 2000, "Next steps"), ifSeq: 0 }]); });
    await cross();
    expect(said()).toBe("Slide 3 of 3: Next steps");
    expect(count()?.textContent).toBe("3 of 3");
    expect(view()?.querySelector(".canvas-present-empty")).toBeNull();
    expect(net.log).toHaveLength(writes + 1); // Only the teammate put the frame on the board.
    // Deleted under the follower: they stay on the board, on nothing, until the presenter moves somewhere that is here.
    await act(async () => { await asha.batch([{ op: "del", id: F3 }]); });
    await cross();
    expect(following()).toBe(true);
    expect(said()).toBe("Waiting for the frame Asha is showing to arrive on this board.");
    await shows(asha, { slide: F2, index: 1 });
    expect(said()).toBe("Slide 2 of 2: Plan");
  });

  it("reports when the presenter is still live but has no current slide", async () => {
    await mount("member");
    const before = board(), written = net.log.length;
    await shows(asha, { slide: F2, index: 1 });
    await click("Follow");
    expect(said()).toBe("Slide 2 of 2: Plan");

    await shows(asha, { slide: null, index: 0 });
    expect(following()).toBe(true);
    expect(said()).toBe("Asha has no slide to show.");
    expect(view()?.querySelector(".canvas-present-empty")?.textContent).toBe("Asha has no slide to show.");
    expect(title()).toBe("Following Asha");
    expect(view()?.querySelector(".canvas-present-count")).toBeNull();

    await shows(asha, { slide: F1, index: 0 });
    expect(said()).toBe("Slide 1 of 2: Intro");
    expect(view()?.querySelector(".canvas-present-empty")).toBeNull();
    expect(board()).toBe(before);
    expect(net.log.length).toBe(written);
    expect(mine(asha)).toBeNull();
  });

  it("starts waiting when the frame is missing from the first moment", async () => {
    await mount("member");
    await shows(asha, { slide: F3, index: 2 });
    await click("Follow");
    expect(said()).toBe("Waiting for the frame Asha is showing to arrive on this board.");
  });

  it.each(["another offer", "board fallback", "outside focus"] as const)(
    "keeps keyboard focus when an unfollowed teammate stops presenting (%s)", async situation => {
      await mount("member");
      await shows(asha, { slide: F1, index: 0 });
      if (situation === "another offer") await shows(ben, { slide: F2, index: 1 });
      const row = (name: string) => [...el.querySelectorAll<HTMLElement>(".canvas-follow li")].find(li => li.textContent?.includes(`${name} is presenting`));
      const follow = row("Asha")?.querySelector<HTMLButtonElement>("button");
      const canvas = el.querySelector<HTMLCanvasElement>(".stage canvas");
      if (!follow || !canvas) throw new Error("Missing live offer or board");
      const outside = document.body.appendChild(document.createElement("button"));
      const writes = net.log.length;
      try {
        follow.focus();
        expect(document.activeElement).toBe(follow);
        if (situation === "outside focus") outside.focus();
        await shows(asha, null);
        expect(follow.isConnected).toBe(false);
        expect(document.activeElement).toBe(situation === "another offer" ? row("Ben") : situation === "board fallback" ? canvas : outside);
        expect(view()).toBeNull();
        expect(net.log.length).toBe(writes);
      } finally { outside.remove(); }
    },
  );

  it("offers two people presenting at once, each on their own line", async () => {
    await mount("member");
    await shows(asha, { slide: F1, index: 0 });
    await shows(ben, { slide: F2, index: 1 });
    expect(notices().sort()).toEqual(["Asha is presenting", "Ben is presenting"]);
    await click("Dismiss: Asha is presenting");
    expect(notices()).toEqual(["Ben is presenting"]);
    await click("Follow");
    expect(title()).toBe("Following Ben | Plan");
    // Ben stops; Asha is still presenting, and her notice stays closed until she presents again.
    await shows(ben, null);
    expect(view()).toBeNull();
    expect(notices()).toEqual([]);
    await shows(asha, null);
    await shows(asha, { slide: F1, index: 0 });
    expect(notices()).toEqual(["Asha is presenting"]);
  });

  it("is open to someone who can only view", async () => {
    await mount("viewer");
    await shows(asha, { slide: F2, index: 1 });
    const sent = net.log.length;
    await click("Follow");
    expect(said()).toBe("Slide 2 of 2: Plan");
    expect(net.log.length).toBe(sent);
  });
});

describe("presenting to teammates", () => {
  it.each(["two presses", "jump then step"] as const)("keeps the order of Canvas presentation navigation: %s", async action => {
    await asha.update(F3, frame("e", 2000, "Next steps"), { ifSeq: 0 });
    await mount("member");
    await click("Present frames as slides");
    expect(said()).toBe("Slide 1 of 3: Intro");
    const before = board(), sent = net.log.length;
    const press = (key: string) => view()?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    await act(() => {
      if (action === "two presses") {
        press("ArrowRight");
        button("Next slide")?.click();
      } else {
        press("End");
        press("ArrowLeft");
      }
    });
    const last = action === "two presses";
    expect(said()).toBe(last ? "Slide 3 of 3: Next steps" : "Slide 2 of 3: Plan");
    const result = last ? { slide: F3, index: 2 } : { slide: F2, index: 1 };
    await vi.waitFor(() => expect(mine(asha)).toEqual(result));
    expect(mine(ben)).toEqual(result);
    expect(board()).toBe(before);
    expect(net.log).toHaveLength(sent);
  });

  it.each(["Next slide", "Previous slide"] as const)(
    "returns focus from a presentation navigation button disabled by a teammate's skip (%s)", async direction => {
      await mount("member");
      await click("Present frames as slides");
      const atIntro = direction === "Next slide";
      if (!atIntro) await key("ArrowRight");
      const nav = button(direction), slides = button("Slides");
      if (!nav || !slides) throw new Error("Missing presentation controls");
      const shown = atIntro ? F1 : F2, skipped = atIntro ? F2 : F1;
      const shownName = atIntro ? "Intro" : "Plan";
      const before = net.log.length;
      await vi.waitFor(() => expect(mine(ben)?.slide).toBe(shown));
      expect(nav.disabled).toBe(false);
      nav.focus();
      expect(document.activeElement).toBe(nav);
      await act(async () => { await asha.patch(skipped, { skip: true }, asha.get(skipped)!.value); });
      await vi.waitFor(() => expect(nav.disabled).toBe(true));
      expect(document.activeElement, "focus returns from the disabled navigation button").toBe(slides);
      expect(slides.getAttribute("aria-expanded")).toBe("false");
      expect(view()?.querySelector(".canvas-present-deck")).toBeNull();
      expect(said()).toBe(`Slide 1 of 1: ${shownName}`);
      await vi.waitFor(() => expect(mine(ben)).toEqual({ slide: shown, index: 0 }));
      expect(net.log.slice(before)).toMatchObject([{ op: "set", id: skipped, by: "usr_asha" }]);
    },
  );

  it.each(["an outside control", "a still usable Next button"] as const)(
    "does not move presentation focus from %s on a teammate's skip", async control => {
      await asha.update(F3, frame("e", 2000, "Next steps"), { ifSeq: 0 });
      await mount("member");
      await click("Present frames as slides");
      const next = button("Next slide");
      const other = document.body.appendChild(document.createElement("button"));
      if (!next) throw new Error("Missing Next slide");
      const active = control === "an outside control" ? other : next;
      const target = control === "an outside control" ? [F2, F3] : [F3];
      try {
        active.focus();
        expect(document.activeElement).toBe(active);
        const before = net.log.length;
        for (const id of target) {
          await act(async () => { await asha.patch(id, { skip: true }, asha.get(id)!.value); });
        }
        await vi.waitFor(() => expect(said()).toBe(`Slide 1 of ${3 - target.length}: Intro`));
        expect(next.disabled).toBe(control === "an outside control");
        expect(document.activeElement).toBe(active);
        expect(net.log.slice(before)).toMatchObject(target.map(id => ({ op: "set", id, by: "usr_asha" })));
      } finally { other.remove(); }
    },
  );

  it("ends a slideshow when the same shared room receives a replacement board generation", async () => {
    await mount("member");
    const written = net.log.length;
    await click("Present frames as slides");
    await key("ArrowRight");
    await vi.waitFor(() => expect(mine(asha)).toEqual({ slide: F2, index: 1 }));
    expect(view()).not.toBeNull();
    await act(() => { net.replace(); });
    await vi.waitFor(() => expect(el.textContent).toContain("This canvas was replaced"));
    expect(view(), "the old deck must not stay open on the replaced board generation").toBeNull();
    await vi.waitFor(() => expect(mine(asha)).toBeNull());
    expect(mine(ben)).toBeNull();
    expect(net.log).toHaveLength(written);

    await click("Present frames as slides");
    await vi.waitFor(() => expect(mine(asha)).toEqual({ slide: F1, index: 0 }));
    expect(view()).not.toBeNull();
    expect(net.log).toHaveLength(written);
  });

  it("retires a Canvas presentation when the pane opens another team's board", async () => {
    const firstScope = teamScope("member");
    if (firstScope.kind !== "workspace") throw new Error("Missing source workspace");
    const ids = { account: firstScope.account, orgId: firstScope.orgId, workspaceId: "ws_next" };
    const nextScope = { ...firstScope, ...ids, key: collabScopeKey("workspace", ids), label: { ...firstScope.label, workspace: "Next design" } };
    const nextNet = relay();
    const nextObserver = fakeCollab({ ...nextScope, self: { id: "usr_leo", name: "Leo" } }, nextNet);
    const leo = await nextObserver.collab.room<Shape, never>("canvas") as CanvasRoom;
    try {
      await leo.batch([
        { op: "arr", key: "coords", value: { relativeAfter: 0 } },
        { op: "set", id: F1, value: frame("a", 0, "New board intro"), ifSeq: 0 },
        { op: "set", id: F2, value: frame("c", 1000, "New board plan"), ifSeq: 0 },
      ]);
      const first = fakeCollab(firstScope, net), next = fakeCollab(nextScope, nextNet);
      let current = first, oldCanvas: CanvasRoom | undefined;
      const listeners = new Set<(s: CollabScope) => void>();
      const switched: MiniCollab = {
        ...first.collab,
        scope: () => current.collab.scope(),
        room: (async (name, opts) => {
          const opening = current;
          const room = await opening.collab.room(name, opts);
          if (opening === first && name === "canvas") oldCanvas = room as CanvasRoom;
          return room;
        }) as MiniCollab["room"],
        onScope(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; },
      };
      mocks.collab = switched;
      await act(() => { render(<App />, el); });
      await vi.waitFor(() => expect(button("Present frames as slides")?.disabled).toBe(false));
      const canvas = el.querySelector("canvas");
      if (!canvas || !oldCanvas) throw new Error("Missing first board");
      await act(() => {
        for (const type of ["pointerdown", "pointerup"]) {
          canvas.dispatchEvent(new PointerEvent(type, { clientX: 210, clientY: 140, pointerId: 1, button: 0, bubbles: true }));
        }
      });
      expect(canvas.getAttribute("aria-label")).toContain("1 selected");
      const writes = [net.log.length, nextNet.log.length];
      await click("Present frames as slides");
      await key("ArrowRight");
      await vi.waitFor(() => expect(mine(asha)).toEqual({ slide: F2, index: 1 }));
      const oldPresence = vi.spyOn(oldCanvas, "setPresence");
      const oldClose = vi.spyOn(oldCanvas, "close");
      await act(() => {
        current = next;
        for (const fn of listeners) fn(nextScope);
      });
      await vi.waitFor(() => expect(button("Present frames as slides")?.disabled).toBe(false));
      await cross();
      expect(view(), "the source show must not carry onto the destination board").toBeNull();
      expect(oldPresence).toHaveBeenCalledWith({ live: null });
      expect(oldClose).toHaveBeenCalledOnce();
      // The fixture's transport only removes the old member on close; it doesn't send a goodbye.
      const outgoing = oldPresence.mock.calls.findIndex(([presence]) => presence.live === null);
      expect(oldPresence.mock.invocationCallOrder[outgoing]).toBeLessThan(oldClose.mock.invocationCallOrder[0]!);
      expect(mine(leo)).toBeNull();
      expect(canvas.getAttribute("aria-label")).not.toContain("selected");
      expect([net.log.length, nextNet.log.length]).toEqual(writes);

      await click("Present frames as slides");
      await vi.waitFor(() => expect(mine(leo)).toEqual({ slide: F1, index: 0 }));
      expect(said()).toBe("Slide 1 of 2: New board intro");
      await click("Exit");
      await vi.waitFor(() => expect(mine(leo)).toBeNull());
      expect(canvas.getAttribute("aria-label")).not.toContain("selected");
      expect([net.log.length, nextNet.log.length]).toEqual(writes);
    } finally { render(null, el); leo.close(); }
  });

  it.each(["accepted", "refused"] as const)("holds the current shared slide until skipping it is %s", async outcome => {
    await mount("member");
    await click("Present frames as slides");
    await vi.waitFor(() => expect(mine(asha)).toEqual({ slide: F1, index: 0 }));
    await click("Slides");
    const skip = () => el.querySelector<HTMLInputElement>('input[aria-label="Show Intro"]');
    const before = net.log.length;
    net.pause();
    try {
      await act(() => { skip()?.click(); });
      await vi.waitFor(() => expect(net.waiting).toBe(1));
      await cross();
      expect(mine(asha), "an optimistic skip must not move the teammate's presentation").toEqual({ slide: F1, index: 0 });
      expect(said()).toBe("Slide 1 of 2: Intro");
      expect(skip()?.checked).toBe(true);
      expect(skip()?.disabled).toBe(true);
      await act(() => { skip()?.click(); });
      expect(net.waiting).toBe(1);
      expect(net.log).toHaveLength(before);
      if (outcome === "refused") net.refuseAfter(0);
      await act(() => net.resume());
      await vi.waitFor(() => expect(skip()?.disabled).toBe(false));
      if (outcome === "accepted") {
        await vi.waitFor(() => expect(mine(ben)).toEqual({ slide: F2, index: 0 }));
        expect(said()).toBe("Slide 1 of 1: Plan");
        expect(net.log).toHaveLength(before + 1);
        expect(asha.get(F1)?.value).toMatchObject({ skip: true });
      } else {
        expect(said()).toBe("Slide 1 of 2: Intro");
        expect(mine(ben)).toEqual({ slide: F1, index: 0 });
        expect(net.log).toHaveLength(before);
        expect(skip()?.checked).toBe(true);
      }
    } finally { net.resume(); }
  });

  it("does not publish a slide advance when the SDK queues a skip without a receipt", async () => {
    const driver = net.driver;
    let attempts = 0;
    vi.spyOn(net, "driver").mockImplementation(ctx => {
      const connection = driver(ctx);
      return { ...connection, send: async ops => {
        if (ctx.scope.self?.id === "usr_me" && ops.some(op => op.op === "set" && op.id === F1 && (op.value as BoxShape).skip)) {
          attempts++;
          return { head: asha.get(F1)?.seq ?? 0, applied: [], rejected: [], queued: true };
        }
        return connection.send(ops);
      } };
    });
    await mount("member");
    await click("Present frames as slides");
    await click("Slides");
    const input = el.querySelector<HTMLInputElement>('input[aria-label="Show Intro"]');
    const before = net.log.length;
    await act(() => input?.click());
    await cross();
    expect(attempts).toBe(1);
    expect(input?.disabled).toBe(true);
    expect(input?.checked).toBe(true);
    expect(mine(asha)).toEqual({ slide: F1, index: 0 });
    expect(said()).toBe("Slide 1 of 2: Intro");
    expect(net.log).toHaveLength(before);
  });

  it("carries the slide in presence while the show runs, and withdraws it at the end", async () => {
    await mount("member");
    const before = board(), sent = net.log.length;
    expect(mine(asha)).toBeNull();
    await click("Present frames as slides");
    await cross();
    expect(mine(asha)).toEqual({ slide: F1, index: 0 });
    expect(mine(ben)).toEqual({ slide: F1, index: 0 });
    await key("ArrowRight");
    await cross();
    expect(mine(asha)).toEqual({ slide: F2, index: 1 });
    // The presenter is not offered their own show.
    expect(notices()).toEqual([]);
    await key("Escape");
    await cross();
    expect(mine(asha)).toBeNull();
    expect(board()).toBe(before);
    expect(net.log.length).toBe(sent);
  });
});

it("leaves only this Canvas's fullscreen when the presenter stops", async () => {
  const own = document.createElement("div"), other = document.createElement("div");
  own.className = "canvas-app";
  document.body.append(own, other);
  const properties = ["fullscreenEnabled", "fullscreenElement", "exitFullscreen"] as const;
  const before = properties.map(property => Object.getOwnPropertyDescriptor(document, property));
  let current: HTMLElement | null = other;
  const enter = vi.fn(async () => { current = own; document.dispatchEvent(new Event("fullscreenchange")); });
  const leave = vi.fn(async () => { current = null; document.dispatchEvent(new Event("fullscreenchange")); });
  Object.defineProperties(document, {
    fullscreenEnabled: { configurable: true, value: true },
    fullscreenElement: { configurable: true, get: () => current },
    exitFullscreen: { configurable: true, value: leave },
  });
  Object.defineProperty(own, "requestFullscreen", { value: enter });
  const paint = () => act(() => render(
    <PresentMode order={[F1]} skipped={new Set()} name={() => "One"} onSlide={() => {}} onExit={() => {}} />, own,
  ));
  try {
    await paint();
    await act(() => { document.dispatchEvent(new Event("fullscreenchange")); });
    const button = own.querySelector<HTMLButtonElement>('[aria-label="Full screen"],[aria-label="Leave full screen"]');
    if (!button) throw new Error("Expected the fullscreen control");
    await act(async () => button.click());
    expect(leave).not.toHaveBeenCalled();
    expect(enter).not.toHaveBeenCalled();
    await act(() => render(null, own));
    expect(leave).not.toHaveBeenCalled();
    expect(current).toBe(other);
    current = null;
    await paint();
    await act(async () => own.querySelector<HTMLButtonElement>('[aria-label="Full screen"]')?.click());
    expect(current).toBe(own);
    await act(() => render(null, own));
    expect(leave).toHaveBeenCalledTimes(1);
  } finally {
    render(null, own);
    properties.forEach((property, i) => {
      const descriptor = before[i];
      if (descriptor) Object.defineProperty(document, property, descriptor);
      else Reflect.deleteProperty(document, property);
    });
    own.remove(); other.remove();
  }
});
