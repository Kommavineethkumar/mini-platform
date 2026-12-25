// @vitest-environment happy-dom
// Notices on the real App, over a small stand-in room (test/two-people.integration.test.tsx runs it on a real Portal).
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { NOTICES_HIDDEN_KEY, NOTICES_LAST_KEY, endOfDay, noticeId, seenId } from "../src/core/notices";
import { TEAM_HIDDEN_KEY } from "../src/core/teamToday";
import { Store } from "../src/store";
import { modal } from "../src/ui/ctx";
import { audience } from "../src/ui/Redacted";
import { FakeRoom, fail } from "./fakeRoom";
import { button, key, labHost, mountLab, press, settle } from "./labKit";

const H = vi.hoisted(() => ({ collab: undefined as unknown, sent: [] as unknown[], aud: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", async () => {
  const { redactWidgetOutput } = await import("@mini/types/redaction");
  return { mini: { get audience() { return H.aud; }, get collab() { return H.collab; }, intents: { send: async (i: unknown) => { H.sent.push(i); return { ok: true }; } }, on: () => () => {}, activeInterval: () => () => {}, redactWidget: (d: unknown, p: string | undefined) => redactWidgetOutput(d, p, { ...H.aud, surface: "dashboard" }) } };
});

const NOW = new Date(2026, 0, 14, 10, 30), HOUR = 3_600_000;
const scopeOf = (ws = "w1", canWrite = true, kind = "workspace") => ({ kind, key: `${kind}:${ws}`, workspaceId: ws, label: { workspace: ws === "w1" ? "Studio" : "Other" }, role: canWrite ? "member" : "viewer", capabilities: { canRead: true, canWrite, canArrange: canWrite, isPersonal: kind === "personal" }, self: { id: "me", name: "Ben" } });
let room: FakeRoom, rooms: Record<string, number>, options: unknown[], failOpen: boolean, scope: ReturnType<typeof scopeOf>, heard: Set<(s: unknown) => void>;
const root = document.createElement("div");
document.body.append(root);
let store: Store | undefined;

beforeAll(async () => { await Promise.all([import("../src/ui/Notices"), import("../src/ui/NoticeDialog"), import("../src/ui/TeamToday")]); });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  scope = scopeOf(); rooms = {}; options = []; failOpen = false; heard = new Set(); H.sent = [];
  room = new FakeRoom(scope);
  H.collab = {
    scope: () => scope, onScope: (f: (s: unknown) => void) => { heard.add(f); return () => { heard.delete(f); }; },
    room: async (name: string, o: object) => {
      rooms[name] = (rooms[name] ?? 0) + 1;
      if (name !== "notices") return new Promise(() => {});
      options.push(o); if (failOpen) throw fail("network_error");
      if (room.closed) { const r = new FakeRoom(scope); r.rows = new Map(room.rows); r.seq = room.seq; r.waits = new Map(room.waits); if (r.waits.size) r.status = "offline"; room = r; }
      room.readOnly = !scope.capabilities.canWrite; return room;
    },
  };
});
afterEach(() => { vi.restoreAllMocks(); render(null, root); store?.dispose(); store = undefined; modal.value = null; H.aud = {}; audience.value = {}; (document.activeElement as HTMLElement | null)?.blur?.(); vi.useRealTimers(); });

