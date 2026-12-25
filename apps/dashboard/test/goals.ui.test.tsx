// @vitest-environment happy-dom
// Team goals on the real App, over a small stand-in room (test/two-people.integration.test.tsx runs it on a real Portal).
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { GOALS_HIDDEN_KEY, GOALS_LAST_KEY, goalId, newGoal, newStep, newTold, nextNow, nowId, stepId, toldId, type GoalFields } from "../src/core/goals";
import { Store } from "../src/store";
import { modal } from "../src/ui/ctx";
import { audience } from "../src/ui/Redacted";
import { FakeRoom, fail } from "./fakeRoom";
import { button, key, labHost, mountLab, press, settle } from "./labKit";

const H = vi.hoisted(() => ({ collab: undefined as unknown, aud: {} as Record<string, unknown>, shows: [] as unknown[], open: null as null | ((k: string) => void) }));
vi.mock("@mini/sdk", async () => {
  const { redactWidgetOutput } = await import("@mini/types/redaction");
  return { mini: { get audience() { return H.aud; }, get collab() { return H.collab; }, shared: { show: (s: unknown) => { H.shows.push(s); }, onOpen: (f: (k: string) => void) => { H.open = f; return () => { H.open = null; }; } }, intents: { send: async () => ({ ok: true }) }, on: () => () => {}, activeInterval: () => () => {}, redactWidget: (d: unknown, p: string | undefined) => redactWidgetOutput(d, p, { ...H.aud, surface: "dashboard" }) } };
});

const NOW = new Date(2026, 0, 14, 10, 30);
const scopeOf = (ws = "w1", canWrite = true, kind = "workspace") => ({ kind, key: `${kind}:${ws}`, workspaceId: ws, label: { workspace: ws === "w1" ? "Studio" : "Other" }, role: canWrite ? "member" : "viewer", capabilities: { canRead: true, canWrite, canArrange: canWrite, isPersonal: kind === "personal" }, self: { id: "me", name: "Ben" } });
let room: FakeRoom, opens: number, failOpen: boolean, gate: Promise<void> | null, scope: ReturnType<typeof scopeOf>, heard: Set<(s: unknown) => void>;
const root = document.createElement("div");
document.body.append(root);
let store: Store | undefined;

beforeAll(async () => { await Promise.all([import("../src/ui/Goals"), import("../src/ui/GoalPanel"), import("../src/ui/GoalDialog"), import("../src/ui/TeamDates"), import("../src/ui/Notices"), import("../src/ui/TeamToday")]); });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  scope = scopeOf(); opens = 0; failOpen = false; gate = null; heard = new Set(); H.shows = [];
  room = new FakeRoom(scope);
  H.collab = {
    scope: () => scope, onScope: (f: (s: unknown) => void) => { heard.add(f); return () => { heard.delete(f); }; },
    room: async (name: string) => {
      if (name !== "goals") return new Promise(() => {}); // the others have their own tests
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
const nameOf = (by: string) => (by === "me" ? "Ben" : "Asha");
const goal = (k: string, f: GoalFields, by = "asha", at = Date.now()) => room.put(goalId(k), newGoal(f, nameOf(by), at), by, at);
let made = 0;
const step = (k: string, d = 1000, by = "asha", note?: string, at = Date.now()) => room.put(stepId(k, `s${++made}`), newStep(d, nameOf(by), note), by, at);
const typedBy = (k: string, off: number, d: number, by = "asha", at = Date.now()) => { const t = `t${++made}`; room.put(toldId(k, t), newTold(d, nameOf(by)), by, at); room.put(nowId(k), nextNow(room.entries(), k, t, { off }), by, at); };
const interviews = () => goal("a", { title: "Customers interviewed", target: 20_000, unit: "customers", at: 11_000, day: "2026-01-31" });
const card = () => root.querySelector<HTMLElement>('[data-testid="team-goals"]');
const rows = () => [...(card()?.querySelectorAll<HTMLElement>(".gl-row") ?? [])];
const row = (title: string) => must(rows().find((r) => r.querySelector(".tt-text")?.textContent === title), title);
const flat = (e: Element | null | undefined) => {
  // The kit's rolling number draws its digits for the eye and says the number once: read what is said.
  const c = e?.cloneNode(true) as HTMLElement | undefined;
  for (const x of c?.querySelectorAll('[aria-hidden="true"]') ?? []) x.remove();
  return (c?.textContent ?? "").replace(/\s+/g, " ").trim();
};
const where = (title: string) => flat(row(title).querySelector(".gl-where")).replace(/ ?by .*/, "");
const meta = (title: string) => flat(row(title).querySelector(".gl-meta"));
const one = async (title: string, name = "One more") => { await now(() => { const b = must([...row(title).querySelectorAll("button")].find((x) => x.textContent === name), name); b.focus(); b.click(); }); };
const focus = () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent;
const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((x) => x.textContent);
const item = async (name: string) => { await now(() => must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent === name), name).click()); };
const sheet = () => document.querySelector<HTMLElement>('[role="dialog"]');
const alert = () => sheet()?.querySelector('[role="alert"]')?.textContent;
const field = (name: string) => must(sheet()?.querySelector<HTMLInputElement>(`[name="goal-${name}"]`), name);
const type = (name: string, v: string) => act(async () => { const i = field(name); i.focus(); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); });
const tick = async (d: Date) => { vi.setSystemTime(d); await now(() => { must(store).minute.value = d.getTime(); }); };
const toast = () => store?.toastText.value;
const kinds = () => room.entries().map((e) => e.id.split(".")[0]).sort();

