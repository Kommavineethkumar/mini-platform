// @vitest-environment happy-dom
// Build-alongs (Labs) on the screen: off by default the session offers none; on, whoever runs the session sets one up from
// More, followers tick steps off at their own pace, write their try privately and show it, and catch up when behind.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ALONG_ID, alongMeId, alongShowId, moveTo, newAlong, stepsFrom } from "../src/along";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({ room: undefined as unknown, settings: {} as Record<string, unknown> }));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      get settings() { return fx.settings; },
      on: () => () => {},
      ui: { setTitle: () => {} },
    },
    liveSession: () => ({
      snapshot: () => ({
        state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false },
        hostHere: false, canStart: true, canControl: false, canTakeOver: false,
      }),
      subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
    }),
  };
});

const rico = { id: "me", name: "Rico" };
const tomas = { id: "t", name: "Tomás" };
type Row = { id: string; value: unknown };

function fakeRoom(list: Row[]) {
  const status: CollabStatus = "live";
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: rico }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [{ id: "t", name: "Tomás", role: "editor", hue: 2 }], setPresence: vi.fn(), arrange: async () => {},
    subscribe: () => () => {},
    get: (id: string) => list.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); localStorage.clear(); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  fx.settings = {};
  vi.restoreAllMocks();
});
const items = () => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const buttons = (scope: ParentNode = root) => [...scope.querySelectorAll<HTMLButtonElement>("button")];
const press = (text: string, scope: ParentNode = root) => act(() => { buttons(scope).find((b) => b.textContent?.trim() === text)?.click(); });

async function open(settings: Record<string, unknown>, list: Row[], kind = "build") {
  fx.settings = settings;
  fx.room = fakeRoom(list);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Hack day", kind: kind as "build" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return fx.room as ReturnType<typeof fakeRoom>;
}
const openMore = () => act(() => { root.querySelector<HTMLElement>('button[aria-label="More"]')?.click(); });

const steps = stepsFrom("Sketch the page\nAdd an email field — one field only\nAdd a Join button");
const hosted = (step: number) => moveTo(newAlong("Sign-up page", steps, tomas, 10), step, 20);

describe("build-alongs", () => {
  it("are off by default: no menu row and no panel, even with a build-along in the room", async () => {
    await open({}, [{ id: ALONG_ID, value: hosted(0) }]);
    expect(root.querySelector(".along")).toBeNull();
    await openMore();
    expect(items().some((i) => i.textContent?.includes("build-along"))).toBe(false);
  });

  it("let whoever runs the session start one from More, with the To build cards as steps", async () => {
    const room = await open({ labsBuildAlong: true }, [
      { id: "c1", value: { t: "card", text: "Sketch the page", lane: "todo", by: rico, at: 1 } },
      { id: "c2", value: { t: "card", text: "Add a button", lane: "todo", by: rico, at: 2 } },
    ]);
    await openMore();
    await act(() => { items().find((i) => i.textContent?.includes("Run a build-along"))?.click(); });
    const dialog = document.body.querySelector<HTMLElement>(".mini-dialog");
    expect(dialog?.textContent).toContain("Run a build-along");
    await press("Use the 2 cards in To build", document.body);
    await press("Start with 2 steps", document.body);
    expect(room.update).toHaveBeenCalledWith(ALONG_ID, expect.objectContaining({ t: "along", steps: [{ text: "Sketch the page" }, { text: "Add a button" }], step: 0, by: rico }));
  });

  it("show a follower the step, and mark it done at their own pace", async () => {
    const room = await open({ labsBuildAlong: true }, [{ id: ALONG_ID, value: hosted(1) }, { id: alongMeId("me"), value: { t: "alongme", done: 1, stuck: null, by: rico, at: 5 } }]);
    const panel = root.querySelector(".along");
    expect(panel?.textContent).toContain("Tomás hosts");
    expect(panel?.querySelector(".along-step-text")?.textContent).toBe("Add an email field");
    expect(panel?.querySelector(".along-tip")?.textContent).toBe("one field only");
    expect(panel?.querySelectorAll(".along-stone")).toHaveLength(3);
    await press("I've done this step");
    expect(room.update).toHaveBeenCalledWith(alongMeId("me"), expect.objectContaining({ t: "alongme", done: 2, stuck: null, by: rico }));
  });

  it("keep a try on this device until it is shown to the room", async () => {
    const room = await open({ labsBuildAlong: true }, [{ id: ALONG_ID, value: hosted(0) }]);
    await press("Your try");
    const box = root.querySelector<HTMLTextAreaElement>(".along-try textarea");
    expect(box).not.toBeNull();
    await act(() => { box!.value = "A page with one big headline"; box!.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(room.update).not.toHaveBeenCalled();
    expect(localStorage.getItem("creative.along.try.x1.0")).toBe("A page with one big headline");
    await press("Show the room");
    expect(room.update).toHaveBeenCalledWith(alongShowId("me", 0), expect.objectContaining({ t: "alongshow", step: 0, text: "A page with one big headline", by: rico }));
  });

  it("offer catching up when behind, with the missed steps and what others showed", async () => {
    const room = await open({ labsBuildAlong: true }, [
      { id: ALONG_ID, value: hosted(2) },
      { id: alongShowId("t", 0), value: { t: "alongshow", step: 0, text: "Three boxes on paper", by: tomas, at: 12 } },
    ]);
    const catchUp = buttons().find((b) => b.textContent?.includes("Catch up"));
    expect(catchUp?.textContent).toContain("You're 2 steps behind");
    await act(() => { catchUp?.click(); });
    const sheet = root.querySelector(".along-catch");
    expect(sheet?.textContent).toContain("Sketch the page");
    expect(sheet?.textContent).toContain("Tomás: Three boxes on paper");
    await press("Join Tomás at step 3");
    expect(room.update).toHaveBeenCalledWith(alongMeId("me"), expect.objectContaining({ done: 2 }));
  });

  it("let the host move the room on and wait for everyone", async () => {
    const room = await open({ labsBuildAlong: true }, [{ id: ALONG_ID, value: { ...hosted(0), by: rico } }]);
    expect(root.querySelector(".along")?.textContent).toContain("You're hosting");
    await press("Wait for everyone");
    expect(room.update).toHaveBeenLastCalledWith(ALONG_ID, expect.objectContaining({ wait: true }));
    await press("Next step");
    expect(room.update).toHaveBeenLastCalledWith(ALONG_ID, expect.objectContaining({ step: 1, wait: false }));
  });
});
