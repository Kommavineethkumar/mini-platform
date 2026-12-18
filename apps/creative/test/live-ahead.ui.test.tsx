// @vitest-environment happy-dom
// Live sessions from the Schedule (Labs, LiveTickets.tsx): the tickets on the list and the "starting now" bar.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({ opened: [] as unknown[] }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<typeof import("@mini/sdk")>()),
  mini: { settings: {}, on: () => () => {}, ui: { openView: (o: unknown) => { fx.opened.push(o); } } },
}));

import { LiveTickets, StartingNow, type LiveAheadState } from "../src/LiveTickets";
import { MINUTE, readAhead, TOLD_KEY, type Answer, type Answers } from "../src/liveAhead";

const T0 = new Date(2026, 11, 18, 14, 0).getTime();
const me = { id: "me1", name: "Vee" };
const aheads = readAhead({ sessions: [{
  params: { session: "ev1", title: "Build-along: Expense Snap", kind: "build", starts: T0, ends: T0 + 60 * MINUTE },
  eventId: "ev1", host: { id: "u1", name: "Tomás" }, invited: ["me1"], repeating: false,
}] });

function state(now: number, mine?: Answer): LiveAheadState & { answered: Answer[] } {
  const answered: Answer[] = [];
  const answers: Answers = { in: mine === "in" ? [me] : [{ id: "u2", name: "Ana" }], maybe: [], out: [], ...(mine ? { mine } : {}) };
  return { on: true, aheads, reach: "ok", me, now, readOnly: false, answersOf: () => answers, answer: async (_a, ans) => { answered.push(ans); }, answered };
}

let host: HTMLElement;
beforeEach(() => { host = document.createElement("div"); host.className = "creative-app"; document.body.append(host); fx.opened = []; localStorage.clear(); });
afterEach(() => { render(null, host); host.remove(); });
const press = async (el: Element | null | undefined) => { await act(async () => { (el as HTMLElement).click(); }); };
const byText = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(text));

describe("the tickets", () => {
  it("shows a planned session with its host, who is in, the invitation and a one-press answer", async () => {
    const st = state(T0 - 3 * 60 * MINUTE);
    act(() => render(<LiveTickets st={st} onGo={() => {}} listedNow={new Set()} canPlan />, host));
    const t = host.querySelector(".ticket") as HTMLElement;
    expect(t.getAttribute("data-warmth")).toBe("today");
    expect(t.textContent).toContain("Build-along: Expense Snap");
    expect(t.textContent).toContain("Tomás hosts");
    expect(t.textContent).toContain("Ana is in");
    expect(t.textContent).toContain("You're invited");
    await press(byText("I'm in"));
    expect(st.answered).toEqual(["in"]);
  });

  it("says you're in once you are, punching the stub only when you just said so", () => {
    act(() => render(<LiveTickets st={state(T0 - 3 * 60 * MINUTE, "in")} onGo={() => {}} listedNow={new Set()} canPlan />, host));
    expect(host.querySelector(".ticket-mine")?.textContent).toContain("You're in");
    expect(host.querySelector(".ticket-hole")).not.toBeNull();
    expect(host.querySelector(".ticket-hole.punch")).toBeNull();
    expect(byText("Change")).toBeDefined();
  });

  it("burns a fuse within the hour and lights at the start with Go in", async () => {
    act(() => render(<LiveTickets st={state(T0 - 30 * MINUTE)} onGo={() => {}} listedNow={new Set()} canPlan />, host));
    expect(host.querySelector(".ticket-fuse")).not.toBeNull();
    expect((host.querySelector(".ticket") as HTMLElement).style.getPropertyValue("--fuse")).toBe("0.500");
    const onGo = vi.fn();
    act(() => render(<LiveTickets st={state(T0 + MINUTE)} onGo={onGo} listedNow={new Set()} canPlan />, host));
    expect(host.querySelector(".ticket")?.getAttribute("data-warmth")).toBe("now");
    await press(byText("Go in"));
    expect(onGo).toHaveBeenCalledWith(aheads[0]);
  });

  it("announces last-known previews without replacing a focused Go in button", async () => {
    const st = state(T0 + MINUTE);
    const view = () => <LiveTickets st={st} onGo={() => {}} listedNow={new Set()} canPlan />;
    act(() => render(view(), host));
    const go = byText("Go in");
    go?.focus();
    expect(host.textContent).not.toContain("last successful read");

    st.reach = "stale";
    act(() => render(view(), host));
    expect(host.querySelector('[role="status"]')?.textContent).toBe("Couldn’t refresh Schedule. These previews are from the last successful read.");
    expect(document.activeElement).toBe(go);
    expect(go?.disabled).toBe(false);

    st.reach = "ok";
    st.aheads = [];
    act(() => render(view(), host));
    expect(host.textContent).not.toContain("last successful read");
    expect(host.querySelector(".live-ahead-empty")?.textContent).toContain("No live sessions planned");
  });

  it("opens Schedule's form to plan one, and says so when nothing is planned", async () => {
    act(() => render(<LiveTickets st={{ ...state(T0), aheads: [] }} onGo={() => {}} listedNow={new Set()} canPlan />, host));
    expect(host.querySelector(".live-ahead-empty")?.textContent).toContain("No live sessions planned");
    await press(byText("Plan a live session"));
    expect(fx.opened).toEqual([{ app: "dev.mini.schedule", view: "main", params: { plan: { kind: "brainstorm", title: "" } } }]);
  });
});