it("a personal workspace, or a personal copy, shows nothing, offers nothing and opens no room", async () => {
  await mount({ team: false });
  await press("Edit"); await press("More");
  expect(items().join()).not.toMatch(/goal/i);
  expect([card(), opens]).toEqual([null, 0]);
  render(null, root); store?.dispose();
  scope = scopeOf("w1", true, "personal");
  await mount();
  expect([card(), opens]).toEqual([null, 0]);
});

it("the first goal, by keyboard: words, a number to reach that is read back, a day; then the card is there for everyone", async () => {
  await mount();
  expect(card()).toBeNull();
  await press("More for Team today"); await item("Add a goal for the team…");
  expect(sheet()?.textContent).toContain("Everyone in Studio sees it on their Dashboard, and members can move it on and change it.");
  await vi.waitFor(() => expect(document.activeElement).toBe(field("title")));
  await press("Add");
  expect(alert()).toBe("Say what the goal is first.");
  await type("title", "x".repeat(81)); await key(field("title"), "Enter");
  expect(alert()).toBe("Keep the goal to 80 characters.");
  await type("title", " Customers  interviewed "); await type("target", "many"); await key(field("target"), "Enter");
  expect(alert()).toBe("Type a number, like 1,250.5.");
  expect(document.activeElement).toBe(field("target"));
  await type("target", "20"); await type("unit", "customers");
  expect(sheet()?.textContent).toContain("Reads “0 of 20 customers”.");
  await type("at", "32"); expect(sheet()?.textContent).toContain("Reads “32 customers, goal 20”.");
  await type("at", "20"); await press("Add");
  expect(alert()).toBe("It is there already. Choose another number to reach.");
  await type("at", "11"); await type("day", "2026-01-13"); await press("Add");
  expect(alert()).toMatch(/^Choose a day from today to /);
  expect(room.writes).toEqual([]);
  await type("day", "2026-01-31"); await key(field("day"), "Enter");
  expect(room.writes).toEqual([{ id: expect.stringMatching(/^goal\.g_[0-9a-z]+$/), value: { title: "Customers interviewed", name: "Ben", born: expect.any(Number), start: 11_000, target: 20_000, unit: "customers", day: "2026-01-31" } }]);
  expect(sheet()).toBeNull();
  expect(toast()).toBe("Customers interviewed is added. Everyone in Studio sees it.");
  expect(where("Customers interviewed")).toBe("11 of 20 customers");
  expect(flat(row("Customers interviewed"))).toMatch(/by .*31/);
  expect(meta("Customers interviewed")).toBe("Added by you, just now");
  await press("More for Team goals"); expect(items()).toEqual(["Add a goal…", "Hide Team goals"]);
});

