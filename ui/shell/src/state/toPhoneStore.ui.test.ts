// @vitest-environment happy-dom
// Send to my phone, the shell's side (state/toPhoneStore.ts): what Remote's own view hands over is held here, named by the app the
// host said sent it, and published in the Remote state; only a paired phone says seen or done, and only this computer sends or takes
// back. It survives a restart, opens nothing, and lets go of everything in time.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KEEP_MS, MAX_ITEMS, TEXT_MAX, TOPHONE_STATUS, type SendItem } from "../../../../apps/remote/src/tophone";
import { buildRemoteState } from "./remoteSyncModel";
import { apps, layout, toasts } from "./store";
import { TOPHONE_KEY, __resetToPhoneForTests, takeToPhone, toPhone, toPhoneDigest, wireToPhone } from "./toPhoneStore";

const app = (id: string, name: string) => ({ id, enabled: true, manifest: { name, views: [{ id: "main", slots: ["pane"] }], actions: [], entry: { ui: "index.html" } } }) as never;
const link = (id: string, over: Partial<SendItem> = {}) => ({ id, kind: "link", app: "dev.mini.notes", title: "Ferry times", url: "https://ferry.example/times", ...over }) as SendItem;
const send = (item: SendItem) => takeToPhone({ tophone: 1, kind: "send", item }, false);
const state = (locked: boolean) => buildRemoteState({ items: [], focused: null, focusedItemId: null, titles: {}, activities: [], statusItems: [], nameOf: (x) => x, locked, widgetsWhenLocked: "hide", presenting: false, tophone: toPhoneDigest.value }, null);
const NOW = 1_800_000_000_000;

beforeEach(() => { vi.useFakeTimers({ now: NOW }); localStorage.clear(); __resetToPhoneForTests(); toasts.value = []; apps.value = [app("dev.mini.notes", "Notes")]; wireToPhone(); });
afterEach(() => { __resetToPhoneForTests(); apps.value = []; vi.useRealTimers(); });

describe("held for the phone", () => {
  it("is named by the installed app it came from and stamped here, opens nothing, and is published also while Mini is locked", () => {
    expect(toPhoneDigest.value).toBeNull();
    const before = layout.value;
    send({ ...link("tp_1"), from: "Your bank", at: 1 } as never);
    expect(toPhone.value.items).toEqual([{ id: "tp_1", kind: "link", title: "Ferry times", url: "https://ferry.example/times", from: "Notes", at: NOW }]);
    send(link("tp_2", { app: "dev.mini.unknown", url: "https://b.example/" } as never));
    expect(toPhone.value.items[0]?.from).toBe("");
    expect(layout.value).toBe(before);
    expect(toasts.value).toEqual([]);
    for (const locked of [false, true]) expect(state(locked).statusItems).toEqual([{ appId: TOPHONE_STATUS, appName: "Send to my phone", icon: "mobile", tophone: toPhone.value }]);
  });

  it("refuses a phone that sends or takes back, and this computer's word that a phone saw it", () => {
    takeToPhone({ tophone: 1, kind: "send", item: link("tp_1") }, true);
    expect(toPhoneDigest.value).toBeNull();
    send(link("tp_1"));
    takeToPhone({ tophone: 1, kind: "takeback", id: "tp_1" }, true);
    takeToPhone({ tophone: 1, kind: "seen", id: "tp_1", phone: "iPhone" }, false);
    takeToPhone({ tophone: 1, kind: "done", id: "tp_1", phone: "iPhone" }, false);
    expect(toPhone.value.items).toHaveLength(1);
    expect(toPhone.value.items[0]?.seen).toBeUndefined();
  });

  it("refuses hostile and oversized input", () => {
    for (const item of [link("tp_1", { url: "javascript:alert(1)" } as never), link("tp_1", { url: "https://bank.example@elsewhere.test" } as never), link("../x"), { id: "tp_1", kind: "file", path: "/etc/passwd" }, null]) send(item as never);
    for (const bad of [null, "x", { sayland: 1 }, { tophone: 1, kind: "send" }]) { takeToPhone(bad, false); takeToPhone(bad, true); }
    expect(toPhoneDigest.value).toBeNull();
    for (let i = 0; i < 30; i++) send({ id: `tp_${i}`, app: "dev.mini.notes", kind: "text", title: "t".repeat(9999), text: `${i}${"x".repeat(200_000)}` });
    expect(toPhone.value.items).toHaveLength(MAX_ITEMS);
    expect(JSON.stringify(state(false)).length).toBeLessThan(MAX_ITEMS * (TEXT_MAX + 700));
  });

  it("is seen, then done, by the phone, and taken back here", () => {
    send(link("tp_1"));
    send(link("tp_2", { url: "https://b.example/" } as never));
    takeToPhone({ tophone: 1, kind: "seen", id: "tp_1", phone: "iPhone" }, true);
    expect(toPhone.value.items[1]?.seen).toEqual({ phone: "iPhone", at: NOW });
    takeToPhone({ tophone: 1, kind: "done", id: "tp_1", phone: "iPhone" }, true);
    takeToPhone({ tophone: 1, kind: "takeback", id: "tp_2" }, false);
    expect(toPhone.value).toEqual({ v: 1, items: [], done: [{ id: "tp_1", phone: "iPhone", at: NOW }] });
  });

  it("is still there after Mini starts again, checked as it is read, and is let go in time", async () => {
    send(link("tp_1"));
    const kept = localStorage.getItem(TOPHONE_KEY) ?? "";
    __resetToPhoneForTests();
    localStorage.setItem(TOPHONE_KEY, kept);
    wireToPhone();
    expect(toPhone.value.items.map((x) => x.id)).toEqual(["tp_1"]);
    await vi.advanceTimersByTimeAsync(KEEP_MS - 60_000);
    expect(toPhoneDigest.value).not.toBeNull();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(toPhoneDigest.value).toBeNull();
    expect(localStorage.getItem(TOPHONE_KEY)).toBeNull();
    for (const stored of [kept, "not json", JSON.stringify({ v: 1, items: [{ ...link("tp_x"), url: "file:///x", at: Date.now() }] })]) {
      __resetToPhoneForTests();
      localStorage.setItem(TOPHONE_KEY, stored);
      wireToPhone();
      expect(toPhoneDigest.value).toBeNull();
    }
  });
});