describe("the starting-now bar", () => {
  it("comes when a session you are expected at starts, takes you in, and is not told twice", async () => {
    const onGo = vi.fn();
    act(() => render(<StartingNow st={state(T0 + MINUTE)} onGo={onGo} />, host));
    const bar = host.querySelector(".starting-now") as HTMLElement;
    expect(bar.getAttribute("data-kind")).toBe("start");
    expect(bar.textContent).toContain("Build-along: Expense Snap is starting");
    expect(bar.textContent).toContain("Tomás hosts · 1 other is in");
    await press(byText("Go in"));
    expect(onGo).toHaveBeenCalledTimes(1);
    expect(host.querySelector(".starting-now")).toBeNull();
    expect(localStorage.getItem(TOLD_KEY)).toContain("start:ev1");
  });

  it("gives a quiet note five minutes before, and stays away from the session you are in", () => {
    act(() => render(<StartingNow st={state(T0 - 4 * MINUTE)} onGo={() => {}} />, host));
    expect(host.querySelector(".starting-now")?.getAttribute("data-kind")).toBe("remind");
    act(() => render(<StartingNow st={state(T0 + MINUTE)} inSession="ev1" onGo={() => {}} />, host));
    expect(host.querySelector(".starting-now")).toBeNull();
  });

  it("turns the reminder into the start in place, one bar rather than a second one dropping in", () => {
    act(() => render(<StartingNow st={state(T0 - 4 * MINUTE)} onGo={() => {}} />, host));
    const bar = host.querySelector(".starting-now");
    expect(bar?.classList.contains("turned")).toBe(false);
    act(() => render(<StartingNow st={state(T0 + MINUTE)} onGo={() => {}} />, host));
    expect(host.querySelectorAll(".starting-now")).toHaveLength(1);
    expect(host.querySelector(".starting-now")).toBe(bar);
    expect(bar?.getAttribute("data-kind")).toBe("start");
    expect(bar?.classList.contains("turned")).toBe(true);
  });

  it("slides a dismissed bar away before it is told, and tells it even with no animation to wait for", () => {
    vi.useFakeTimers();
    try {
      act(() => render(<StartingNow st={state(T0 - 4 * MINUTE)} onGo={() => {}} />, host));
      act(() => { (host.querySelector('button[aria-label="Dismiss"]') as HTMLElement).click(); });
      expect(host.querySelector(".starting-now")?.classList.contains("leaving")).toBe(true);
      expect(localStorage.getItem(TOLD_KEY)).toBeNull();
      act(() => { vi.advanceTimersByTime(500); });
      expect(host.querySelector(".starting-now")).toBeNull();
      expect(localStorage.getItem(TOLD_KEY)).toContain("remind:ev1");
    } finally { vi.useRealTimers(); }
  });

  it("brings the tickets in one after another", () => {
    const more = readAhead({ sessions: [0, 1, 2].map((n) => ({
      params: { session: `ev${n}`, title: `Session ${n}`, kind: "brainstorm", starts: T0 + (n + 1) * 86_400_000, ends: T0 + (n + 1) * 86_400_000 + 60 * MINUTE },
      eventId: `ev${n}`, host: { id: "u1", name: "Tomás" }, invited: [], repeating: false,
    })) });
    act(() => render(<LiveTickets st={{ ...state(T0 - 3 * 60 * MINUTE), aheads: more }} onGo={() => {}} listedNow={new Set()} canPlan />, host));
    expect([...host.querySelectorAll<HTMLElement>(".ticket")].map((t) => t.style.getPropertyValue("--i"))).toEqual(["0", "1", "2"]);
  });
});