it("one press for one more, said with who and when, and taken back with Undo; a teammate's shows at once", async () => {
  interviews();
  await mount();
  await one("Customers interviewed");
  expect(where("Customers interviewed")).toBe("12 of 20 customers");
  expect(meta("Customers interviewed")).toBe("You, just now");
  expect(focus()).toBe("One more"); // and it can be pressed again
  expect(toast()).toBe("Customers interviewed: 12 of 20 customers.");
  await now(() => step("a", 1000, "asha", "The panel day"));
  expect([where("Customers interviewed"), meta("Customers interviewed")]).toEqual(["13 of 20 customers", "Asha, just now: The panel day"]);
  await press("Undo");
  expect(where("Customers interviewed")).toBe("12 of 20 customers"); // hers stays
  expect(toast()).toBe("Your step is taken back.");
  expect(kinds()).toEqual(["goal", "step"]);
  // The bar says the same again, and is not read out.
  const bar = must(row("Customers interviewed").querySelector<HTMLElement>(".gl-bar"));
  expect([bar.getAttribute("aria-hidden"), bar.querySelector("i")?.getAttribute("style")]).toEqual(["true", expect.stringMatching(/60%/)]);
  const name = must(row("Customers interviewed").querySelector(".gl-open"));
  expect(must(name.getAttribute("aria-describedby")).split(" ").map((id) => flat(document.getElementById(id))).join("; ")).toMatch(/^12 of 20 customers by .*31; Asha, just now: The panel day$/);
});

it("presses while the first is still on its way all count", async () => {
  interviews();
  await mount();
  const b = must([...row("Customers interviewed").querySelectorAll("button")].find((x) => x.textContent === "One more"));
  await now(() => { b.click(); b.click(); b.click(); step("a"); });
  expect(where("Customers interviewed")).toBe("15 of 20 customers");
});

it("a press that is not taken says why on the goal, and stays there until the next one", async () => {
  interviews();
  await mount();
  room.refuse = ["collab_forbidden"]; await one("Customers interviewed");
  const why = () => row("Customers interviewed").querySelector('[role="alert"]')?.textContent;
  expect(why()).toBe("You can no longer change these goals, so nothing was saved.");
  expect(where("Customers interviewed")).toBe("11 of 20 customers");
  await now(() => step("a")); expect(why()).toBeTruthy();
  await one("Customers interviewed");
  expect([why(), where("Customers interviewed")]).toEqual([undefined, "13 of 20 customers"]);
  // Removed under the finger: the sentence is a line of its own, since the goal is gone.
  room.rows.delete("goal.a"); await one("Customers interviewed");
  await now(() => room.say("change"));
  expect([card(), toast()]).toEqual([null, "Someone just removed this goal, so nothing was changed."]);
});

it("the goal's own sheet: type the number with a note, in one's own format, and read the last steps", async () => {
  interviews(); step("a", 1000, "asha", undefined, NOW.getTime() - 26 * 3_600_000);
  await mount();
  await press("Customers interviewed");
  expect(H.shows.at(-1)).toEqual({ key: "goal:a", title: "Customers interviewed" });
  expect(sheet()?.textContent).toContain("Everyone in Studio sees it move, and who moved it.");
  expect(field("to").value).toBe("12");
  await press("Save"); expect(alert()).toBe("Change the number first.");
  await type("to", "lots"); await key(field("to"), "Enter"); expect(alert()).toBe("Type a number, like 1,250.5.");
  expect(document.activeElement).toBe(field("to"));
  await type("to", "12"); await press("Save"); expect(alert()).toBe("It is at this number already.");
  await type("to", "15.5"); await type("note", "x".repeat(121)); await press("Save"); expect(alert()).toBe("Keep the note to 120 characters.");
  await type("note", "The panel day"); await press("Save");
  expect(sheet()).toBeNull();
  expect(H.shows.at(-1)).toBeNull();
  expect([where("Customers interviewed"), meta("Customers interviewed")]).toEqual(["15.5 of 20 customers", "You, just now: The panel day"]);
  await press("Customers interviewed");
  expect([...must(sheet()).querySelectorAll(".gp-step")].map(flat)).toEqual([expect.stringMatching(/^You From 12 to 15\.5 just now The panel day$/), expect.stringMatching(/^Asha From 11 to 12 yesterday/)]);
  expect(flat(must(sheet()).querySelector(".gp-way"))).toMatch(/^15\.5 of 20 customers 4\.5 to go/);
  expect(sheet()?.textContent).toContain("Added by Asha, just now.");
  await type("to", "16"); await press("Save"); await press("Undo");
  expect([where("Customers interviewed"), toast()]).toEqual(["15.5 of 20 customers", "Your change is taken back."]);
});

