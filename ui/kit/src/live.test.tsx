// @vitest-environment happy-dom
// Live session controls: the bar's words and controls for a guest, a host and someone who can take over, the
// countdown, the people list, and the hook that follows a session.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import {
  LIVE_REACTION_MARKS, LiveBar, LivePeople, applyFrameHidden, liveClock, liveHandsText, liveRefusalText, liveSpan, useLiveNow, useLiveSession,
  type LivePersonLike, type LiveResultLike, type LiveSessionLike, type LiveSnapshotLike, type LiveStateLike,
} from "./index";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  document.getElementById("mini-overlay-root")?.remove();
  vi.useRealTimers();
});

function required<T extends Element>(el: T | null | undefined): T {
  if (!el) throw new Error("Missing live session control");
  return el;
}

const mount = (vnode: any) => act(() => { render(vnode, root); });
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")]
  .find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name);
const click = (el: Element | null | undefined) => act(() => { (el as HTMLElement).click(); });
const text = () => root.textContent ?? "";
const reactions = () => [...document.querySelectorAll<HTMLElement>('[role="menu"][aria-label="Reactions"] [role="menuitem"]')];

const T0 = 1_700_000_000_000;
const MIN = 60_000;

const person = (name: string, extra: Partial<LivePersonLike> = {}): LivePersonLike => ({
  id: name.toLowerCase(), name, hue: 1, me: false, host: false, hand: null, reaction: null, focus: null, ...extra,
});
const nova = person("Nova", { host: true, hue: 0 });
const me = person("Rico", { me: true, hue: null });
const amy = person("Amy", { hue: 2 });

const running: LiveStateLike = {
  title: "Offsite ideas", kind: "brainstorm", host: { id: "nova", name: "Nova" }, startedAt: T0, endedAt: null, timer: null, spotlight: null,
};

function snap(over: Partial<LiveSnapshotLike> = {}): LiveSnapshotLike {
  return {
    state: running, phase: "live", people: [nova, me, amy], hands: [], bursts: [],
    me: { id: "rico", name: "Rico", hand: false, host: false },
    hostHere: true, canStart: false, canControl: false, canTakeOver: false, ...over,
  };
}
const hosting = (over: Partial<LiveSnapshotLike> = {}): LiveSnapshotLike => snap({
  state: { ...running, host: { id: "rico", name: "Rico" } },
  people: [{ ...me, host: true }, { ...nova, host: false }, amy],
  me: { id: "rico", name: "Rico", hand: false, host: true }, canControl: true, ...over,
});

/** A session in memory: `publish` swaps the snapshot and tells whoever follows it. */
function fake(first: LiveSnapshotLike, result: LiveResultLike = { ok: true }) {
  let current = first;
  const subs = new Set<() => void>();
  const session = {
    snapshot: () => current,
    subscribe: (cb: () => void) => { subs.add(cb); return () => { subs.delete(cb); }; },
    end: vi.fn(async () => result),
    takeOver: vi.fn(async () => result),
    passHost: vi.fn(async (_id: string) => result),
    setTimer: vi.fn(async (_minutes: number, _label?: string) => result),
    clearTimer: vi.fn(async () => result),
    raiseHand: vi.fn((_up: boolean) => true),
    react: vi.fn((_kind: string) => true),
  } satisfies LiveSessionLike;
  const publish = (next: LiveSnapshotLike) => act(() => { current = next; for (const cb of subs) cb(); });
  return { session, publish, followers: () => subs.size };
}

