/** @vitest-environment happy-dom */
// The phone page keeps to what a person would press: few actions first, no empty cards, times that are still to come said by the clock.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { categorizeActions, forPeople, isFeedAction, needsId } from "../src/model";
import type { RemoteActionSchema, RemoteAppDescriptor } from "../src/protocol";
import { ActionsList, FIRST_ACTIONS, FocusedApp, rowTime, widgetLine } from "../src/ui/Deck";
import { FollowToggle, Scrubber } from "../src/ui/TouchBar";
import type { RemoteCtl } from "../src/ui/state";
import { app, snapshot } from "./fixtures";

const action = (id: string, title: string, required: string[] = [], over: Partial<RemoteActionSchema> = {}): RemoteActionSchema =>
  ({ id, title, sideEffect: "local", handler: "worker", input: { type: "object", properties: Object.fromEntries(required.map((k) => [k, { type: "string" }])), required }, ...over });
const SCHEDULE = app({
  id: "dev.mini.schedule", name: "Schedule",
  actions: [
    action("schedule.live.v1", "Live sessions coming up", [], { sideEffect: "none" }), action("schedule.reminder.tick.v1", "Check for events about to start"), action("schedule.undo.v1", "Take back an event", ["id", "version"]),
    action("schedule.create.v1", "Add an event", ["title", "date", "time"]), action("schedule.type.v1", "Add an event from one line", ["line"]), action("schedule.sync.v1", "Refresh event reminders"),
    ...Array.from({ length: 8 }, (_, i) => action(`schedule.more${i}.v1`, `More ${i}`)),
  ],
  widgets: [{ id: "next", title: "Up next", action: "schedule.widget.next.v1", refreshSec: 60 }],
});

const roots: HTMLElement[] = [];
afterEach(() => { for (const r of roots.splice(0)) { render(null, r); r.remove(); } });
function ctlFor(a: RemoteAppDescriptor, over: Record<string, unknown> = {}): RemoteCtl {
  return { via: "direct", snapshot: snapshot({ apps: [a] }), target: { app: a, following: true, source: "host" }, layout: categorizeActions(a), feedback: {}, visible: true, settings: {}, isPinned: () => false, togglePin: vi.fn(), haptic: vi.fn(), focusOn: vi.fn(),
    source: { send: async () => ({ ok: true, output: { kind: "empty", empty: { text: "No pinned notes yet." } } }) }, ...over } as unknown as RemoteCtl;
}
async function show(ui: preact.ComponentChild): Promise<HTMLElement> {
  const root = document.createElement("div");
  document.body.append(root); roots.push(root);
  await act(async () => { render(ui, root); await new Promise((r) => setTimeout(r, 10)); });
  return root;
}
const titles = (root: HTMLElement) => [...root.querySelectorAll(".act-text strong")].map((x) => x.textContent);

describe("the actions on a phone", () => {
  it("are those a person would press; reading, ids only an app knows and what the clock runs come after", () => {
    expect(needsId({ input: { required: ["taskId"] } })).toBe(true);
    expect(needsId({ input: { required: ["title", "video"] } })).toBe(false);
    expect(isFeedAction(SCHEDULE, SCHEDULE.actions[1]!)).toBe(true);
    const first = forPeople(categorizeActions(SCHEDULE)).map((a) => a.title);
    expect(first).toContain("Add an event");
    for (const no of ["Live sessions coming up", "Check for events about to start", "Take back an event"]) expect(first).not.toContain(no);
  });
  it("are a few, with all of them one press away and then a search", async () => {
    const root = await show(<ActionsList ctl={ctlFor(SCHEDULE)} />);
    expect(titles(root)).toHaveLength(FIRST_ACTIONS);
    expect(root.querySelector("input")).toBeNull();
    const all = [...root.querySelectorAll("button")].find((b) => b.textContent === "Show all 13 actions")!;
    await act(async () => all.click());
    expect(titles(root)).toHaveLength(13);
    expect(root.querySelector("input")).not.toBeNull();
  });
  it("stay the whole list on the computer itself", async () => {
    expect(titles(await show(<ActionsList ctl={ctlFor(SCHEDULE, { via: "mini" })} />))).toHaveLength(13);
  });
});

describe("the app's card on a phone", () => {
  it("is not there while it has nothing to say, and is on the computer", async () => {
    expect((await show(<FocusedApp ctl={ctlFor(SCHEDULE)} />)).querySelector(".widget")).toBeNull();
    expect((await show(<FocusedApp ctl={ctlFor(SCHEDULE, { via: "mini" })} />)).querySelector(".widget")?.textContent).toContain("No pinned notes yet.");
  });
  it("says a list's figure with its unit, and a time to come by the clock", () => {
    expect(widgetLine({ kind: "timeline", value: 25, subtitle: "min to go" })).toBe("25 min to go");
    expect(widgetLine({ kind: "metric", value: 25, subtitle: "This week" })).toBe("This week");
    expect(widgetLine(undefined)).toBe("");
    const now = new Date(2026, 11, 24, 16, 0).getTime();
    expect(rowTime(new Date(2026, 11, 24, 17, 30).getTime(), now)).toMatch(/^(5:30 PM|17:30)$/);
    expect(rowTime(new Date(2026, 11, 25, 9, 0).getTime(), now)).toMatch(/^Fri, /);
    expect(rowTime(now - 10_000, now)).toBe("Just now");
  });
});

describe("the bar at the foot", () => {
  it("gives its room to what can be pressed: Follow is a mark with its words for a screen reader, and the open view is not said twice", async () => {
    const ctl = ctlFor(SCHEDULE, { snapshot: snapshot({ apps: [SCHEDULE] }, { openViews: [{ id: "v", appId: SCHEDULE.id, viewId: "main", slot: "pane", title: "Schedule", subtitle: "Home", focused: true }] }) });
    const follow = (await show(<FollowToggle ctl={ctl} mark />)).querySelector("button")!;
    expect(follow.textContent).toBe("");
    expect(follow.getAttribute("aria-label")).toContain("Following the active app");
    const bar = await show(<Scrubber ctl={ctl} app={SCHEDULE} phone />);
    expect(bar.textContent).not.toContain("Home");
    expect(bar.textContent).not.toContain("Take back an event");
    expect((await show(<Scrubber ctl={ctl} app={SCHEDULE} />)).textContent).toContain("Home");
  });
});
