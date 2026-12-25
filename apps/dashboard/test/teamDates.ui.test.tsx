// @vitest-environment happy-dom
// Coming up for the team on the real App, over a small stand-in room (test/two-people.integration.test.tsx runs it on a real Portal).
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { DATES_HIDDEN_KEY, DATES_LAST_KEY, dateId } from "../src/core/dates";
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

const NOW = new Date(2026, 0, 14, 10, 30);
const scopeOf = (ws = "w1", canWrite = true, kind = "workspace") => ({ kind, key: `${kind}:${ws}`, workspaceId: ws, label: { workspace: ws === "w1" ? "Studio" : "Other" }, role: canWrite ? "member" : "viewer", capabilities: { canRead: true, canWrite, canArrange: canWrite, isPersonal: kind === "personal" }, self: { id: "me", name: "Ben" } });
let room: FakeRoom, opens: number, failOpen: boolean, gate: Promise<void> | null, scope: ReturnType<typeof scopeOf>, heard: Set<(s: unknown) => void>;
const root = document.createElement("div");
document.body.append(root);
let store: Store | undefined;

beforeAll(async () => { await Promise.all([import("../src/ui/TeamDates"), import("../src/ui/DateDialog"), import("../src/ui/Notices"), import("../src/ui/TeamToday")]); });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  scope = scopeOf(); opens = 0; failOpen = false; gate = null; heard = new Set(); H.sent = [];
  room = new FakeRoom(scope);
  H.collab = {
    scope: () => scope, onScope: (f: (s: unknown) => void) => { heard.add(f); return () => { heard.delete(f); }; },
    room: async (name: string) => {
      if (name !== "dates") return new Promise(() => {}); // the others have their own tests
      opens++; await gate; if (failOpen) throw fail("network_error");
      if (room.closed) { const r = new FakeRoom(scope); r.rows = new Map(room.rows); r.seq = room.seq; room = r; }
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
const put = (k: string, title: string, day: string, o: object = {}, by = "asha") => room.put(dateId(k), { title, day, name: by === "me" ? "Ben" : "Asha", ...o }, by);
const card = () => root.querySelector<HTMLElement>('[data-testid="team-dates"]');
const lines = () => [...(card()?.querySelectorAll<HTMLElement>(".cu-line") ?? [])];
const says = () => lines().map((l) => `${l.querySelector(".cu-left")?.textContent}: ${l.querySelector(".tt-text")?.textContent}`);
const focus = () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent;
const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((x) => x.textContent);
const item = async (name: string) => { await now(() => must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent === name), name).click()); };
const sheet = () => document.querySelector<HTMLElement>('[role="dialog"]');
const alert = () => sheet()?.querySelector('[role="alert"]')?.textContent;
const field = (name: string) => must(sheet()?.querySelector<HTMLInputElement>(`[name="date-${name}"]`), name);
const type = (name: string, v: string) => act(async () => { const i = field(name); i.focus(); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); });
const tick = async (d: Date) => { vi.setSystemTime(d); await now(() => { must(store).minute.value = d.getTime(); }); };
const toast = () => store?.toastText.value;

it("a personal workspace, or a personal copy, shows nothing and opens no room", async () => {
  await mount({ team: false });
  expect([card(), opens]).toEqual([null, 0]);
  render(null, root); store?.dispose();
  scope = scopeOf("w1", true, "personal");
  await mount();
  expect([card(), opens]).toEqual([null, 0]);
});

it("without a date there is only one way to add one; with one, that way is on its card", async () => {
  await mount();
  expect(card()).toBeNull();
  await press("More for Team today");
  expect(items()).toContain("Add a date for the team…");
  await key(must(document.querySelector('[role="menu"]')), "Escape");
  await now(() => put("a", "Release 2.4", "2026-01-23"));
  await press("More for Team today");
  expect(items()).not.toContain("Add a date for the team…");
  await key(must(document.querySelector('[role="menu"]')), "Escape");
  await press("More for Coming up");
  expect(items()).toEqual(["Add a date…", "Hide Coming up"]);
});