it("in the sheet, One more adds to what others do meanwhile, while a typed number is what it will be", async () => {
  interviews();
  await mount();
  await press("Customers interviewed"); await press("One more"); await press("One more");
  expect(field("to").value).toBe("13");
  await now(() => step("a"));
  expect(field("to").value).toBe("14");
  await press("One less"); await type("note", "Two calls"); await press("Save");
  expect(where("Customers interviewed")).toBe("13 of 20 customers");
  await press("Customers interviewed"); await type("to", "17"); await now(() => step("a"));
  expect(field("to").value).toBe("17"); // what is being typed is left alone
  await press("One more"); expect(field("to").value).toBe("18");
  await press("Save");
  expect(where("Customers interviewed")).toBe("18 of 20 customers");
});

it("two who type at once: the second is told, and may still save theirs", async () => {
  interviews();
  await mount();
  await press("Customers interviewed"); await type("to", "17");
  await now(() => typedBy("a", 15_000, 4_000));
  await press("Save");
  expect(alert()).toBe("Asha just typed a number, and it is at 15 of 20 customers now. Save again to use yours.");
  expect(field("to").value).toBe("17");
  await press("Save");
  expect([sheet(), where("Customers interviewed")]).toEqual([null, "17 of 20 customers"]);
  // And when hers comes between this person's and Undo, hers stays.
  await now(() => typedBy("a", 18_000, 1_000));
  await press("Undo");
  expect([where("Customers interviewed"), toast()]).toEqual(["18 of 20 customers", "Someone moved this goal after you, so it stays as it is."]);
});

it("two who type the same number agree: nothing is asked, unless a note would be lost", async () => {
  interviews();
  await mount();
  const update = room.update.bind(room), crossed = () => { room.update = async (id, v, o) => { if (id === nowId("a")) { room.update = update; typedBy("a", 17_000, 6_000); } return update(id, v, o); }; };
  await press("Customers interviewed"); await type("to", "17"); crossed(); await press("Save");
  expect([sheet(), where("Customers interviewed"), meta("Customers interviewed")]).toEqual([null, "17 of 20 customers", "Asha, just now"]);
  await now(() => { room.rows.clear(); interviews(); });
  await press("Customers interviewed"); await type("to", "17"); await type("note", "Mine"); crossed(); await press("Save");
  expect(alert()).toBe("Asha just typed a number, and it is at 17 of 20 customers now. Save again to use yours.");
  expect(field("note").value).toBe("Mine");
  await press("Save");
  expect(alert()).toBe("It is at this number already.");
});

it("a number that crosses hers on the way is not written over it, and leaves nothing behind", async () => {
  interviews();
  await mount();
  await press("Customers interviewed"); await type("to", "17");
  await now(() => { typedBy("a", 15_000, 4_000); must(room.rows.get(nowId("a"))).by = "me"; }); // from this person's own other window
  const seq = must(room.rows.get(nowId("a"))).seq; must(room.rows.get(nowId("a"))).seq = seq;
  const update = room.update.bind(room);
  room.update = async (id, v, o) => { if (id === nowId("a")) { room.update = update; must(room.rows.get(id)).seq = ++room.seq; } return update(id, v, o); };
  await press("Save");
  expect(alert()).toMatch(/^You just typed a number, and it is at 15 of 20 customers now/);
  expect(kinds()).toEqual(["goal", "now", "told"]);
});