const mount = async (o: Partial<Parameters<typeof mountLab>[1]> & { team?: boolean } = {}) => {
  vi.spyOn(Store.prototype, "orgWorkspace").mockReturnValue(o.team !== false);
  const m = await mountLab(root, { host: labHost([]), ...o });
  store = m.store; return m;
};
const must = <T,>(v: T | null | undefined, what = "that"): T => { if (v === null || v === undefined) throw new Error(`no ${what}`); return v; };
const now = async (f: () => void) => { await act(async () => f()); await settle(); };
const put = (k: string, text: string, by = "asha", o: object = {}, at = Date.now() - HOUR) => room.put(noticeId(k, by), { text, name: by === "me" ? "Ben" : "Asha", until: endOfDay(Date.now(), 1), rev: 1, ...o }, by, at);
const seen = (k: string, by: string, o: object = {}) => room.put(seenId(k, by), { to: "me", rev: 1, name: by, ...o }, by);
const box = () => root.querySelector<HTMLElement>('[data-testid="notices"]');
const rows = () => [...(box()?.querySelectorAll<HTMLElement>(".nt-row") ?? [])];
const words = () => rows().map((r) => r.querySelector(".nt-text")?.textContent);
const focus = () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.querySelector(".nt-text")?.textContent ?? document.activeElement?.textContent;
const item = async (name: string) => { await now(() => must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent === name), name).click()); };
const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((x) => x.textContent);
const sheet = () => must(document.querySelector<HTMLElement>('[role="dialog"]'), "sheet");
const type = (sel: string, v: string) => act(async () => { const i = must(sheet().querySelector<HTMLInputElement>(sel), sel); i.focus(); i.value = v; i.dispatchEvent(new Event(i.tagName === "SELECT" ? "change" : "input", { bubbles: true })); });
const tick = async (d: Date) => { vi.setSystemTime(d); await now(() => { must(store).minute.value = d.getTime(); }); };

it("a personal workspace, or a personal copy, shows nothing and opens no room", async () => {
  await mount({ team: false });
  expect(box()).toBeNull();
  expect(rooms).toEqual({});
  render(null, root); store?.dispose();
  scope = scopeOf("w1", true, "personal");
  await mount();
  expect(box()).toBeNull();
  expect(rooms).toEqual({});
});

it("a day without a notice takes no room at all, and nobody is told who is here", async () => {
  await mount();
  expect(box()).toBeNull();
  expect(document.querySelector(".scroll")?.innerHTML).not.toContain("nt-");
  expect(options[0]).toMatchObject({ presenceMs: 0 });
});

it("shows the words, where the link goes, who and until when, and says what each button tells", async () => {
  put("a", "Freeze starts Tuesday 6 PM: merge before then", "asha", { url: "https://docs.example.com/freeze" });
  await mount();
  expect(box()?.compareDocumentPosition(must(root.querySelector('[data-testid="team-today"]'))) ?? 0).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  const r = must(rows()[0]);
  expect(r.querySelector(".nt-text")?.getAttribute("dir")).toBe("auto");
  expect(r.textContent).toMatch(/Asha put this up today at 9:30.*Shown until the end of tomorrow\./);
  expect(document.getElementById(must(button("Got it")?.getAttribute("aria-describedby")))?.textContent).toBe("If you press Got it, Asha sees that you have seen this. Hide tells nobody.");
  await press("Open docs.example.com");
  expect(H.sent).toEqual([{ intent: "open.url", data: { url: "https://docs.example.com/freeze" } }]);
});

it("by keyboard: Got it folds it away and tells the writer, Hide tells nobody, and both can be opened again", async () => {
  put("a", "Freeze on Tuesday"); put("b", "Office closed on Friday", "cy", {}, Date.now() - 5 * HOUR);
  const { mem } = await mount();
  expect(words()).toEqual(["Freeze on Tuesday", "Office closed on Friday"]);
  await press("Got it");
  expect(room.writes).toEqual([{ id: "seen.a.me", value: { to: "asha", rev: 1, name: "Ben" } }]);
  expect(store?.announce.value).toBe("Folded away. Asha sees that you have seen this.");
  expect(words()).toEqual(["Office closed on Friday"]);
  expect(focus()).toBe("Office closed on Friday"); // on the notice, not on its button: a second Enter says nothing
  await press("Hide");
  expect(room.writes).toHaveLength(1);
  expect(store?.announce.value).toBe("Folded away. Nobody is told.");
  expect(mem.get(NOTICES_HIDDEN_KEY)).toEqual({ v: 1, me: "me", keys: { "b.1.cy": endOfDay(NOW.getTime(), 1) } });
  expect(rows()).toHaveLength(0);
  expect(focus()).toBe("2 notices folded away");
  await press("2 notices folded away");
  expect(rows()[0]?.textContent).toContain("Asha sees that you have seen this.");
  expect(rows()[1]?.textContent).toContain("You hid this, and nobody was told.");
  await press("Take it back");
  expect(room.get("seen.a.me")).toBeUndefined();
  expect(focus()).toBe("Freeze on Tuesday");
  expect(box()?.querySelector(".nt-card .nt-text")?.textContent).toBe("Freeze on Tuesday");
  // Still folded the next time, for this person.
  render(null, root); store?.dispose();
  await mount({ mem });
  expect(words()).toEqual(["Freeze on Tuesday"]);
  expect(button("1 notice folded away")).toBeTruthy();
});