it("counts in whole days, soonest first, three lines at most until all are asked for", async () => {
  put("a", "Release 2.4", "2026-01-23"); put("b", "Asha back", "2026-01-15"); put("c", "Design review", "2026-01-14"); put("d", "Retro", "2026-01-13"); put("e", "Offsite", "2026-06-01");
  await mount();
  expect(says()).toEqual(["yesterday: Retro", "today: Design review", "tomorrow: Asha back"]);
  await press("Show all 5");
  expect(says().slice(3)).toEqual(["in 9 days: Release 2.4", "in 138 days: Offsite"]);
  expect(button("Show fewer")?.getAttribute("aria-expanded")).toBe("true");
  expect(lines()[3]?.querySelector("time")?.getAttribute("datetime")).toBe("2026-01-23");
  // Beside Team today, after it.
  expect(must(root.querySelector('[data-testid="team-today"]')).nextElementSibling).toBe(card());
  await press("Show fewer");
  expect(lines()).toHaveLength(3);
});

it("goes on at the reader's midnight, and one that has said yesterday for a day goes by itself; only long gone ones are cleared from the room", async () => {
  put("a", "Design review", "2026-01-14"); put("old", "Long gone", "2025-11-01");
  await mount();
  expect(says()).toEqual(["today: Design review"]);
  expect([...room.rows.keys()]).toEqual(["date.a"]);
  await tick(new Date(2026, 0, 15, 0, 0, 20));
  expect(says()).toEqual(["yesterday: Design review"]);
  await tick(new Date(2026, 0, 16, 0, 0, 20));
  expect(card()).toBeNull();
  expect([...room.rows.keys()]).toEqual(["date.a"]); // it may still be yesterday for somebody
  await tick(new Date(2026, 1, 20));
  expect(room.rows.size).toBe(0);
});

it("adding one by keyboard: a name, a day that is read back in words, a link checked as team links are", async () => {
  await mount();
  await press("More for Team today"); await item("Add a date for the team…");
  expect(sheet()?.textContent).toContain("Everyone in Studio sees it on their Dashboard, and members can change it.");
  await vi.waitFor(() => expect(document.activeElement).toBe(field("title")));
  await press("Add");
  expect(alert()).toBe("Give the date a name first.");
  await type("title", "x".repeat(81)); await key(field("title"), "Enter");
  expect(alert()).toBe("Keep the name to 80 characters.");
  await type("title", " Release  2.4 "); await key(field("title"), "Enter");
  expect(alert()).toMatch(/^Choose a day from today to /);
  expect(document.activeElement).toBe(field("day"));
  await type("day", "2026-01-13"); await press("Add");
  expect(alert()).toMatch(/^Choose a day from today to /);
  await type("day", "2026-01-23");
  expect(sheet()?.textContent).toContain(", in 9 days");
  await press("Add a link");
  await vi.waitFor(() => expect(document.activeElement).toBe(field("url")));
  await type("url", "javascript:alert(1)"); await press("Add");
  expect(alert()).toBe("Type a web address, like example.com.");
  await type("url", "https://a:b@example.com"); await press("Add");
  expect(alert()).toContain("has a name or password in it");
  expect(room.writes).toEqual([]);
  await type("url", "docs.example.com/plan"); await key(field("url"), "Enter");
  expect(room.writes).toEqual([{ id: expect.stringMatching(/^date\.d_[0-9a-z]+$/), value: { title: "Release 2.4", day: "2026-01-23", name: "Ben", url: "https://docs.example.com/plan" } }]);
  expect(sheet()).toBeNull();
  expect(toast()).toBe("Release 2.4 is added. Everyone in Studio sees it.");
  await press("Open docs.example.com");
  expect(H.sent).toEqual([{ intent: "open.url", data: { url: "https://docs.example.com/plan" } }]);
});