describe("words", () => {
  it("writes a clock that rounds elapsed time down and a countdown up", () => {
    expect(liveClock(0)).toBe("0:00");
    expect(liveClock(7_900)).toBe("0:07");
    expect(liveClock(4 * MIN + 5_000)).toBe("4:05");
    expect(liveClock(62 * MIN + 3_000)).toBe("1:02:03");
    expect(liveClock(100, "up")).toBe("0:01");
    expect(liveClock(0, "up")).toBe("0:00");
    expect(liveClock(-5_000)).toBe("0:00");
    expect(liveClock(Number.NaN)).toBe("0:00");
  });

  it("says a length of time in words", () => {
    expect(liveSpan(20_000)).toBe("under a minute");
    expect(liveSpan(MIN)).toBe("1 minute");
    expect(liveSpan(23 * MIN + 59_000)).toBe("23 minutes");
    expect(liveSpan(60 * MIN)).toBe("1 hr");
    expect(liveSpan(65 * MIN)).toBe("1 hr 5 min");
    expect(liveSpan(-1)).toBe("under a minute");
  });

  it("gives every refusal its own sentence, and an unknown one a plain failure", () => {
    const known = ["read_only", "invalid", "not_live", "already_live", "not_host", "host_here", "not_here"].map(liveRefusalText);
    expect(new Set(known).size).toBe(known.length);
    expect(liveRefusalText("failed")).toBe(liveRefusalText("something new"));
    expect(known).not.toContain(liveRefusalText("failed"));
  });

  it("says who has a hand up", () => {
    expect(liveHandsText([])).toBe("");
    expect(liveHandsText([amy])).toBe("Amy has a hand up");
    expect(liveHandsText([me])).toBe("You have a hand up");
    expect(liveHandsText([amy, me])).toBe("Amy and You have hands up");
    expect(liveHandsText([amy, nova, me])).toBe("3 hands up: Amy, Nova, You");
  });
});

