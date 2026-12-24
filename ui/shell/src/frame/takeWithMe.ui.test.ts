// @vitest-environment happy-dom
// "Take this with me": one press asks the one view in front what it shows and holds that for the phone; nothing is asked before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const asked = vi.fn();
let answer: unknown = null;
vi.mock("./bridge", async (orig) => ({
  ...(await orig<typeof import("./bridge")>()),
  frameById: (id: string) => ({ id, ready: true }),
  waitReady: async () => true,
  callFrame: async (frame: { id: string }, name: string) => { asked(frame.id, name); return typeof answer === "object" && answer && "error" in answer ? answer : { output: answer }; },
}));
import { apps, focusView, layout, openView, toasts } from "../state/store";
import { __resetToPhoneForTests, takeToPhone, toPhone, wireToPhone } from "../state/toPhoneStore";
import { carryOnNow } from "../state/carryOn";
import { DESK_PHONE_PALETTE_COMMANDS } from "./deskPhoneCommands";
import { canTake, frontView, takeWithMe } from "./takeWithMe";

const app = (id: string, name: string, slot = "pane") => ({ id, enabled: true, manifest: { name, views: [{ id: "main", slots: [slot], default: slot }], actions: [], entry: { ui: "index.html" } } }) as never;
const phones = (n: number) => ({ phones: async () => ({ devices: Array.from({ length: n }, (_, i) => ({ id: `d${i}`, expiresAt: Date.now() + 60_000 })) }) as never });
const last = () => toasts.value.at(-1);

beforeEach(() => { localStorage.clear(); __resetToPhoneForTests(); asked.mockClear(); toasts.value = []; layout.value = { ...layout.value, items: [] }; apps.value = [app("dev.mini.notes", "Notes"), app("dev.mini.remote", "Remote", "dock")]; wireToPhone(); });
afterEach(() => { __resetToPhoneForTests(); apps.value = []; layout.value = { ...layout.value, items: [] }; });

describe("take this with me", () => {
  it("sends what the note shows, keeps its way back here, and Undo takes it off again", async () => {
    const id = openView({ appId: "dev.mini.notes" })!;
    answer = { intent: "share.text", data: { title: "Trip", text: "# Trip\n- [ ] Tent", back: { view: "main", params: { noteId: "n1" } } } };
    expect(await takeWithMe(phones(1))).toBe(true);
    expect(asked.mock.calls).toEqual([[id, "view.carry"]]);
    expect(toPhone.value.items).toMatchObject([{ kind: "text", title: "Trip", text: "# Trip\n- [ ] Tent", from: "Notes" }]);
    expect(JSON.stringify(toPhone.value)).not.toContain("n1");
    expect(last()?.text).toBe("“Trip” goes with you: open Mini on your phone.");
    takeToPhone({ tophone: 1, kind: "open", id: toPhone.value.items[0]!.id, phone: "iPhone" }, true);
    expect(carryOnNow()?.back?.params).toEqual({ noteId: "n1" });
    last()?.onAction?.();
    expect(toPhone.value.items).toEqual([]);
  });
  it("with no phone paired keeps it and leads to pairing one", async () => {
    openView({ appId: "dev.mini.notes" });
    answer = { intent: "share.url", data: { url: "https://ferry.example/", title: "Ferry" } };
    await takeWithMe(phones(0));
    expect(toPhone.value.items).toHaveLength(1);
    expect(last()?.action).toBe("Pair a phone");
    last()?.onAction?.();
    expect(layout.value.items.some((i) => i.appId === "dev.mini.remote")).toBe(true);
  });
  it("says why when there is nothing to take, and sends nothing", async () => {
    expect(await takeWithMe(phones(1))).toBe(false);
    expect(last()?.text).toContain("Open a note, a page");
    openView({ appId: "dev.mini.notes" });
    for (const [a, words] of [[null, "Notes has nothing open"], [{ error: { code: "not_found", message: "x" } }, "Notes has nothing open"], [{ error: { code: "timeout", message: "x" } }, "did not answer"], [{ no: "This is a private page, so it stays here." }, "private page"], [{ intent: "share.url", data: { url: "file:///etc/passwd" } }, "Only web links"]] as const) {
      answer = a;
      expect(await takeWithMe(phones(1))).toBe(false);
      expect(last()?.text).toContain(words);
    }
    expect(toPhone.value.items).toEqual([]);
  });
  it("means the view beside Remote when Remote is in front, and is offered only while there is one", () => {
    expect(canTake()).toBe(false);
    const id = openView({ appId: "dev.mini.notes" })!, remote = openView({ appId: "dev.mini.remote" })!;
    focusView(remote);
    expect(frontView()).toEqual({ id, appId: "dev.mini.notes" });
    expect(DESK_PHONE_PALETTE_COMMANDS.map((c) => c.available())).toEqual([true, false]);
  });
});