it("changing one says who had it last, and Undo puts back what it said", async () => {
  put("a", "Release 2.4", "2026-01-23", { url: "https://example.com/x" });
  await mount();
  await press("More for Release 2.4"); await item("Change…");
  expect(sheet()?.textContent).toContain("Added by Asha, just now. Everyone in Studio sees it");
  expect([field("title").value, field("day").value, field("url").value]).toEqual(["Release 2.4", "2026-01-23", "https://example.com/x"]);
  await type("day", "2026-01-26"); await type("url", ""); await press("Save");
  expect(room.get("date.a")?.value).toEqual({ title: "Release 2.4", day: "2026-01-26", name: "Ben", did: "changed" });
  expect(says()).toEqual(["in 12 days: Release 2.4"]);
  await press("Undo");
  expect(room.get("date.a")?.value).toMatchObject({ day: "2026-01-23", url: "https://example.com/x" });
  expect(toast()).toBe("Release 2.4 is as it was.");
  // Saved as it was: nothing is written.
  const n = room.writes.length;
  await press("More for Release 2.4"); await item("Change…"); await press("Save");
  expect(room.writes).toHaveLength(n);
  expect(sheet()).toBeNull();
});

it("Undo leaves alone what somebody else has changed since", async () => {
  put("a", "Release 2.4", "2026-01-23");
  await mount();
  await press("More for Release 2.4"); await item("Change…"); await type("day", "2026-01-26"); await press("Save");
  await now(() => put("a", "Release 2.4", "2026-01-30", { did: "changed" }));
  await press("Undo");
  expect(says()).toEqual(["in 16 days: Release 2.4"]);
  expect(toast()).toBe("Someone changed this date after you, so it stays as it is.");
});

it("a change made meanwhile, by somebody else or in one's own other window, is not written over unseen", async () => {
  put("a", "Release 2.4", "2026-01-23");
  await mount();
  await press("More for Release 2.4"); await item("Change…"); await type("title", "Release 2.5");
  await now(() => put("a", "Release", "2026-01-26", { did: "changed" }));
  expect(field("title").value).toBe("Release 2.5");
  await press("Save");
  expect(alert()).toMatch(/^Asha just changed it to “Release”, .*26.*\. Save again to use yours\.$/);
  await now(() => put("a", "Release", "2026-01-27", { did: "changed" }, "me"));
  await press("Save");
  expect(alert()).toMatch(/^You just changed it to “Release”, .*27/);
  await press("Save");
  expect(room.get("date.a")?.value).toMatchObject({ title: "Release 2.5", day: "2026-01-23" });
});

it("one that is removed while it is being changed can be added as it stands in the sheet", async () => {
  put("a", "Release 2.4", "2026-01-23"); put("b", "Retro", "2026-01-24");
  await mount();
  await press("More for Release 2.4"); await item("Change…"); await type("title", "Release 2.5");
  await now(() => room.drop("date.a"));
  await press("Save");
  expect(alert()).toBe("Someone removed this date while you were changing it. Press Add to put it back as it is here.");
  await press("Add");
  expect(says()).toEqual(["in 9 days: Release 2.5", "in 10 days: Retro"]);
});

it("removing is for everyone, with Undo; the keyboard goes to the next line, and after the last one to the bar", async () => {
  put("a", "Release 2.4", "2026-01-23"); put("b", "Retro", "2026-01-24");
  await mount();
  await press("More for Release 2.4"); await item("Remove for everyone");
  expect(says()).toEqual(["in 10 days: Retro"]);
  await vi.waitFor(() => expect(focus()).toBe("More for Retro"));
  expect(toast()).toBe("Release 2.4 is removed for everyone.");
  await press("Undo");
  expect(says()).toEqual(["in 9 days: Release 2.4", "in 10 days: Retro"]);
  expect(room.get("date.a")?.value).toMatchObject({ did: "back" });
  await press("More for Release 2.4"); await item("Remove for everyone");
  await press("More for Retro"); await item("Remove for everyone");
  expect(card()).toBeNull();
  await vi.waitFor(() => expect(focus()).toMatch(/^(Edit|More for Team today)$/));
});