it("two quick presses of the pointer answer one notice, not the one that takes its place", async () => {
  put("a", "First"); put("b", "Second", "cy", {}, Date.now() - 5 * HOUR);
  await mount();
  const click = () => now(() => { button("Got it")?.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); });
  vi.spyOn(performance, "now").mockReturnValue(1e6);
  await click(); await click();
  expect(room.writes).toHaveLength(1);
  expect(words()).toEqual(["Second"]);
  vi.spyOn(performance, "now").mockReturnValue(1e6 + 600);
  await click();
  expect(room.writes).toHaveLength(2);
});

it("a viewer reads and hides, and is offered nothing that cannot work", async () => {
  scope = scopeOf("w1", false);
  put("a", "Freeze on Tuesday");
  await mount();
  expect([...must(box()).querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Hide"]);
  expect(box()?.textContent).toContain("Hide folds this away for you and tells nobody.");
  await press("Hide"); await press("1 notice folded away");
  expect([...must(box()).querySelectorAll(".nt-row button")]).toHaveLength(0);
  expect(box()?.textContent).not.toContain("Got it");
});

it("a changed notice comes back and asks anew; a new last day alone does not", async () => {
  put("a", "Freeze on Tuesday");
  await mount();
  await press("Got it");
  await now(() => put("a", "Freeze on Tuesday", "asha", { until: endOfDay(Date.now(), 7) }));
  expect(rows()).toHaveLength(0);
  await now(() => { (document.activeElement as HTMLElement).blur(); put("a", "Freeze on Wednesday", "asha", { rev: 2 }); });
  expect(words()).toEqual(["Freeze on Wednesday"]);
  expect(rows()[0]?.textContent).toContain("changed this");
  expect(store?.announce.value).toBe("Asha changed a notice: Freeze on Wednesday");
});

it("one that arrives is announced once; while the person is busy below, it waits behind a button and pushes nothing", async () => {
  await mount();
  const line = must(root.querySelector<HTMLElement>(".tt-in"));
  await now(() => line.focus());
  await now(() => put("a", "Freeze on Tuesday"));
  expect(store?.announce.value).toBe("Asha put up a notice: Freeze on Tuesday");
  expect(rows()).toHaveLength(0);
  expect(document.activeElement).toBe(line);
  await now(() => { must(store).announce.value = ""; room.say("change"); put("b", "Office closed", "cy", { name: "Cy" }); });
  expect(store?.announce.value).toBe("Cy put up a notice: Office closed");
  await press("2 new notices");
  expect(words()).toEqual(expect.arrayContaining(["Freeze on Tuesday", "Office closed"]));
  expect(rows()).toContain(document.activeElement);
  expect(root.querySelector(".nt-wait")).toBeNull();
  // Changed where it stands: nothing waits.
  await now(() => put("a", "Freeze on Wednesday", "asha", { rev: 2 }));
  expect(words()).toContain("Freeze on Wednesday");
  // Not at the page: it is simply there. One that waits comes in when the person is done.
  await now(() => (document.activeElement as HTMLElement).blur());
  await now(() => put("c", "Lunch is here"));
  expect(words()).toContain("Lunch is here");
  await now(() => { line.focus(); });
  await now(() => put("d", "Lunch is over"));
  expect(words()).not.toContain("Lunch is over");
  await now(() => line.blur());
  expect(words()).toContain("Lunch is over");
});

it("putting one up from Team today's menu: words, a day, a link, and who will see it", async () => {
  await mount();
  await press("More for Team today"); await item("Put up a notice…");
  expect(sheet().textContent).toContain("Everyone in Studio sees it at the top of their Dashboard. You see who presses Got it.");
  await vi.waitFor(() => expect(document.activeElement?.tagName).toBe("TEXTAREA"));
  await press("Put it up");
  expect(sheet().querySelector('[role="alert"]')?.textContent).toBe("Write the notice first.");
  expect(document.activeElement?.tagName).toBe("TEXTAREA");
  await type("textarea", "x".repeat(190));
  expect(sheet().textContent).toContain("10 characters left");
  await type("textarea", "  Office closed\non Friday ");
  await press("Add a link");
  await vi.waitFor(() => expect(document.activeElement?.getAttribute("name")).toBe("notice-url"));
  await type('[name="notice-url"]', "javascript:alert(1)"); await press("Put it up");
  expect(sheet().querySelector('[role="alert"]')?.textContent).toBe("Type a web address, like example.com.");
  await type('[name="notice-url"]', "https://a:b@example.com"); await press("Put it up");
  expect(sheet().querySelector('[role="alert"]')?.textContent).toContain("has a name or password in it");
  await type('[name="notice-url"]', "docs.example.com/closed");
  await type("select", "day"); await type('[name="notice-day"]', "2026-01-13"); await press("Put it up");
  expect(sheet().querySelector('[role="alert"]')?.textContent).toMatch(/^Choose a day from today to .*13.*\.$/);
  expect(document.activeElement?.getAttribute("name")).toBe("notice-day");
  await type('[name="notice-day"]', "2026-01-16");
  await key(must(sheet().querySelector("textarea")), "Enter", { ctrlKey: true });
  expect(room.writes).toEqual([{ id: expect.stringMatching(/^notice\.n_[0-9a-z]+\.me$/), value: { text: "Office closed on Friday", name: "Ben", until: new Date(2026, 0, 17).getTime(), rev: 1, url: "https://docs.example.com/closed" } }]);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(store?.toastText.value).toBe("Your notice is up. Everyone in Studio sees it.");
  expect(rows()[0]?.textContent).toMatch(/You put this up just now\. Shown until the end of Friday\.The names of people who press Got it show here\./);
  expect(button("Got it")).toBeUndefined();
});

it("the writer sees who pressed Got it, and nobody else does", async () => {
  put("a", "Mine", "me"); put("b", "Ashas");
  for (let i = 0; i < 12; i++) room.put(seenId("a", `P${i}`), { to: "me", rev: 1, name: `P${i}` }, `P${i}`, Date.now() - HOUR + i);
  seen("b", "Dee", { to: "asha" });
  await mount();
  expect(rows().find((r) => r.textContent?.includes("Mine"))?.textContent).toContain("Got it: P0, P1, P2, P3, P4, P5, P6, P7");
  expect(box()?.textContent).not.toContain("P9");
  await press("Show all 12");
  expect(box()?.textContent).toContain("P11");
  expect(box()?.textContent).not.toContain("Dee");
});

it("changing one's own asks anew, another window's change is not written over unseen, and the draft is not a new notice's", async () => {
  put("a", "Freeze on Tuesday", "me"); seen("a", "Cy");
  await mount();
  await press("More for your notice");
  expect(items()).toEqual(["Edit…", "Hide for me", "Take down for everyone"]);
  await item("Edit…");
  expect(sheet().querySelector("textarea")?.value).toBe("Freeze on Tuesday");
  expect(sheet().querySelector<HTMLInputElement>('[name="notice-day"]')?.value).toBe("2026-01-15");
  await type('[name="notice-day"]', "2026-01-20"); await press("Save");
  expect(room.get("notice.a.me")?.value).toMatchObject({ rev: 1, until: new Date(2026, 0, 21).getTime() });
  expect(box()?.textContent).toContain("Got it: Cy");
  await press("More for your notice"); await item("Edit…");
  await type("textarea", "Freeze on Wednesday");
  await now(() => put("a", "Freeze on Monday", "me", { rev: 2 }));
  await press("Save");
  expect(sheet().querySelector('[role="alert"]')?.textContent).toBe("You changed this notice in another window. Save again to use this one.");
  await press("Save");
  expect(room.get("notice.a.me")?.value).toMatchObject({ text: "Freeze on Wednesday", rev: 3 });
  expect(box()?.textContent).not.toContain("Got it: Cy");
});

it("taking one down is for everyone, with a way back; the keyboard finds a place when nothing is left", async () => {
  put("a", "Freeze on Tuesday", "me"); seen("a", "Cy");
  await mount();
  await press("More for your notice"); await item("Take down for everyone");
  expect(room.get("notice.a.me")).toBeUndefined();
  expect(box()).toBeNull();
  expect(focus()).toBe("Edit");
  expect(store?.toastText.value).toBe("Your notice is taken down for everyone.");
  await press("Undo");
  expect(words()).toEqual(["Freeze on Tuesday"]);
  expect(box()?.textContent).toContain("Got it: Cy");
});

it("someone else takes one down: it is gone, and a Got it pressed too late says so", async () => {
  put("a", "Freeze on Tuesday");
  await mount();
  const b = must(button("Got it"));
  room.rows.delete("notice.a.asha"); // on its way here
  await now(() => b.click());
  expect(room.writes).toEqual([]);
  expect(store?.toastText.value).toBe("This notice was just taken down.");
  expect(box()).toBeNull();
});

it("two of one's own are enough, and the sheet says so instead of offering a box", async () => {
  put("a", "One", "me"); put("b", "Two", "me");
  await mount();
  await press("More for Team today"); await item("Put up a notice…");
  expect(sheet().textContent).toContain("You have 2 notices up. Take one down to put up another.");
  expect(sheet().querySelector("textarea")).toBeNull();
});

it("a refusal keeps the words in the sheet; words typed and left are there the next time", async () => {
  await mount();
  await press("More for Team today"); await item("Put up a notice…");
  await type("textarea", "Office closed");
  room.refuse = ["collab_forbidden"]; await press("Put it up");
  expect(sheet().querySelector('[role="alert"]')?.textContent).toBe("You can no longer do this here, so nothing was changed.");
  expect(sheet().querySelector("textarea")?.value).toBe("Office closed");
  await press("Close");
  await press("More for Team today"); await item("Put up a notice…");
  expect(sheet().querySelector("textarea")?.value).toBe("Office closed");
  await press("Cancel");
  await press("More for Team today"); await item("Put up a notice…");
  expect(sheet().querySelector("textarea")?.value).toBe("");
});

it("another workspace while one is written: the sheet closes, the words do not follow, and nothing is written there", async () => {
  await mount();
  await press("More for Team today"); await item("Put up a notice…");
  await type("textarea", "Only for Studio");
  const old = room;
  scope = scopeOf("w2"); room = new FakeRoom(scope); put("z", "Others");
  await now(() => { for (const f of [...heard]) f(scope); });
  expect(old.closed).toBe(true);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(store?.toastText.value).toBe("The workspace changed, so your notice was not put up.");
  expect(words()).toEqual(["Others"]);
  await press("More for Team today"); await item("Put up a notice…");
  expect(sheet().querySelector("textarea")?.value).toBe("");
  expect([...old.writes, ...room.writes]).toEqual([]);
});

it("midnight passes: it is gone, and only one's own entry is cleared", async () => {
  put("a", "Freeze", "asha", { until: endOfDay(Date.now()) }); put("b", "Mine", "me", { until: endOfDay(Date.now()) });
  await mount();
  expect(rows()).toHaveLength(2);
  await tick(new Date(2026, 0, 15, 0, 1));
  expect(box()).toBeNull();
  expect([...room.rows.keys()]).toEqual(["notice.a.asha"]);
});

it("the last known notices show at once and say so, for the same person only; a hidden one never flashes", async () => {
  put("a", "Freeze on Tuesday"); put("b", "Hidden one", "cy");
  const { mem } = await mount();
  await press("Hide");
  await vi.waitFor(() => expect(mem.get(NOTICES_LAST_KEY)).toMatchObject({ scope: "workspace:w1", me: "me" }));
  const left = words();
  render(null, root); store?.dispose();
  room = new FakeRoom(scope); failOpen = true;
  await mount({ mem });
  expect(words()).toEqual(left);
  expect(box()?.textContent).toContain("This is as you last saw it.");
  failOpen = false; put("z", "Fresh");
  await tick(new Date(2026, 0, 14, 10, 33));
  expect(words()).toEqual(["Fresh"]);
  render(null, root); store?.dispose();
  scope = { ...scopeOf(), self: { id: "eve", name: "Eve" } }; failOpen = true;
  await mount({ mem });
  expect(box()).toBeNull();
});

it("offline: changing or taking down one's own is said to wait", async () => {
  put("a", "Freeze on Tuesday", "me");
  await mount();
  await now(() => { room.status = "offline"; room.say("status"); });
  await press("More for your notice"); await item("Edit…");
  await type('[name="notice-day"]', "2026-01-20"); await press("Save");
  expect(store?.toastText.value).toBe("Your notice has a new last day. It is sent when Mini is back online.");
  await press("More for your notice"); await item("Take down for everyone");
  expect(store?.toastText.value).toBe("Your notice is taken down for everyone. It is sent when Mini is back online.");
  await press("Undo");
  expect(room.get("notice.a.me")?.value).toMatchObject({ text: "Freeze on Tuesday" });
});

it("offline: Got it waits and says so; one the Portal never took is told", async () => {
  put("a", "Freeze on Tuesday");
  await mount();
  await press("Got it");
  await now(() => { must(room.rows.get("seen.a.me")).pending = true; room.status = "offline"; room.say("status"); });
  await press("1 notice folded away");
  expect(rows()[0]?.textContent).toContain("Asha is told that you have seen this when Mini is back online.");
  expect(box()?.textContent).toContain("Offline. This is as you last saw it.");
  await now(() => { room.kept = [{ op: "set", id: "notice.q.me", value: { text: "Lost words", name: "Ben", until: endOfDay(Date.now()), rev: 1 } }]; room.say("unsent"); });
  expect(store?.toastText.value).toContain("Your notice did not reach your team.");
  expect(room.dropped).toBe(1);
  await now(() => { modal.value = { t: "notice" }; });
  expect(sheet().querySelector("textarea")?.value).toBe("Lost words");
});

it("on a dashboard the organisation set, notices show and can be written; hidden Team today moves the way in to Edit", async () => {
  put("a", "Freeze on Tuesday");
  await mount();
  await now(() => { must(store).fixed.value = true; });
  expect(root.querySelector('[data-testid="team-today"]')).toBeNull();
  expect(words()).toEqual(["Freeze on Tuesday"]);
  await press("More"); await item("Put up a notice…");
  expect(sheet().querySelector("textarea")).toBeTruthy();
  await press("Cancel");
  await now(() => { const s = must(store); s.fixed.value = false; s.showTeam(false); });
  await press("Edit"); await press("More");
  expect(items()).toContain("Put up a notice…");
  render(null, root); store?.dispose();
  scope = scopeOf("w1", false);
  await mount({ mem: new Map([[TEAM_HIDDEN_KEY, true]]) });
  await now(() => { must(store).fixed.value = true; });
  expect(button("More")).toBeUndefined();
});

it("never shows while presenting, and closes its room off screen", async () => {
  put("a", "Freeze on Tuesday");
  await mount();
  await now(() => { H.aud = { presenting: true }; audience.value = H.aud; });
  expect(box()).toBeNull();
  await now(() => { H.aud = {}; audience.value = H.aud; });
  const first = room;
  await now(() => must(store).setHidden("test", true));
  expect(first.closed).toBe(true);
  expect(rows()).toHaveLength(1);
  await now(() => { put("b", "While away", "cy", { name: "Cy" }); });
  await now(() => must(store).setHidden("test", false));
  expect(words()).toContain("While away");
  expect(store?.announce.value).toBe("Cy put up a notice: While away");
});

it("bad entries, long words and right-to-left text", async () => {
  room.put("notice.a.asha", { text: "Not Asha", name: "Asha", until: endOfDay(Date.now()), rev: 1 }, "mallory");
  put("b", "x".repeat(900), "asha", { name: "N".repeat(300) }); put("c", "המשרד סגור ביום שישי", "cy");
  await mount();
  expect(words()).toEqual(expect.arrayContaining(["x".repeat(200), "המשרד סגור ביום שישי"]));
  expect(rows()).toHaveLength(2);
  expect(box()?.querySelector(".nt-meta bdi")).toBeTruthy();
});