it("done or not done, when there is no number", async () => {
  goal("a", { title: "Contract signed" });
  await mount();
  expect([where("Contract signed"), row("Contract signed").querySelector(".gl-bar")]).toEqual(["Not done yet", null]);
  const box = () => must(row("Contract signed").querySelector<HTMLElement>('[role="checkbox"], input[type="checkbox"]'));
  expect(flat(row("Contract signed").querySelector(".mini-check"))).toBe("Done: Contract signed");
  await now(() => box().click());
  expect([where("Contract signed"), meta("Contract signed"), toast()]).toEqual(["Done", "You, just now", "Contract signed: Done."]);
  await press("Undo");
  expect(where("Contract signed")).toBe("Not done yet");
  await press("Contract signed"); await type("note", "Both sides"); await press("Mark done");
  expect([where("Contract signed"), meta("Contract signed")]).toEqual(["Done", "You, just now: Both sides"]);
  await press("Contract signed");
  expect(flat(must(sheet()).querySelector(".gp-step"))).toMatch(/^You Marked done/);
  expect(button("Mark not done")).toBeTruthy();
});

it("reached, and past it: marked, in sight for its day, then folded away; kept in sight it stays, for everyone", async () => {
  goal("a", { title: "Talks", target: 3_000 }); goal("b", { title: "Pages", target: 9_000 }); step("a", 2_000);
  await mount();
  await one("Talks"); expect(where("Talks")).toBe("3 of 3 Reached");
  await one("Talks"); expect(where("Talks")).toBe("4 of 3 Reached, and 1 past it");
  expect(row("Talks").querySelector(".gl-ok svg")).toBeTruthy(); // not by colour alone
  await tick(new Date(2026, 0, 15, 9, 0));
  expect(rows().map((r) => r.querySelector(".tt-text")?.textContent)).toEqual(["Pages"]);
  await press("1 reached goal"); expect(button("1 reached goal")?.getAttribute("aria-expanded")).toBe("true");
  await press("More for Talks"); await item("Keep in sight");
  expect(toast()).toBe("Talks stays in sight for everyone.");
  expect([rows().length, button("1 reached goal")]).toEqual([2, undefined]);
  expect(room.get("goal.a")?.value).toMatchObject({ keep: true });
  await press("More for Talks"); await item("Let it fold away");
  expect(rows()).toHaveLength(1);
  // Back down: it is on its way again, in sight.
  await press("1 reached goal"); await press("Talks"); await type("to", "2"); await press("Save");
  expect(where("Talks")).toBe("2 of 3");
});

it("fewer is better when it starts above: One less, and no number runs below what was typed", async () => {
  goal("a", { title: "Open bugs", target: 0, at: 2_000 });
  await mount();
  await one("Open bugs", "One less"); expect(where("Open bugs")).toBe("1 now, goal 0");
  await one("Open bugs", "One less"); await one("Open bugs", "One less");
  expect(where("Open bugs")).toBe("-1 now, goal 0 Reached, and 1 past it");
});