it("a line somebody else removes gives the keyboard to its neighbour; focus elsewhere is left alone", async () => {
  put("a", "Release 2.4", "2026-01-23"); put("b", "Retro", "2026-01-24");
  await mount();
  await now(() => must(button("More for Retro")).focus());
  await now(() => room.drop("date.b"));
  await vi.waitFor(() => expect(focus()).toBe("More for Release 2.4"));
  await now(() => must(button("Edit")).focus());
  await now(() => put("b", "Retro", "2026-01-24")); await now(() => room.drop("date.a"));
  expect(focus()).toBe("Edit");
  await now(() => must(button("More for Retro")).focus());
  await now(() => room.drop("date.b"));
  await vi.waitFor(() => expect(focus()).toBe("Edit"));
});

it("a removal that crosses somebody's change is not made, and says so", async () => {
  put("a", "Release 2.4", "2026-01-23");
  await mount();
  await press("More for Release 2.4");
  must(room.rows.get("date.a")).seq = ++room.seq; // changed, on its way here
  await item("Remove for everyone");
  expect(room.get("date.a")).toBeTruthy();
  expect(toast()).toBe("Someone just changed Release 2.4, so it was not removed.");
});

it("a viewer reads, opens links and can hide the card, and is offered nothing that cannot work", async () => {
  scope = scopeOf("w1", false);
  put("a", "Release 2.4", "2026-01-23", { url: "https://example.com/x" });
  await mount();
  expect([...must(card()).querySelectorAll("button")].map((b) => b.getAttribute("aria-label"))).toEqual(["More for Coming up", "Open example.com"]);
  await press("More for Coming up");
  expect(items()).toEqual(["Hide Coming up"]);
  room.rows.clear();
  await now(() => room.say("change"));
  expect(card()).toBeNull();
});

it("a refusal keeps the words in the sheet; what is typed and left is there the next time, and Cancel lets it go", async () => {
  await mount();
  const open = async () => { await press("More for Team today"); await item("Add a date for the team…"); };
  await open(); await type("title", "Offsite"); await type("day", "2026-02-02");
  room.refuse = ["collab_forbidden"]; await press("Add");
  expect(alert()).toBe("You can no longer change these dates, so nothing was saved.");
  await press("Close"); await open();
  expect([field("title").value, field("day").value]).toEqual(["Offsite", "2026-02-02"]);
  await press("Cancel"); await open();
  expect([field("title").value, field("day").value]).toEqual(["", ""]);
});

it("Add pressed while the room is still opening waits for it, and one pressed after it failed tries again", async () => {
  let go = () => {};
  gate = new Promise((r) => { go = r; });
  await mount();
  await press("More for Team today"); await item("Add a date for the team…"); await type("title", "Offsite"); await type("day", "2026-02-02");
  await press("Add");
  expect(button("Add")?.getAttribute("aria-busy")).toBe("true");
  expect(room.writes).toEqual([]);
  await now(() => go());
  expect(says()).toEqual(["in 19 days: Offsite"]);
  render(null, root); store?.dispose();
  room = new FakeRoom(scope); failOpen = true;
  await mount();
  await press("More for Team today"); await item("Add a date for the team…"); await type("title", "Retro"); await type("day", "2026-02-03");
  await press("Add");
  expect(alert()).toBe("The team's dates could not be opened, so nothing was saved. Try again.");
  failOpen = false; await press("Add");
  expect(says()).toEqual(["in 20 days: Retro"]);
});