describe("LiveBar", () => {
  it("draws nothing while no session is running, and nothing for an ended one unless asked", () => {
    const idle = fake(snap({ state: null, phase: "idle" }));
    mount(<LiveBar session={idle.session} />);
    expect(root.querySelector(".live-bar")).toBeNull();

    const ended = fake(snap({ state: { ...running, endedAt: T0 + 23 * MIN }, phase: "ended" }));
    mount(<LiveBar session={ended.session} />);
    expect(root.querySelector(".live-bar")).toBeNull();
    mount(<LiveBar session={ended.session} showEnded />);
    expect(required(root.querySelector(".live-bar")).getAttribute("data-phase")).toBe("ended");
    expect(text()).toContain("Offsite ideas");
    expect(text()).toContain("Ended · ran 23 minutes");
    expect(root.querySelector("button")).toBeNull();
  });

  it("says what is running, for how long and who hosts, with the app's word for the kind", () => {
    const s = fake(snap());
    mount(<LiveBar session={s.session} now={T0 + 4 * MIN + 5_000} kindLabels={{ brainstorm: "Brainstorm" }} />);
    const bar = required(root.querySelector(".live-bar"));
    expect(bar.getAttribute("aria-label")).toBe("Live session: Offsite ideas");
    expect(text()).toContain("Live");
    expect(text()).toContain("Brainstorm · 4:05");
    expect(text()).toContain("Hosted by Nova");
    expect(required(root.querySelector('[role="timer"]')).getAttribute("aria-label")).toBe("Running for 4 minutes");
  });

  it("shows a kind it has no word for as written", () => {
    const s = fake(snap());
    mount(<LiveBar session={s.session} now={T0} />);
    expect(text()).toContain("brainstorm · 0:00");
  });

  it("lets anyone raise and lower a hand and react, and keeps host controls from a guest", () => {
    const s = fake(snap());
    mount(<LiveBar session={s.session} now={T0} />);
    const hand = required(button("Raise hand"));
    expect(hand.getAttribute("aria-pressed")).toBe("false");
    click(hand);
    expect(s.session.raiseHand).toHaveBeenLastCalledWith(true);

    s.publish(snap({ me: { id: "rico", name: "Rico", hand: true, host: false }, hands: [{ ...me, hand: T0 }] }));
    expect(required(button("Raise hand")).getAttribute("aria-pressed")).toBe("true");
    click(button("Raise hand"));
    expect(s.session.raiseHand).toHaveBeenLastCalledWith(false);

    for (const kind of Object.keys(LIVE_REACTION_MARKS) as (keyof typeof LIVE_REACTION_MARKS)[]) {
      click(button("React"));
      click(reactions().find((i) => i.textContent?.endsWith(LIVE_REACTION_MARKS[kind].label)));
      expect(s.session.react).toHaveBeenLastCalledWith(kind);
      expect(reactions()).toEqual([]);
    }
    expect(button("Timer")).toBeUndefined();
    expect(button("End")).toBeUndefined();
    expect(root.querySelector('[aria-label="Host controls"]')).toBeNull();
  });

  it("stays inside the Simple First budget: a guest sees two controls, a host four", () => {
    const controls = () => [...root.querySelectorAll<HTMLButtonElement>(".live-bar button")].map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim());
    const guest = fake(snap());
    mount(<LiveBar session={guest.session} now={T0} />);
    expect(controls()).toEqual(["Raise hand", "React"]);
    const host = fake(hosting());
    mount(<LiveBar session={host.session} now={T0} />);
    expect(controls()).toEqual(["Raise hand", "React", "Timer", "End"]);
  });

  it("keeps the five reactions in a menu, each by its name, and wears the last one sent", () => {
    const s = fake(snap());
    mount(<LiveBar session={s.session} now={T0} />);
    const open = required(button("React"));
    expect(open.getAttribute("aria-haspopup")).toBe("menu");
    expect(open.getAttribute("aria-expanded")).toBe("false");
    expect(open.textContent).toContain(LIVE_REACTION_MARKS.agree.glyph);
    click(open);
    expect(open.getAttribute("aria-expanded")).toBe("true");
    expect(required(document.querySelector('[role="menu"]')).getAttribute("aria-label")).toBe("Reactions");
    // The picture is decoration: a screen reader hears the name alone.
    const spoken = (el: HTMLElement) => { const c = el.cloneNode(true) as HTMLElement; for (const h of c.querySelectorAll('[aria-hidden="true"]')) h.remove(); return c.textContent; };
    const names = reactions().map(spoken);
    expect(names).toEqual(Object.values(LIVE_REACTION_MARKS).map((m) => m.label));
    for (const item of reactions()) expect(required(item.querySelector('[aria-hidden="true"]')).textContent).toMatch(/ $/u);
    click(reactions().find((i) => i.textContent?.endsWith("Love")));
    expect(s.session.react).toHaveBeenLastCalledWith("love");
    expect(required(button("React")).textContent).toContain(LIVE_REACTION_MARKS.love.glyph);
    expect(required(button("React")).getAttribute("aria-expanded")).toBe("false");
  });

  it("opens the reactions from the keyboard and gives focus back to React on Escape", () => {
    const s = fake(snap());
    mount(<LiveBar session={s.session} now={T0} />);
    const open = required(button("React"));
    act(() => { open.focus(); open.click(); });
    expect(document.activeElement).toBe(reactions()[0]);
    act(() => { required(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(reactions()[1]);
    act(() => { required(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(reactions()).toEqual([]);
    expect(document.activeElement).toBe(button("React"));
    expect(s.session.react).not.toHaveBeenCalled();
  });

  it("closes the reactions when the session ends", () => {
    const s = fake(snap());
    mount(<LiveBar session={s.session} now={T0} />);
    click(button("React"));
    expect(reactions()).toHaveLength(5);
    s.publish(snap({ state: { ...running, endedAt: T0 + MIN }, phase: "ended" }));
    expect(reactions()).toEqual([]);
  });

  it("counts raised hands in words, and opens the people list when the app has one", () => {
    const hands = [{ ...amy, hand: T0 }, { ...nova, hand: T0 + 1 }];
    const s = fake(snap({ hands }));
    mount(<LiveBar session={s.session} now={T0} />);
    const mark = required(root.querySelector(".live-hands"));
    expect(mark.getAttribute("aria-label")).toBe("Amy and Nova have hands up");
    expect(mark.tagName).toBe("SPAN");

    const onPeople = vi.fn();
    mount(<LiveBar session={s.session} now={T0} onPeople={onPeople} />);
    click(button("Amy and Nova have hands up. Show people"));
    expect(onPeople).toHaveBeenCalledTimes(1);
  });

  it("names each passing reaction and who sent it", () => {
    const s = fake(snap({ bursts: [
      { key: "a", kind: "applause", id: "nova", name: "Nova", hue: 0, me: false },
      { key: "b", kind: "love", id: "rico", name: "Rico", hue: null, me: true },
    ] }));
    mount(<LiveBar session={s.session} now={T0} />);
    const items = [...root.querySelectorAll(".live-burst")];
    expect(items.map((li) => li.textContent)).toEqual(["👏Nova: Applause", "❤️You: Love"]);
    expect(required(items[0]).getAttribute("data-peer-hue")).toBe("0");
    expect(required(items[1]).hasAttribute("data-peer-hue")).toBe(false);
  });

  it("counts a countdown down and says when time is up", () => {
    const timed = (over: Partial<LiveSnapshotLike> = {}) => snap({ state: { ...running, timer: { label: "Round 1", startedAt: T0, endsAt: T0 + 3 * MIN } }, ...over });
    const s = fake(timed());
    mount(<LiveBar session={s.session} now={T0 + MIN + 500} />);
    const timer = () => required(root.querySelector(".live-timer"));
    expect(timer().getAttribute("aria-label")).toBe("Round 1: 2:00 left");
    expect(timer().hasAttribute("data-done")).toBe(false);
    expect(required(root.querySelector('[role="status"]')).textContent).toBe("");

    mount(<LiveBar session={s.session} now={T0 + 3 * MIN} />);
    expect(timer().getAttribute("aria-label")).toBe("Round 1: time is up");
    expect(timer().getAttribute("data-done")).toBe("true");
    expect(timer().textContent).toContain("Time is up");
    expect(required(root.querySelector('[role="status"]')).textContent).toBe("Time is up");
  });

  it("never shows more time left than the countdown was set for", () => {
    const s = fake(snap({ state: { ...running, timer: { label: "", startedAt: T0, endsAt: T0 + 5 * MIN } } }));
    mount(<LiveBar session={s.session} now={T0 - 400} />);
    expect(required(root.querySelector(".live-timer")).getAttribute("aria-label")).toBe("Timer: 5:00 left");
  });

  it("calls a countdown without a label Timer", () => {
    const s = fake(snap({ state: { ...running, timer: { label: " ", startedAt: T0, endsAt: T0 + MIN } } }));
    mount(<LiveBar session={s.session} now={T0} />);
    expect(required(root.querySelector(".live-timer")).getAttribute("aria-label")).toBe("Timer: 1:00 left");
  });

  it("keeps its own clock when it is not given the time", () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0 + 5_000);
    const s = fake(snap());
    mount(<LiveBar session={s.session} />);
    expect(text()).toContain("0:05");
    act(() => { vi.advanceTimersByTime(3_000); });
    expect(text()).toContain("0:08");
  });

  it("lets the host set and clear a countdown from a menu", async () => {
    const s = fake(hosting());
    mount(<LiveBar session={s.session} now={T0} timers={[2, 1]} />);
    expect(text()).toContain("You are hosting");
    const timer = required(button("Timer"));
    expect(timer.getAttribute("aria-haspopup")).toBe("menu");
    click(timer);
    const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(items().map((i) => i.textContent)).toEqual(["2 minutes", "1 minute"]);
    click(items()[0]);
    await settle();
    expect(s.session.setTimer).toHaveBeenCalledWith(2);
    expect(items()).toEqual([]);

    s.publish(hosting({ state: { ...running, host: { id: "rico", name: "Rico" }, timer: { label: "", startedAt: T0, endsAt: T0 + 2 * MIN } } }));
    click(button("Timer"));
    click(items().find((i) => i.textContent === "Clear the countdown"));
    await settle();
    expect(s.session.clearTimer).toHaveBeenCalledTimes(1);
  });

  it("ends the session only after the host confirms", async () => {
    const s = fake(hosting());
    mount(<LiveBar session={s.session} now={T0} />);
    click(button("End"));
    expect(text()).toContain("End for everyone?");
    expect(s.session.end).not.toHaveBeenCalled();
    click(button("Keep going"));
    expect(button("End")).toBeDefined();
    expect(s.session.end).not.toHaveBeenCalled();

    click(button("End"));
    click(button("End session"));
    await settle();
    expect(s.session.end).toHaveBeenCalledTimes(1);
  });

  it("says why a host action was refused, and clears it once one goes through", async () => {
    const s = fake(hosting(), { ok: false, reason: "not_host" });
    mount(<LiveBar session={s.session} now={T0} />);
    click(button("End"));
    click(button("End session"));
    await settle();
    expect(required(root.querySelector('[role="alert"]')).textContent).toBe(liveRefusalText("not_host"));

    s.session.end.mockResolvedValueOnce({ ok: true });
    click(button("End"));
    click(button("End session"));
    await settle();
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it("reads a thrown action as a plain failure", async () => {
    const s = fake(hosting());
    s.session.end.mockRejectedValueOnce(new Error("offline"));
    mount(<LiveBar session={s.session} now={T0} />);
    click(button("End"));
    click(button("End session"));
    await settle();
    expect(required(root.querySelector('[role="alert"]')).textContent).toBe(liveRefusalText("failed"));
  });

  it("offers the host's seat when the host has left", async () => {
    const s = fake(snap({ hostHere: false, canTakeOver: true, people: [me, amy] }));
    mount(<LiveBar session={s.session} now={T0} />);
    expect(text()).toContain("The host has left");
    click(button("Take over as host"));
    await settle();
    expect(s.session.takeOver).toHaveBeenCalledTimes(1);

    s.publish(snap({ hostHere: false, canTakeOver: false, people: [me, amy] }));
    expect(button("Take over as host")).toBeUndefined();
  });

  it("tells the host when a hand goes up, and nobody else", () => {
    const up = { ...amy, hand: T0 + 1 };
    const host = fake(hosting());
    mount(<LiveBar session={host.session} now={T0} />);
    const status = () => required(root.querySelector('[role="status"]')).textContent;
    expect(status()).toBe("");
    host.publish(hosting({ hands: [up] }));
    expect(status()).toBe("Amy raised a hand");
    host.publish(hosting({ hands: [] }));
    expect(status()).toBe("");

    const guest = fake(snap());
    mount(<LiveBar session={guest.session} now={T0} />);
    guest.publish(snap({ hands: [up] }));
    expect(status()).toBe("");
  });

  it("closes a half-made choice when the host's seat goes to someone else", () => {
    const s = fake(hosting());
    mount(<LiveBar session={s.session} now={T0} />);
    click(button("End"));
    s.publish(snap());
    expect(text()).not.toContain("End for everyone?");
    s.publish(hosting());
    expect(button("End")).toBeDefined();
    expect(text()).not.toContain("End for everyone?");
  });
});

describe("LivePeople", () => {
  it("lists everyone in the session's order with what each is doing, in words", () => {
    const s = fake(snap({ people: [nova, { ...amy, hand: T0, reaction: "agree", focus: "idea-1" }, me] }));
    mount(<LivePeople session={s.session} focusLabel={(id) => (id === "idea-1" ? "Quiet week" : null)} />);
    const list = required(root.querySelector(".live-people"));
    expect(list.getAttribute("aria-label")).toBe("People in this session");
    const rows = [...list.querySelectorAll(":scope > li")];
    expect(rows.map((li) => required(li.querySelector(".live-person-name")).textContent)).toEqual(["Nova", "Amy", "Rico (you)"]);
    expect(required(rows[0]).textContent).toContain("Host");
    expect(required(rows[1]).textContent).toContain("Hand up");
    expect(required(rows[1]).textContent).toContain("Looking at Quiet week");
    expect(required(required(rows[1]).querySelector('[role="img"]')).getAttribute("aria-label")).toBe("Agree");
    expect(required(rows[2]).getAttribute("data-me")).toBe("true");
    expect(required(rows[2]).querySelector(".peer-glyph")).toBeNull();
    expect(required(required(rows[0]).querySelector(".peer-chip")).getAttribute("data-peer-hue")).toBe("0");
    expect(root.querySelector("button")).toBeNull();
  });

  it("gives a person who arrives without a name one to be read by", () => {
    const s = fake(hosting({ people: [{ ...me, name: "", host: true }, { ...amy, name: "  " }] }));
    mount(<LivePeople session={s.session} />);
    const rows = [...root.querySelectorAll(".live-people > li")];
    expect(rows.map((li) => required(li.querySelector(".live-person-name")).textContent)).toEqual(["You", "Someone"]);
    expect(required(required(rows[0]).querySelector(".peer-chip")).textContent).not.toBe("");
    expect(required(root.querySelector("button")).getAttribute("aria-label")).toBe("Make Someone the host");
  });

  it("names the list plainly outside a session and says nothing about a focus it has no word for", () => {
    const s = fake(snap({ state: null, phase: "idle", people: [{ ...amy, focus: "gone" }, me] }));
    mount(<LivePeople session={s.session} focusLabel={() => null} />);
    expect(required(root.querySelector(".live-people")).getAttribute("aria-label")).toBe("People here");
    expect(text()).not.toContain("Looking at");
  });

  it("lets the host hand the session to someone else, and says when that is refused", async () => {
    const s = fake(hosting());
    mount(<LivePeople session={s.session} />);
    expect(button("Make Rico the host")).toBeUndefined();
    click(button("Make Amy the host"));
    await settle();
    expect(s.session.passHost).toHaveBeenCalledWith("amy");
    expect(root.querySelector('[role="alert"]')).toBeNull();

    s.session.passHost.mockResolvedValueOnce({ ok: false, reason: "not_here" });
    click(button("Make Nova the host"));
    await settle();
    expect(required(root.querySelector('[role="alert"]')).textContent).toBe(liveRefusalText("not_here"));
  });
});

describe("useLiveSession", () => {
  function Probe({ session }: { session: LiveSessionLike | null }) {
    const s = useLiveSession(session);
    return <p>{s ? `${s.phase}:${s.people.length}` : "none"}</p>;
  }

  it("follows the session it is given and lets go of the one it had", () => {
    const a = fake(snap());
    const b = fake(snap({ state: null, phase: "idle", people: [me] }));
    mount(<Probe session={null} />);
    expect(text()).toBe("none");

    mount(<Probe session={a.session} />);
    expect(text()).toBe("live:3");
    expect(a.followers()).toBe(1);
    a.publish(snap({ people: [nova, me] }));
    expect(text()).toBe("live:2");

    mount(<Probe session={b.session} />);
    expect(text()).toBe("idle:1");
    expect(a.followers()).toBe(0);
    expect(b.followers()).toBe(1);

    mount(<Probe session={null} />);
    expect(b.followers()).toBe(0);
  });
});

describe("useLiveNow while the frame is parked", () => {
  // The shell keeps the frame alive off screen: it says `visible: false`, but `document.hidden` stays false.
  it("draws no tick while hidden and catches up to the real time at once when shown", async () => {
    vi.useFakeTimers({ now: T0 });
    let renders = 0;
    let drawn = 0;
    function Clock() { drawn = useLiveNow(true); renders++; return null; }
    try {
      mount(<Clock />);
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      expect(drawn).toBe(T0 + 10_000);
      renders = 0;
      await act(async () => { applyFrameHidden(true); });
      expect(document.hidden).toBe(false);
      for (let s = 0; s < 600; s++) await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
      expect(renders).toBe(0); // was 600: one per second for ten minutes
      expect(vi.getTimerCount()).toBe(0);
      await act(async () => { applyFrameHidden(false); });
      expect(drawn).toBe(T0 + 10_000 + 10 * MIN);
      expect(renders).toBe(1);
      for (let s = 0; s < 3; s++) await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
      expect(renders).toBe(4);
    } finally { applyFrameHidden(false); }
  });
  it("starts paused when the frame is already hidden, and stops its timer when unmounted", async () => {
    vi.useFakeTimers({ now: T0 });
    let renders = 0;
    function Clock() { useLiveNow(true); renders++; return null; }
    try {
      applyFrameHidden(true);
      mount(<Clock />);
      for (let s = 0; s < 60; s++) await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
      expect(renders).toBe(1);
      await act(async () => { applyFrameHidden(false); });
      expect(vi.getTimerCount()).toBe(1);
      mount(null);
      expect(vi.getTimerCount()).toBe(0);
    } finally { applyFrameHidden(false); }
  });
});
