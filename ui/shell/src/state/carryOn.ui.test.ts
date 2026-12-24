// @vitest-environment happy-dom
// "Carry on from your phone": what was last opened there opens here again, by the way back this computer kept, once the person is back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KEEP_MS, type SendItem } from "../../../../apps/remote/src/tophone";
import { AWAY_MS, CARRY_KEY, CARRY_MS, carryOn, carryOnHere, carryOnNow, offerCarryOn, parseCarryOn, wireCarryOn } from "./carryOn";
import { apps, layout, toasts } from "./store";
import { __resetToPhoneForTests, takeToPhone, toPhoneDigest, wireToPhone } from "./toPhoneStore";

const app = (id: string, name: string) => ({ id, enabled: true, manifest: { name, views: [{ id: "main", slots: ["pane"] }], actions: [], entry: { ui: "index.html" } } }) as never;
const NOW = 1_800_000_000_000, back = { view: "main", params: { noteId: "n1" } };
const note = (id: string, over: Partial<SendItem> = {}) => ({ id, kind: "text", app: "dev.mini.notes", title: "Packing list", text: "- [ ] Tent", back, ...over }) as SendItem;
const send = (item: SendItem) => takeToPhone({ tophone: 1, kind: "send", item }, false);
const opened = (id: string, paired = true) => takeToPhone({ tophone: 1, kind: "open", id, phone: "iPhone" }, paired);
const inFront = () => layout.value.items.map((i) => [i.appId, (i as { params?: unknown }).params]);

beforeEach(() => { vi.useFakeTimers({ now: NOW }); localStorage.clear(); __resetToPhoneForTests(); toasts.value = []; layout.value = { ...layout.value, items: [] }; apps.value = [app("dev.mini.notes", "Notes")]; wireToPhone(); });
afterEach(() => { __resetToPhoneForTests(); apps.value = []; layout.value = { ...layout.value, items: [] }; vi.useRealTimers(); });

describe("carry on from your phone", () => {
  it("opens the thing itself where it came from, and the way back never travels to the phone", () => {
    send(note("tp_1"));
    expect(JSON.stringify(toPhoneDigest.value)).not.toContain("n1");
    expect(carryOn.value).toBeNull();
    opened("tp_1");
    expect(toPhoneDigest.value?.items[0]?.seen?.phone).toBe("iPhone");
    expect(carryOn.value).toMatchObject({ title: "Packing list", app: "dev.mini.notes", back });
    expect(carryOnHere()).toBe(true);
    expect(inFront()).toEqual([["dev.mini.notes", { noteId: "n1" }]]);
    expect(carryOnHere()).toBe(false);
  });
  it("is the last one opened, also once the phone is done with it, and counts only from a paired phone for a thing it was sent", () => {
    send(note("tp_1")); send(note("tp_2", { title: "Budget", text: "x", back: { view: "main", params: { noteId: "n2" } } }));
    opened("tp_9"); opened("tp_1", false);
    expect(carryOn.value).toBeNull();
    opened("tp_1"); opened("tp_2");
    takeToPhone({ tophone: 1, kind: "done", id: "tp_2", phone: "iPhone" }, true);
    expect(carryOn.value?.title).toBe("Budget");
  });
  it("is said once, when the person touches the computer again after a while away", () => {
    wireCarryOn();
    send(note("tp_1"));
    opened("tp_1");
    window.dispatchEvent(new Event("pointermove"));
    expect(toasts.value).toEqual([]);
    vi.setSystemTime(NOW + AWAY_MS + 1);
    window.dispatchEvent(new Event("pointermove"));
    expect(toasts.value).toHaveLength(1);
    expect(toasts.value[0]).toMatchObject({ text: "Open on your phone: “Packing list”", action: "Carry on here", private: true });
    vi.setSystemTime(NOW + 3 * AWAY_MS);
    window.dispatchEvent(new Event("keydown"));
    expect(toasts.value).toHaveLength(1);
    toasts.value[0]?.onAction?.();
    expect(inFront()).toHaveLength(1);
  });
  it("ends after half a day, and says so plainly when what held it is gone", () => {
    send(note("tp_1")); opened("tp_1");
    expect(carryOnNow(NOW + CARRY_MS + 1)).toBeNull();
    expect(offerCarryOn(NOW + CARRY_MS + 1)).toBe(false);
    apps.value = [];
    expect(carryOnHere()).toBe(false);
    expect(toasts.value.at(-1)?.text).toContain("could not be opened");
    expect(KEEP_MS).toBeGreaterThan(CARRY_MS);
  });
  it("reads what was kept from scratch", () => {
    send(note("tp_1")); opened("tp_1");
    const kept = JSON.parse(localStorage.getItem(CARRY_KEY) ?? "null");
    expect(parseCarryOn(kept).last).toMatchObject({ id: "tp_1", back });
    expect(parseCarryOn({ ways: [{ id: 1 }, null], last: { id: "x", title: "t", at: "soon" } })).toEqual({ ways: [], last: null });
    expect(parseCarryOn({ last: { ...kept.last, url: "file:///etc/passwd", back: "x" } }).last).toEqual({ id: "tp_1", app: "dev.mini.notes", title: "Packing list", at: NOW });
  });
});