it("another workspace while one is written: the sheet closes, the words do not follow, and Undo writes nothing there", async () => {
  put("a", "Release 2.4", "2026-01-23");
  await mount();
  await press("More for Release 2.4"); await item("Remove for everyone");
  const undo = must(store?.toastUndo.value);
  await press("More for Team today"); await item("Add a date for the team…"); await type("title", "Only for Studio");
  scope = scopeOf("w2"); room = new FakeRoom(scope); put("z", "Theirs", "2026-01-20");
  await now(() => { for (const f of [...heard]) f(scope); });
  expect(sheet()).toBeNull();
  expect(toast()).toBe("The workspace changed, so your date was not saved.");
  expect(says()).toEqual(["in 6 days: Theirs"]);
  await now(undo);
  expect(toast()).toBe("The workspace changed, so the date was not put back.");
  await press("More for Coming up"); await item("Add a date…");
  expect(field("title").value).toBe("");
  expect(room.writes).toEqual([]);
});

it("twenty are enough, and the sheet says so instead of offering a box", async () => {
  for (let i = 0; i < 20; i++) put(`k${i}`, `Date ${i}`, "2026-01-23");
  await mount();
  await press("More for Coming up"); await item("Add a date…");
  expect(sheet()?.textContent).toContain("The team has 20 dates already. Remove one you no longer need first.");
  expect(sheet()?.querySelector("input")).toBeNull();
});

it("hiding is this person's own; the way back is under Edit, and adding one brings the card back", async () => {
  put("a", "Release 2.4", "2026-01-23");
  const { mem } = await mount();
  await press("More for Coming up"); await item("Hide Coming up");
  expect(card()).toBeNull();
  expect(focus()).toBe("Edit");
  expect(toast()).toBe("Coming up is hidden for you. To show it again, press Edit, then More.");
  expect(mem.get(DATES_HIDDEN_KEY)).toBe(true);
  expect(room.writes).toEqual([]);
  expect(root.querySelector('[data-testid="team-today"]')).toBeTruthy();
  await press("Edit"); await press("More"); await item("Show Coming up"); await press("Done");
  expect(says()).toEqual(["in 9 days: Release 2.4"]);
  await press("More for Coming up"); await item("Hide Coming up");
  await press("More for Team today"); await item("Add a date for the team…"); await type("title", "Retro"); await type("day", "2026-01-24"); await press("Add");
  expect(says()).toEqual(["in 9 days: Release 2.4", "in 10 days: Retro"]);
  expect(mem.get(DATES_HIDDEN_KEY)).toBe(false);
});

it("with Team today hidden the dates stay, and a first one is added under Edit", async () => {
  await mount({ mem: new Map([[TEAM_HIDDEN_KEY, true]]) });
  await press("Edit"); await press("More");
  expect(items()).toEqual(expect.arrayContaining(["Show Team today", "Put up a notice…", "Add a date for the team…"]));
  await key(must(document.querySelector('[role="menu"]')), "Escape"); await press("Done");
  await now(() => put("a", "Release 2.4", "2026-01-23"));
  expect(says()).toEqual(["in 9 days: Release 2.4"]);
});

it("on a dashboard the organisation set they show, are added and hidden from the bar's More, and come back from there for a viewer too", async () => {
  await mount();
  await now(() => { must(store).fixed.value = true; });
  await press("More"); expect(items()).toEqual(["Put up a notice…", "Ask the team…", "Add a date for the team…", "Add a goal for the team…", "Add a duty that goes round…"]);
  await item("Add a date for the team…"); await type("title", "Retro"); await type("day", "2026-01-24"); await press("Add");
  expect(says()).toEqual(["in 10 days: Retro"]);
  await press("More for Coming up"); await item("Hide Coming up");
  expect(toast()).toBe("Coming up is hidden for you. To show it again, press More at the top.");
  render(null, root); store?.dispose();
  scope = scopeOf("w1", false);
  await mount({ mem: new Map([[DATES_HIDDEN_KEY, true]]) });
  await now(() => { must(store).fixed.value = true; });
  expect(card()).toBeNull();
  await press("More"); expect(items()).toEqual(["Show Coming up"]); await item("Show Coming up");
  expect(says()).toEqual(["in 10 days: Retro"]);
});

