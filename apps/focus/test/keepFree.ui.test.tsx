// @vitest-environment happy-dom
// Focusing together beside Schedule: the times that suit while a plan is written, and a plan kept free in the person's own Schedule.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { host } from "./labHost";
import { team } from "./teamRoom";

vi.mock("@mini/sdk", async () => {
  const { host } = await import("./labHost"), { team } = await import("./teamRoom");
  return { mini: Object.assign(host.mini, { collab: team.collab }) };
});
const { App } = await import("../src/App");
const { timeOfDay } = await import("../src/BarDryRun");

const WS = "acc/ws", KEY = "w:acc/org/ws", MIN = 60_000;
const LIST = "schedule.events.list.v1", ADD = "schedule.event.create.v1", UNDO = "schedule.event.undo.v1", ABOUT = "schedule.about.list.v1";
/** 3 June 2026 is a Wednesday. */
const at = (h: number, m = 0, day = 3) => new Date(2026, 5, day, h, m).getTime();
const stamp = (ms: number) => { const d = new Date(ms), two = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`; };
const plain = (s: string | null | undefined) => s?.replace(/[\u00a0\u202f]/g, " ").trim();
const t = (ms: number) => plain(timeOfDay(ms)) ?? "";
let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 6; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, root); }); await flush(); };
const inside = (text: string) => [...root.querySelectorAll<HTMLButtonElement>(".in-focus button")].find((b) => plain(b.textContent)?.startsWith(text));
const press = async (b: HTMLButtonElement | undefined) => { if (!b) throw new Error("No such button"); await act(async () => { b.focus(); b.click(); }); await flush(); };
const open = () => press(inside("Propose a time"));
const times = () => [...root.querySelectorAll<HTMLButtonElement>(".propose-fit button")];
const field = (sel: string) => { const f = root.querySelector<HTMLInputElement>(`fieldset ${sel}`); if (!f) throw new Error(`No ${sel}`); return f; };
const choose = async (label: string, value: string) => { const f = [...root.querySelectorAll("fieldset label")].find((l) => l.firstChild?.textContent === label)?.querySelector("select"); if (!f) throw new Error(`No ${label}`); await act(async () => { f.value = value; f.dispatchEvent(new Event("change", { bubbles: true })); }); await flush(); };
const alerts = () => [...root.querySelectorAll(".in-focus [role=alert]")].map((p) => plain(p.textContent));
const said = () => plain([...root.querySelectorAll(".in-focus [role=status]")].map((p) => p.textContent).filter(Boolean).join(" | "));
const line = () => [...root.querySelectorAll(".coming li .coming-line")].map((l) => plain([...l.children].at(-1)?.textContent));
const left = () => [...root.querySelectorAll(".coming > .note-line")].map((p) => plain(p.textContent)).filter((x) => x?.includes("your Schedule"));

/** A small Schedule: the events Focus put there, as the real one answers for them. */
let events: { task: string; id: string; seq: number; start: number; end: number; title: string }[];
let reads: Record<string, unknown>;
function schedule() {
  let n = 0;
  host.state.actions.set(LIST, () => reads);
  host.state.actions.set(ADD, (i) => {
    const start = new Date(`${i.date}T${i.time}`).getTime(), about = i.about as { task: string };
    const e = { task: about.task, id: `e${++n}`, seq: n * 10, start, end: start + Number(i.minutes) * MIN, title: String(i.title) };
    events.push(e);
    return { created: true, id: e.id, version: e.seq };
  });
  host.state.actions.set(ABOUT, (i) => ({ events: events.filter((e) => (i.tasks as string[]).includes(e.task)).map((e) => ({ task: e.task, eventId: e.id, start: stamp(e.start), end: stamp(e.end) })) }));
  host.state.actions.set(UNDO, (i) => {
    const e = events.find((x) => x.id === i.id);
    if (!e) return { removed: false, message: "That event is no longer on your schedule." };
    if (e.seq !== i.version) return { removed: false, message: "That event changed after it was added, so it was left on your schedule." };
    events = events.filter((x) => x !== e);
    return { removed: true };
  });
}
const plan = (who: string, name: string, start = at(15)) => act(async () => { team.plan(who, "p1", { start, minutes: 45, words: "Writing hour", name }, {}); });
const kept = () => host.store(WS).get("focus.together.free.v1") as { eventId: string }[] | undefined;

beforeEach(() => {
  host.reset(); team.reset(); events = []; reads = { events: [] };
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: at(14) + 20_000 });
  host.state.context = { workspace: WS, account: "acc", org: "org" };
  team.state.scope = team.team();
  root = document.createElement("div"); document.body.append(root);
  document.hasFocus = () => true;
});
afterEach(() => { act(() => { render(null, root); }); document.body.replaceChildren(); vi.useRealTimers(); });

it("offers times that suit once the form opens, and a press fills the form and sends nothing", async () => {
  schedule();
  reads = { events: [{ title: "Dentist", start: stamp(at(14, 30)), end: stamp(at(16)), busy: true }], othersBusy: [{ person: "Asha", start: stamp(at(9, 0, 4)), end: stamp(at(10, 0, 4)) }] };
  await mount();
  const asked = () => host.callsTo(LIST).filter((c) => c.input.from !== c.input.to);
  expect(asked()).toHaveLength(0);
  await open();
  expect(asked()).toHaveLength(1);
  expect(times().map((b) => plain(b.textContent))).toEqual([t(at(16)), `Tomorrow ${t(at(10, 0, 4))}`, `Tomorrow ${t(at(13, 0, 4))}`]);
  expect(plain(root.querySelector(".propose-fit p")?.textContent)).toBe("Free in your Schedule, and it shows nobody else busy then:");
  expect(root.querySelector("fieldset")?.textContent).not.toMatch(/Asha|Dentist/);
  // The keyboard is still in the first field, and stays on the time that was pressed.
  expect(document.activeElement).toBe(field("input[type=time]"));
  await press(times()[1]);
  expect([field("input[type=time]").value, field("label:nth-child(2) select").value]).toEqual(["10:00", "1"]);
  expect(times().map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "true", "false"]);
  expect(times()[1]?.getAttribute("aria-label")?.replace(/\u202f/g, " ")).toBe(`Choose tomorrow at ${t(at(10, 0, 4))}`);
  expect(document.activeElement).toBe(times()[1]);
  expect(team.entries(KEY, "focus-plans")).toEqual([]);
  // A longer one fits elsewhere, from the same answer.
  await choose("Length", "90");
  expect(times().map((b) => plain(b.textContent))).toEqual([t(at(16)), `Tomorrow ${t(at(10, 0, 4))}`, `Tomorrow ${t(at(13, 0, 4))}`]);
  expect(asked()).toHaveLength(1);
  // For days that repeat a free day says nothing.
  await choose("How often", "weekdays");
  expect(times()).toEqual([]);
});

it("says so when the others are busy at every time, and says nothing when Schedule cannot tell", async () => {
  schedule();
  reads = { events: [], away: [{ person: "Asha", from: "2026-06-03", to: "2026-06-05" }] };
  await mount(); await open();
  expect(plain(root.querySelector(".propose-fit p")?.textContent)).toBe("Free in your Schedule, but it shows somebody else busy then:");
  expect(times()).toHaveLength(3);
  await press(inside("Cancel"));
  for (const answer of [{ events: [], truncated: true }, { events: [], problem: "No." }, {}]) {
    reads = answer;
    await open();
    expect(root.querySelector(".propose-fit")).toBeNull();
    await press(inside("Cancel"));
  }
});

it("without Schedule, or with one that cannot take a time back, planning is as it was", async () => {
  await mount(); await open();
  expect(root.querySelector(".propose-fit")).toBeNull();
  await press(inside("Propose"));
  expect(inside("Keep it free")).toBeUndefined();
  expect(line()).toEqual(["Only you are in"]);
  act(() => { render(null, root); });
  schedule(); host.state.actions.delete(UNDO);
  await mount();
  expect(inside("Keep it free")).toBeUndefined();
  expect(host.callsTo(ABOUT)).toEqual([]);
});

it("keeps a plan free with one press, for the person alone, and takes it out again", async () => {
  schedule();
  await plan("a", "Asha");
  await mount();
  // Not in it, not offered, and Schedule is not asked for anything.
  expect(inside("Keep it free")).toBeUndefined();
  expect(host.callsTo(ABOUT)).toEqual([]);
  await press(inside("I’m in"));
  expect(host.callsTo(ADD)).toEqual([]);
  await press(inside("Keep it free in Schedule"));
  expect(host.callsTo(ADD).map((c) => c.input)).toEqual([{ title: "Writing hour", date: "2026-06-03", time: "15:00", minutes: 45, about: { app: "dev.mini.focus", task: "p1", title: "Writing hour" } }]);
  expect(line()).toEqual(["Kept free in your Schedule. Take it out"]);
  expect(said()).toBe(`Kept free in your Schedule: ${t(at(15))}.`);
  expect(document.activeElement).toBe(inside("Take it out"));
  expect(kept()).toHaveLength(1);
  // Nothing of it is in the team's room.
  expect(JSON.stringify(team.entries(KEY, "focus-plans"))).not.toMatch(/Schedule|"e1"/);
  await press(inside("Take it out"));
  expect(events).toEqual([]);
  expect(line()).toEqual(["Keep it free in Schedule"]);
  expect(kept()).toBeUndefined();
});

it("a plan that moves: what is there is said, and one press moves it too", async () => {
  schedule();
  await mount(); await open(); await press(inside("Propose"));
  await press(inside("Keep it free in Schedule"));
  const first = events[0];
  await press(inside("Change"));
  await act(async () => { const f = field("input[type=time]"); f.value = "17:00"; f.dispatchEvent(new Event("input", { bubbles: true })); }); await flush();
  await press(inside("Save"));
  expect(line()).toEqual([`Your Schedule has it for ${t(first?.start ?? 0)}. Change it there too`]);
  expect(events).toEqual([first]);
  await press(inside("Change it there too"));
  expect(events.map((e) => e.start)).toEqual([at(17)]);
  expect(line()).toEqual(["Kept free in your Schedule. Take it out"]);
  expect(kept()?.map((k) => k.eventId)).toEqual(["e2"]);
  // Changed in Schedule since: it is left alone there, the person is told, and Schedule opens on its day.
  if (events[0]) { events[0].seq = 99; events[0].start += 30 * MIN; events[0].end += 30 * MIN; }
  await act(async () => { host.emit("visibility", true); }); await flush();
  expect(line()).toEqual([`Your Schedule has it for ${t(at(17, 30))}. Change it there too`]);
  await press(inside("Change it there too"));
  expect(alerts()).toEqual(["The new time is kept free, but the one before is still in your Schedule. That event changed after it was added, so it was left on your schedule. Open Schedule"]);
  await press(inside("Open Schedule"));
  expect(host.state.opened).toEqual([{ app: "dev.mini.schedule", view: "main", params: { day: "2026-06-03", at: Date.now() } }]);
});

it("out of the plan: the time is not taken out behind the person's back, and one press does it or leaves it", async () => {
  schedule();
  await plan("a", "Asha");
  await mount();
  await press(inside("I’m in")); await press(inside("Keep it free in Schedule"));
  await press(inside("I’m in"));
  expect(events).toHaveLength(1);
  expect(said()).toBe(`You are not in for ${t(at(15))} any more. Asha still is. Your Schedule still keeps it free.`);
  expect(left()).toEqual([`You are not in for ${t(at(15))}, and your Schedule still keeps it free. Take it out Leave it`]);
  await press(inside("Take it out"));
  expect(events).toEqual([]); expect(left()).toEqual([]);
  expect(said()).toBe(`${t(at(15))} is out of your Schedule.`);
  expect(root.querySelector(".coming")?.contains(document.activeElement)).toBe(true);
  // Left where it is, Focus says no more of it.
  await press(inside("I’m in")); await press(inside("Keep it free in Schedule")); await press(inside("I’m in"));
  await press(inside("Leave it"));
  expect(events).toHaveLength(1); expect(left()).toEqual([]); expect(kept()).toBeUndefined();
});

it("a refusal is said in plain words and changes nothing; a second press while one is on its way does nothing", async () => {
  schedule();
  await plan("a", "Asha");
  await mount(); await press(inside("I’m in"));
  let decide = (_: { code: string; message: string }) => {};
  host.state.rule = (_name, waiting) => { waiting(); return new Promise((r) => { decide = r; }); };
  await press(inside("Keep it free in Schedule")); await press(inside("Keep it free in Schedule"));
  expect(line()).toEqual(["Keep it free in Schedule Waiting for your answer in Requests."]);
  await act(async () => { decide({ code: "request_denied", message: "schedule.event.create.v1 was denied" }); }); await flush();
  expect(alerts()).toEqual(["It was not kept free in your Schedule. You did not allow it."]);
  expect(host.callsTo(ADD)).toEqual([]);
  host.state.rule = undefined;
  host.state.actions.set(ADD, () => ({ created: false, message: "Schedule is still opening. Try again in a moment." }));
  await press(inside("Keep it free in Schedule"));
  expect(alerts()).toEqual(["It was not kept free in your Schedule. Schedule is still opening. Try again in a moment."]);
  expect(line()).toEqual(["Keep it free in Schedule"]);
});

it("deleted in Schedule: the line offers it again, and says nothing that is not so", async () => {
  schedule();
  await plan("a", "Asha");
  await mount(); await press(inside("I’m in")); await press(inside("Keep it free in Schedule"));
  events = [];
  // Still drawn as it was: the press finds it gone, which is what was asked for.
  await press(inside("Take it out"));
  expect(alerts()).toEqual([]);
  expect(line()).toEqual(["Keep it free in Schedule"]);
});