it("changing the words says who had them last; what somebody made of it meanwhile is not written over unseen", async () => {
  interviews(); step("a");
  await mount();
  await press("More for Customers interviewed"); await item("Change…");
  expect(sheet()?.textContent).toContain("Added by Asha, just now.");
  expect([field("title").value, field("target").value, field("unit").value, field("day").value, sheet()?.querySelector('[name="goal-at"]')]).toEqual(["Customers interviewed", "20", "customers", "2026-01-31", null]);
  await type("target", "25");
  await now(() => room.put("goal.a", { ...newGoal({ title: "People interviewed", target: 20_000, at: 11_000 }, "Asha", 1), did: "changed" }));
  await press("Save");
  expect(alert()).toBe("Asha just changed this goal: “People interviewed”, 12 of 20. Save again to use yours.");
  // Only the number was typed here: her words stay, and saving again does not put the old ones back.
  expect([field("title").value, field("target").value, field("unit").value, field("day").value]).toEqual(["People interviewed", "25", "", ""]);
  await press("Save");
  expect(where("People interviewed")).toBe("12 of 25"); // where it is stays
  await press("Undo");
  expect([where("People interviewed"), toast()]).toEqual(["12 of 20", "People interviewed is as it was."]);
  const n = room.writes.length;
  await press("More for People interviewed"); await item("Change…"); await press("Save");
  expect([room.writes.length, sheet()]).toEqual([n, null]);
});

it("a goal that gets its number later starts where the person says", async () => {
  goal("a", { title: "Talks" });
  await mount();
  await press("More for Talks"); await item("Change…"); await type("target", "10"); await type("at", "4"); await press("Save");
  expect(where("Talks")).toBe("4 of 10");
});

it("removing is for everyone, with everything back on Undo; the keyboard goes to the next goal, and after the last one to the bar", async () => {
  interviews(); step("a"); goal("b", { title: "Pages", target: 9_000 });
  await mount();
  await press("More for Customers interviewed"); await item("Remove for everyone");
  expect(rows()).toHaveLength(1);
  await vi.waitFor(() => expect(card()?.contains(document.activeElement)).toBe(true));
  expect(toast()).toBe("Customers interviewed is removed for everyone.");
  await press("Undo");
  expect(where("Customers interviewed")).toBe("12 of 20 customers");
  await press("More for Customers interviewed"); await item("Remove for everyone");
  await press("More for Pages"); await item("Remove for everyone");
  expect(card()).toBeNull();
  await vi.waitFor(() => expect(focus()).toMatch(/^(Edit|More for Team today)$/));
});

it("a viewer reads all of it and is offered nothing that cannot work", async () => {
  scope = scopeOf("w1", false);
  interviews(); step("a", 1000, "asha", "The panel day"); goal("b", { title: "Contract signed" });
  await mount();
  expect([...must(card()).querySelectorAll("button, input")].map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["More for Team goals", "Customers interviewed", "Contract signed"]);
  await press("More for Team goals"); expect(items()).toEqual(["Hide Team goals"]);
  await key(must(document.querySelector('[role="menu"]')), "Escape");
  await press("Customers interviewed");
  expect(sheet()?.textContent).toContain("You can view this. Only members can move it on.");
  expect(sheet()?.querySelector("input")).toBeNull();
  expect(flat(must(sheet()).querySelector(".gp-step"))).toMatch(/The panel day$/);
});

it("five on the way are enough, and the sheet says so instead of offering a box", async () => {
  for (let i = 0; i < 5; i++) goal(`k${i}`, { title: `Goal ${i}`, target: 1_000 });
  await mount();
  await press("More for Team goals"); await item("Add a goal…");
  expect(sheet()?.textContent).toContain("The team has 5 goals on the way already. Reach one, or remove one, before you add another.");
  expect(sheet()?.querySelector("input")).toBeNull();
  await press("Close"); await one("Goal 0");
  await press("More for Team goals"); await item("Add a goal…");
  expect(field("title")).toBeTruthy();
});