it("while the first-run checklist shows, the dates wait behind the one button with Team today", async () => {
  put("a", "Release 2.4", "2026-01-23");
  await mount({ setup: true });
  expect(card()).toBeNull();
  await press("Show Team today");
  expect(says()).toEqual(["in 9 days: Release 2.4"]);
});

it("the last known dates show at once and say so, for the same person only; a room that would not open is tried again", async () => {
  put("a", "Release 2.4", "2026-01-23");
  const { mem } = await mount();
  await vi.waitFor(() => expect(mem.get(DATES_LAST_KEY)).toMatchObject({ scope: "workspace:w1", me: "me" }));
  render(null, root); store?.dispose();
  room = new FakeRoom(scope); failOpen = true;
  await mount({ mem });
  expect(says()).toEqual(["in 9 days: Release 2.4"]);
  expect(card()?.querySelector('[role="status"]')?.textContent).toBe("This is as you last saw it.");
  failOpen = false; put("z", "Fresh", "2026-01-20");
  await tick(new Date(2026, 0, 14, 10, 33));
  expect(says()).toEqual(["in 6 days: Fresh"]);
  render(null, root); store?.dispose();
  scope = { ...scopeOf(), self: { id: "eve", name: "Eve" } }; failOpen = true;
  await mount({ mem });
  expect(card()).toBeNull();
});

it("offline: it says so, a new one waits, and one the Portal never took keeps its words for the next time", async () => {
  put("a", "Release 2.4", "2026-01-23");
  await mount();
  await now(() => { room.status = "offline"; room.say("status"); });
  expect(card()?.textContent).toContain("Offline. This is as you last saw it.");
  await press("More for Release 2.4"); await item("Remove for everyone");
  expect(toast()).toBe("Release 2.4 is removed for everyone. It is sent when Mini is back online.");
  await press("Undo");
  expect(room.get("date.a")?.value).toMatchObject({ title: "Release 2.4" });
  await now(() => { room.kept = [{ op: "set", id: "date.q", value: { title: "Lost", day: "2026-02-01", name: "Ben" } }]; room.say("unsent"); });
  expect(toast()).toBe("“Lost” did not reach your team. Its words are kept for when you add a date again.");
  expect(room.dropped).toBe(1);
  await now(() => { modal.value = { t: "date" }; });
  expect([field("title").value, field("day").value]).toEqual(["Lost", "2026-02-01"]);
});

it("never shows while presenting, and closes its room off screen", async () => {
  put("a", "Release 2.4", "2026-01-23");
  await mount();
  await now(() => { H.aud = { presenting: true }; audience.value = H.aud; });
  expect(card()).toBeNull();
  await now(() => { H.aud = {}; audience.value = H.aud; });
  const first = room;
  await now(() => must(store).setHidden("test", true));
  expect(first.closed).toBe(true);
  vi.setSystemTime(new Date(2026, 0, 15, 9)); // back the next morning
  await now(() => must(store).setHidden("test", false));
  expect(says()).toEqual(["in 8 days: Release 2.4"]);
});

it("bad entries, long words and right-to-left names", async () => {
  room.put("date.bad", { title: "Bad", day: "soon" }, "mallory"); room.put("date.js", { title: "Js", day: "2026-01-20", url: "javascript:alert(1)" }, "mallory");
  put("a", "x".repeat(900), "2026-01-20"); put("b", "סקירת עיצוב", "2026-01-21");
  await mount();
  expect(says()).toEqual([`in 6 days: ${"x".repeat(80)}`, "in 7 days: סקירת עיצוב"]);
  expect(lines()[1]?.querySelector(".tt-text")?.getAttribute("dir")).toBe("auto");
});