it("offline: as last seen, what is done is kept to send, and a kept copy shows before the room opens", async () => {
  interviews();
  const { mem } = await mount();
  expect(mem.get(GOALS_LAST_KEY)).toMatchObject({ scope: "workspace:w1", rows: [{ id: "goal.a" }] });
  const update = room.update.bind(room);
  room.update = async (id, v, o) => { await update(id, v, o); const e = must(room.rows.get(id)); e.pending = true; room.say("change"); return e; };
  await now(() => { room.status = "offline"; room.say("status"); });
  expect(card()?.querySelector('[role="status"]')?.textContent).toBe("Offline. This is as you last saw it. What you do is sent when Mini is back online.");
  await one("Customers interviewed");
  expect([where("Customers interviewed"), meta("Customers interviewed")]).toEqual(["12 of 20 customers", "You, just now, not sent yet"]);
  expect(toast()).toBe("Customers interviewed: 12 of 20 customers. It is sent when Mini is back online.");
  await press("Customers interviewed");
  expect(sheet()?.textContent).toContain("Offline. This is as you last saw it. Your step is sent when Mini is back online.");
  expect(sheet()?.querySelector(".gp-when")?.textContent).toBe("Not sent yet");
  render(null, root); store?.dispose(); modal.value = null;
  gate = new Promise(() => {});
  await mount({ mem });
  expect(where("Customers interviewed")).toBe("11 of 20 customers");
});

it("a room that does not open says so on a press, and a new goal's words are kept", async () => {
  failOpen = true;
  await mount();
  await press("More for Team today"); await item("Add a goal for the team…"); await type("title", "Talks"); await press("Add");
  expect(alert()).toBe("The team's goals could not be opened, so nothing was saved. Try again.");
  await press("Close"); failOpen = false;
  await press("More for Team today"); await item("Add a goal for the team…");
  expect(field("title").value).toBe("Talks");
  await press("Add"); expect(where("Talks")).toBe("Not done yet");
});

it("what never reached the team is said once, and a new goal's words wait for the next try", async () => {
  await mount();
  await now(() => { room.kept = [{ op: "set", id: "goal.x", value: newGoal({ title: "Talks", target: 2_500 }, "Ben", 1) }]; room.say("unsent"); });
  expect(toast()).toContain("“Talks” did not reach your team.");
  await press("More for Team today"); await item("Add a goal for the team…");
  expect([field("title").value, field("target").value, room.dropped]).toEqual(["Talks", "2.5", 1]);
  await press("Cancel");
  await now(() => { interviews(); room.kept = [{ op: "set", id: "step.a.x", value: { d: 1000, name: "Ben" } }]; room.say("unsent"); });
  expect(toast()).toBe("Some of what you did on the team's goals did not reach your team. Look at the numbers again.");
});

it("what was done offline and refused later is said by why: hers was kept, it is gone, or it never went and its words are back", async () => {
  interviews();
  await mount();
  const refused = (id: string, code: string, value: unknown = {}) => now(() => room.say("refused", { writes: [{ id, op: "set", value, code, at: 1 }], message: "" }));
  await refused(nowId("a"), "conflict");
  expect(toast()).toBe("Someone else set “Customers interviewed” while you were offline, so theirs was kept. Look whether it is still right.");
  await refused("goal.a", "conflict");
  expect(toast()).toBe("Someone else changed the same goal while you were offline, so theirs was kept.");
  await now(() => room.put("goal.a", { ...newGoal({ title: "Customers interviewed" }, "Asha", 1), gone: true }));
  await refused("goal.a", "conflict");
  expect(toast()).toBe("Someone else removed a goal you changed while you were offline.");
  await refused("goal.x", "collab_forbidden", newGoal({ title: "Talks", target: 2_500 }, "Ben", 1));
  expect(toast()).toBe("“Talks” did not reach your team. Its words are kept for when you add a goal again.");
  await press("More for Team today"); await item("Add a goal for the team…");
  expect(field("title").value).toBe("Talks");
});

it("another workspace: the sheet closes, nothing is written there, and Undo is not made there", async () => {
  interviews();
  await mount();
  await one("Customers interviewed");
  const undo = must(store?.toastUndo.value);
  await press("Customers interviewed"); await type("to", "19");
  scope = scopeOf("w2"); room = new FakeRoom(scope); goal("a", { title: "Theirs", target: 5_000 });
  await now(() => { for (const f of [...heard]) f(scope); });
  expect([sheet(), toast()]).toEqual([null, "The workspace changed, so your number was not saved."]);
  await now(undo);
  expect(toast()).toBe("The workspace changed, so the goal was left as it is.");
  expect([where("Theirs"), room.writes]).toEqual(["0 of 5", []]);
});

it("hiding is this person's own; the way back is under Edit, or More on a dashboard the organisation set, and adding brings it back", async () => {
  interviews();
  const { mem } = await mount();
  await press("More for Team goals"); await item("Hide Team goals");
  expect([card(), focus(), toast(), mem.get(GOALS_HIDDEN_KEY), room.writes]).toEqual([null, "Edit", "Team goals are hidden for you. To show them again, press Edit, then More.", true, []]);
  await press("Edit"); await press("More"); await item("Show Team goals"); await press("Done");
  expect(rows()).toHaveLength(1);
  await now(() => { must(store).fixed.value = true; });
  await press("More for Team goals"); await item("Hide Team goals");
  expect(toast()).toBe("Team goals are hidden for you. To show them again, press More at the top.");
  await press("More"); expect(items()).toEqual(expect.arrayContaining(["Add a goal for the team…", "Show Team goals"]));
  await item("Add a goal for the team…"); await type("title", "Talks"); await press("Add");
  expect(rows()).toHaveLength(2);
});

it("a goal shared from a teammate's Mini opens, moves while it is open, and says when it is gone", async () => {
  interviews();
  await mount();
  await now(() => H.open?.("goal:a"));
  expect(sheet()?.getAttribute("aria-label") ?? sheet()?.textContent).toContain("Customers interviewed");
  await now(() => step("a"));
  expect(flat(must(sheet()).querySelector(".gp-way"))).toMatch(/^12 of 20 customers/);
  await now(() => room.drop("goal.a"));
  expect(sheet()?.textContent).toContain("This goal is no longer there. Someone may have removed it.");
  await press("Close");
  await now(() => H.open?.("date:a"));
  expect([sheet(), toast()]).toEqual([null, "That goal is not in this workspace."]);
});

it("while presenting it is not on screen, and a teammate reaching a goal is said once, quietly", async () => {
  interviews();
  await mount();
  const polite = () => store?.announce.value;
  await now(() => step("a", 9_000));
  expect(polite()).toBe("Your team reached a goal: Customers interviewed.");
  await now(() => { H.aud = { presenting: true }; audience.value = { presenting: true }; });
  expect(card()).toBeNull();
});

it("long words, marks that turn text round and very large numbers stay on their goal; what is no goal shows nowhere", async () => {
  room.put("goal.l", { title: `\u202e${"Unteilbar".repeat(40)}`, name: "\u202ex".repeat(90), born: 1, start: 0, target: 1e15, unit: "u".repeat(99) }, "asha");
  room.put("goal.bad", { title: "", born: 1, start: 0 }); room.put("goal.bad2", "x"); room.put("step.l.y", { d: "9" }); step("l", 1e15);
  goal("r", { title: "\u0645\u0642\u0627\u0628\u0644\u0627\u062a", target: 3_000 });
  await mount();
  expect(rows()).toHaveLength(2);
  const long = must(rows().find((r) => r.dataset.goal === "l"));
  expect(long.textContent).not.toContain("\u202e");
  expect(flat(long.querySelector(".gl-n"))).toBe(`1,000,000,000,000 of 1,000,000,000,000 ${"u".repeat(20)}`);
  await now(() => must([...long.querySelectorAll("button")].find((b) => b.textContent === "One more")).click());
  expect(long.querySelector('[role="alert"]')?.textContent).toBe("The number can't go any further than this.");
  expect(rows().every((r) => r.querySelector(".tt-text")?.getAttribute("dir") === "auto")).toBe(true);
});

it("older steps are folded together at the minute tick, and the number does not move", async () => {
  interviews();
  for (let i = 0; i < 30; i++) step("a", 1000, "me", undefined, NOW.getTime() - 3_600_000 + i);
  await mount();
  await settle();
  expect(where("Customers interviewed")).toMatch(/^41 of 20 customers/);
  expect(kinds().filter((k) => k === "step")).toHaveLength(20);
  expect(room.get("sum.a.me")?.value).toMatchObject({ n: 10_000 });
});
