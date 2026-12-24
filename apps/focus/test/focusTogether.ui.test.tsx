// @vitest-environment happy-dom
// Focus together at a time, one page at a time: proposing, being in and out, and the one line when the time comes.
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
const at = (h: number, m = 0, s = 0, day = 3) => new Date(2026, 5, day, h, m, s).getTime();
const NOW = at(14, 0, 20), THREE = at(15);
const plain = (s: string | null | undefined) => s?.replace(/[\u00a0\u202f]/g, " ");
const t = (ms: number) => plain(timeOfDay(ms)) ?? "";
let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 4; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const mount = async (into = root) => { await act(async () => { render(<App />, into); }); await flush(); };
const buttons = (from: Element = root) => [...from.querySelectorAll<HTMLButtonElement>("button")];
const press = async (b: HTMLButtonElement | null | undefined) => { if (!b) throw new Error("No such button"); await act(async () => { b.focus(); b.click(); }); await flush(); };
const inside = (text: string, from: Element = root) => buttons(from.querySelector(".in-focus") ?? document.createElement("i")).find((b) => b.textContent?.trim().startsWith(text));
const cta = () => root.querySelector<HTMLButtonElement>(".cta");
const open = () => press(inside("Propose a time"));
const form = () => root.querySelector<HTMLElement>("fieldset[aria-label='Propose a time to focus together']");
const field = (sel: string) => { const f = form()?.querySelector<HTMLInputElement>(sel); if (!f) throw new Error(`No ${sel}`); return f; };
const time = () => field("input[type=time]"), day = () => field("label:nth-child(2) select"), length = () => field("label:nth-child(3) select"), words = () => field(".note-field input");
const put = async (f: HTMLInputElement, v: string) => { await act(async () => { f.value = v; f.dispatchEvent(new Event(f.tagName === "SELECT" ? "change" : "input", { bubbles: true })); }); await flush(); };
const key = async (k: string, on: Element) => { await act(async () => { on.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await flush(); };
const clash = () => plain(root.querySelector(".propose-clash")?.textContent);
const lines = (from: Element = root) => [...from.querySelectorAll(".coming li .coming-line")].map((l) => [...l.children].map((c) => plain(c.textContent)).join(" | "));
const due = () => plain(root.querySelector(".coming-due .in-focus-line")?.textContent);
const entries = () => team.entries(KEY, "focus-plans");
const plan = (who: string, name: string, o: { tag?: string; start?: number; minutes?: number; words?: string; id?: string } = {}) =>
  act(async () => { team.plan(who, o.tag ?? "p1", { start: o.start ?? THREE, minutes: o.minutes ?? 45, words: o.words ?? "", name }, { ...(o.id ? { id: o.id } : {}) }); });
const pass = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); await flush(); };
const goTo = (ms: number) => pass(ms - Date.now());
const said = () => plain([...root.querySelectorAll(".in-focus [role=status]")].map((p) => p.textContent).filter(Boolean).join(" | "));
const session = () => host.store(WS).get("focus.session") as { title: string; durationMin: number; endsAt: string };

beforeEach(() => {
  host.reset(); team.reset();
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: NOW });
  host.state.context = { workspace: WS, account: "acc", org: "org" };
  team.state.scope = team.team();
  root = document.createElement("div"); document.body.append(root);
  document.hasFocus = () => true;
});
afterEach(() => { act(() => { render(null, root); }); document.body.replaceChildren(); vi.useRealTimers(); });

it("a personal workspace shows nothing of it and opens no room", async () => {
  host.state.context = { workspace: "local:one" };
  team.state.scope = { ...team.team(), kind: "personal", key: "p:local:one", workspaceId: "local:one", role: "owner", capabilities: { canRead: true, canWrite: true, canArrange: true, isPersonal: true } };
  await mount();
  expect(root.textContent).not.toMatch(/together|Propose/);
  expect(team.state.opened).toBe(0);
});

it("proposes in place with the next half hour and the length Start would use, says who sees it, and shares nothing else", async () => {
  await mount();
  await open();
  expect(document.activeElement).toBe(time());
  expect([time().value, day().value, length().value]).toEqual(["14:30", "0", "25"]);
  const about = time().getAttribute("aria-describedby")?.split(" ").map((id) => document.getElementById(id)?.textContent).join("");
  expect(about).toBe("Everyone in Studio sees this with your name, and you are in. Nothing starts by itself.");
  await put(time(), "15:00"); await put(length(), "45"); await put(words(), "  Writing   hour ");
  await press(inside("Propose"));
  expect(entries()).toEqual([{ id: expect.stringMatching(/^[a-z0-9]+:me1$/), by: "me1", start: THREE, minutes: 45, words: "Writing hour", name: "Ben" }]);
  expect(form()).toBeNull();
  expect(document.activeElement).toBe(inside("Propose a time"));
  expect(lines()).toEqual([`${t(THREE)}, 45 min | Writing hour | Only you are in`]);
  expect(said()).toBe(`Proposed for ${t(THREE)}. You are in.`);
  // The wider choice stays off, and nothing began.
  expect(root.querySelector(".in-focus [role=switch]")?.getAttribute("aria-checked")).toBe("false");
  expect(team.entries()).toEqual([]);
  expect(host.callsTo("focus.session.start.v1")).toEqual([]);
  // Nobody else is in: one press, and it is as if it had never been.
  await press(inside("Take it back"));
  expect(entries()).toEqual([]);
  expect(root.querySelector(".in-focus h2")).toBeNull();
  expect(document.activeElement).toBe(inside("Propose a time"));
  expect(said()).toBe(`Your plan for ${t(THREE)} is taken back.`);
});

it("works by keyboard, is closed by Escape, and one Enter sends one plan", async () => {
  await mount();
  await open();
  await key("Escape", words());
  expect(form()).toBeNull();
  expect(document.activeElement).toBe(inside("Propose a time"));
  await open();
  let go = () => {};
  team.state.gate = new Promise((r) => { go = r; });
  await key("Enter", words());
  expect(form()).toBeNull();
  go(); await flush();
  expect(entries()).toHaveLength(1);
});

it("a time that has passed is tomorrow's and shown so, and an empty one is asked for", async () => {
  await mount();
  await open();
  await put(time(), "09:00");
  expect(day().value).toBe("1");
  expect(day().querySelector("option")?.hasAttribute("disabled")).toBe(true);
  // Typing on to a time still to come goes back to what was chosen.
  await put(time(), "19:00");
  expect(day().value).toBe("0");
  await put(time(), "");
  await press(inside("Propose"));
  expect(root.querySelector(".note-problem")?.textContent).toBe("Choose a time.");
  expect(entries()).toEqual([]);
  await put(time(), "14:01");
  await act(async () => { vi.setSystemTime(NOW + 2 * MIN); });
  await press(inside("Propose"));
  expect(entries()).toEqual([]);
  expect(root.querySelector(".note-problem")?.textContent).toContain("has passed today, so this is for tomorrow now.");
  await press(inside("Propose"));
  expect(entries()).toMatchObject([{ start: at(14, 1, 0, 4) }]);
  expect(lines()[0]).toMatch(/^Tomorrow at /);
});

it("warns in one line of an event or a plan at that time, and asks Schedule once for each day", async () => {
  const LIST = "schedule.events.list.v1";
  host.state.actions.set(LIST, (i) => ({ events: i.from === "2026-06-03" ? [{ title: "Design review", start: "2026-06-03T14:45", end: "2026-06-03T15:15", yours: true }] : [{ title: "All hands", start: "2026-06-04T15:00", end: "2026-06-04T16:00" }] }));
  await mount();
  // The times that suit are asked for apart from this, once for both days (keepFree.ui.test.tsx).
  const oneDay = () => host.callsTo(LIST).filter((c) => c.input.from === c.input.to), before = oneDay().length;
  await open();
  expect(clash()).toBe(`You have Design review at ${t(at(14, 45))}.`);
  await put(time(), "15:30");
  expect(clash()).toBe("");
  await put(time(), "15:00");
  expect(clash()).toBe(`You have Design review at ${t(at(14, 45))}.`);
  expect(oneDay()).toHaveLength(before + 1);
  expect(host.callsTo(LIST)).toHaveLength(before + 2);
  await put(day(), "1");
  expect(clash()).toBe(`All hands is on the team schedule at ${t(at(15, 0, 0, 4))}.`);
  await put(day(), "0");
  await plan("a", "Asha");
  expect(clash()).toBe(`Asha is in for ${t(THREE)} already.`);
  // It only says so.
  await press(inside("Propose"));
  expect(entries()).toHaveLength(2);
});

it("I’m in is one press, says who sees it, and is taken back with one press; the plan stays with the others", async () => {
  await mount();
  await plan("a", "Asha", { words: "Writing hour" });
  expect(lines()).toEqual([`${t(THREE)}, 45 min | Writing hour | Asha is in`]);
  const chip = inside("I’m in");
  expect(chip?.getAttribute("aria-pressed")).toBe("false");
  expect(plain(chip?.getAttribute("aria-label"))).toBe(`I’m in for ${t(THREE)}, 45 minutes, with Asha`);
  expect(document.getElementById(chip?.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Being in shows everyone in Studio your name on that plan, and nothing about your timer.");
  await press(chip);
  expect(entries()).toMatchObject([{ id: "p1:a" }, { id: "p1:me1", by: "me1", start: THREE, minutes: 45, words: "Writing hour", name: "Ben" }]);
  expect(lines()[0]).toContain("You and Asha are in");
  expect(document.activeElement).toBe(chip);
  expect(chip?.getAttribute("aria-pressed")).toBe("true");
  expect(root.querySelector(".in-focus [role=switch]")?.getAttribute("aria-checked")).toBe("false");
  await press(chip);
  expect(entries().map((e) => e.id)).toEqual(["p1:a"]);
  expect(said()).toBe(`You are not in for ${t(THREE)} any more. Asha still is.`);
  expect(document.activeElement).toBe(chip);
});

it("the proposer can be out like anyone else: those who are left keep the plan and hear of it", async () => {
  await mount();
  await plan("a", "Asha");
  await press(inside("I’m in"));
  const chip = document.activeElement;
  await plan("c", "Cara");
  expect(said()).toBe(`Cara is in for ${t(THREE)}.`);
  await act(async () => { team.drop("p1:a", KEY, "focus-plans"); });
  expect(said()).toBe(`Asha is not in for ${t(THREE)} any more.`);
  expect(lines()).toEqual([`${t(THREE)}, 45 min | You and Cara are in`]);
  await act(async () => { team.drop("p1:c", KEY, "focus-plans"); });
  expect(lines()).toEqual([`${t(THREE)}, 45 min | Only you are in`]);
  // The same button all along, so the keyboard never left it.
  expect(document.activeElement).toBe(chip);
  expect(chip?.textContent).toBe("Take it back");
  await goTo(THREE + 100);
  expect(due()).toBe(`Your block starts now, and ends at ${t(THREE + 45 * MIN)}`);
});

it("when the time comes: one line, said once, one press, and a block that ends with everyone’s", async () => {
  await mount();
  await plan("a", "Asha"); await plan("b", "Bo"); await plan("x", "Xi", { tag: "p2" });
  await press(inside("I’m in"));
  expect(lines()).toHaveLength(2);
  await goTo(THREE + 100);
  // The one the person is not in simply goes.
  expect(lines()).toEqual([]);
  expect(due()).toBe(`Your block with Asha and Bo starts now, and ends at ${t(THREE + 45 * MIN)}`);
  expect(said()).toContain("Your block with Asha and Bo starts now.");
  expect(session()).toBeUndefined();
  await press(inside("Start"));
  expect(session()).toMatchObject({ title: "Focus with Asha and Bo", durationMin: 45 });
  expect(due()).toBeUndefined();
  expect(document.activeElement).toBe(root.querySelector(".stage-card.timer"));
  // Started, then stopped: they are not asked again.
  await press(buttons().find((b) => b.textContent === "Cancel"));
  expect(due()).toBeUndefined();
  expect(cta()).not.toBeNull();
});

it("opened ten minutes late: the line says when it began, and the block still ends with the others’", async () => {
  await plan("a", "Asha", { words: "Writing hour" }); await plan("me1", "Ben", { words: "Writing hour" });
  vi.setSystemTime(THREE + 10 * MIN + 30_000);
  await mount();
  expect(due()).toBe(`Your block with Asha started at ${t(THREE)}, and ends at ${t(THREE + 45 * MIN)}`);
  await press(inside("Start"));
  expect(session()).toMatchObject({ title: "Writing hour", durationMin: 35 });
  expect(Math.floor(Date.parse(session().endsAt) / MIN)).toBe((THREE + 45 * MIN) / MIN);
});

/** Back to the window: the timer is asked for again, and the answer comes when `answer` is called. */
const backWithSlowTimer = async (answers: () => Promise<unknown>) => {
  const call = host.mini.call;
  let answer = () => {};
  const come = new Promise<void>((ok) => { answer = ok; });
  host.mini.call = (async (name: string, input?: Record<string, unknown>) => {
    if (name !== "focus.session.status.v1") return call(name, input);
    await come;
    await answers();
    return call(name, input);
  }) as typeof host.mini.call;
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  return { answer: async () => { await act(async () => { answer(); }); await flush(); }, end: () => { host.mini.call = call; } };
};

it("Start pressed while the timer is asked for again starts one block once the answer is here", async () => {
  await plan("a", "Asha"); await plan("me1", "Ben");
  vi.setSystemTime(THREE + 2_000);
  await mount();
  const back = await backWithSlowTimer(async () => {});
  try {
    await press(inside("Start")); await press(inside("Start"));
    expect(session()).toBeUndefined();
    await back.answer();
    expect(session()).toMatchObject({ title: "Focus with Asha", durationMin: 45 });
    expect(host.callsTo("focus.session.start.v1")).toHaveLength(1);
  } finally { back.end(); }
});

it("Start pressed then does nothing when there is no answer, and does not go later by itself", async () => {
  await plan("a", "Asha"); await plan("me1", "Ben");
  vi.setSystemTime(THREE + 2_000);
  await mount();
  let broken = true;
  const back = await backWithSlowTimer(async () => { if (broken) throw new Error("No answer"); });
  try {
    await press(inside("Start"));
    await back.answer();
    expect(root.textContent).toContain("No answer");
    broken = false;
    await press(buttons().find((b) => b.textContent === "Try again"));
    expect(session()).toBeUndefined();
    await press(inside("Start"));
    expect(session()).toMatchObject({ durationMin: 45 });
  } finally { back.end(); }
});

it("a plan that passes simply goes, and Not this time takes it away at once", async () => {
  await plan("a", "Asha"); await plan("me1", "Ben");
  await mount();
  await goTo(THREE + 100);
  await goTo(THREE + 36 * MIN + 100);
  expect(due()).toBeUndefined();
  await plan("a", "Asha", { tag: "p2", start: at(16) }); await plan("me1", "Ben", { tag: "p2", start: at(16) });
  await goTo(at(16, 2));
  await press(inside("Not this time"));
  expect(due()).toBeUndefined();
  expect(entries().map((e) => e.id)).not.toContain("p2:me1");
  expect(document.activeElement).not.toBe(document.body);
  expect(session()).toBeUndefined();
});

it("asks nothing while a block of one’s own runs, and offers what is left of the plan after it", async () => {
  await plan("a", "Asha"); await plan("me1", "Ben");
  await mount();
  await goTo(at(14, 50, 10));
  await press(cta());
  expect(root.querySelector(".coming, .coming-due")).toBeNull();
  await goTo(at(15, 5));
  expect(due()).toBeUndefined();
  await press(buttons().find((b) => b.textContent === "Finish early"));
  expect(due()).toContain("Your block with Asha started at");
  // Another block of one's own is an answer too: after it, nothing is asked.
  await press(cta());
  await press(buttons().find((b) => b.textContent === "Finish early"));
  expect(due()).toBeUndefined();
});

it("does not offer Join beside the plan it would be the same block as", async () => {
  await plan("a", "Asha"); await plan("me1", "Ben");
  await mount();
  await goTo(THREE + 20_000);
  await act(async () => { team.put("a", { name: "Asha", until: THREE + 45 * MIN + 5_000, from: "pc" }); team.put("c", { name: "Cara", until: THREE + 60 * MIN, from: "pc" }); });
  expect(buttons().filter((b) => b.textContent === "Join").map((b) => plain(b.getAttribute("aria-label")))).toEqual([`Join Cara until ${t(THREE + 60 * MIN)}`]);
});

it("someone who may only look sees the plans and nothing to press, and nothing at all when there are none", async () => {
  team.state.scope = team.team({ role: "viewer" });
  await mount();
  expect(root.querySelector(".in-focus")).toBeNull();
  await plan("a", "Asha");
  expect(lines()).toEqual([`${t(THREE)}, 45 min | Asha is in`]);
  expect(root.querySelectorAll(".in-focus button")).toHaveLength(0);
  expect(root.querySelector(".coming")?.textContent).not.toContain("Being in");
  expect(team.state.writes).toEqual([]);
});

it("keeps what was written when a plan is not shared, and says so once", async () => {
  await mount();
  await open();
  await put(words(), "Budget");
  team.state.refuse = new Error("down");
  await press(inside("Propose"));
  expect(words().value).toBe("Budget");
  expect(root.querySelector(".in-focus [role=alert]")?.textContent).toBe("Your plan was not shared. Try again.");
  await press(inside("Cancel"));
  await plan("a", "Asha");
  await press(inside("I’m in"));
  expect(root.querySelector(".in-focus [role=alert]")?.textContent).toBe("That was not saved. Try again.");
  expect(inside("I’m in")?.getAttribute("aria-pressed")).toBe("false");
  team.state.refuse = undefined;
  await press(inside("I’m in"));
  expect(root.querySelector(".in-focus [role=alert]")).toBeNull();
  await act(async () => { team.setStatus("offline"); });
  expect(root.querySelector(".in-focus-note")?.textContent).toBe("Mini cannot reach Studio right now, so this may be out of date.");
});

it("two windows of one person agree", async () => {
  const other = document.createElement("div"); document.body.append(other);
  await mount(); await mount(other);
  await plan("a", "Asha");
  await press(inside("I’m in"));
  expect(lines(other)).toEqual(lines());
  await press(inside("I’m in", other));
  expect(inside("I’m in")?.getAttribute("aria-pressed")).toBe("false");
  await press(inside("I’m in"));
  await goTo(THREE + 100);
  await press(inside("Start"));
  expect(other.querySelector(".coming-due")).toBeNull();
  act(() => { render(null, other); });
});

it("a half-written plan waits behind a block of one’s own and does not take the keyboard when it is back", async () => {
  await mount();
  await open();
  await put(words(), "Budget");
  await press(cta());
  expect(form()).toBeNull();
  await press(buttons().find((b) => b.textContent === "Cancel"));
  expect(words().value).toBe("Budget");
  expect(form()?.contains(document.activeElement)).toBe(false);
});

it("limits: three proposed at once, a few lines at a time, long names apart from the text, bad entries left out", async () => {
  await mount();
  for (let i = 0; i < 3; i++) await plan("me1", "Ben", { tag: `m${i}`, start: at(16 + i) });
  expect(inside("Propose")).toBeUndefined();
  expect(root.querySelector(".coming")?.textContent).toContain("You have proposed 3 times, the most at once.");
  const long = "نور".repeat(50);
  for (let i = 0; i < 6; i++) await plan(`u${i}`, i ? `Person ${i}` : long, { tag: "big" });
  await plan("eve", "Asha", { tag: "big", id: "big:asha" });
  await act(async () => { team.plan("eve", "bad", { start: THREE + 1 }); });
  expect(lines()).toHaveLength(3);
  expect(lines()[0]).toBe(`${t(THREE)}, 45 min | ${long}, Person 1 and 4 others are in`);
  expect(root.querySelector(".coming li bdi")?.textContent).toBe(long);
  await press(inside("Show 1 more"));
  expect(lines()).toHaveLength(4);
  expect(document.activeElement).toBe(inside("Show fewer"));
});

it("clears one’s own entry once the plan is long over, and nobody else’s", async () => {
  await plan("a", "Asha"); await plan("me1", "Ben");
  vi.setSystemTime(THREE + 3 * 60 * MIN);
  await mount();
  expect(entries().map((e) => e.id)).toEqual(["p1:a"]);
  expect(team.state.writes).toEqual([{ op: "del", id: "p1:me1" }]);
});

it("hands the worker the times they are in, so that the island can say when one begins", async () => {
  await plan("ben", "Ben", { words: "Writing hour" });
  await mount();
  const kept = () => (host.store(WS).get("focus.together.times") as { times: unknown[] } | undefined)?.times;
  // In none of them: nothing is told, and nothing kept.
  expect(kept()).toBeUndefined();
  await press(inside("I’m in"));
  expect(kept()).toEqual([{ start: THREE, end: THREE + 45 * MIN, words: "Writing hour", others: 1, place: KEY }]);
  await press(inside("I’m in") ?? inside("You’re in"));
  expect(kept()).toEqual([]);
});

const changing = () => root.querySelector<HTMLElement>("fieldset[aria-label='Change your plan']");
const inForm = (sel: string) => { const f = changing()?.querySelector<HTMLInputElement>(sel); if (!f) throw new Error(`No ${sel}`); return f; };
const change = () => press(inside("Change"));
const alert = () => plain(root.querySelector(".coming > [role=alert]")?.textContent);

it("whoever proposed a time moves it in place, and it is still one plan while nobody else is in", async () => {
  await plan("me1", "Ben", { words: "Writing" });
  await mount();
  await change();
  expect(document.activeElement).toBe(inForm("input[type=time]"));
  expect([inForm("input[type=time]").value, inForm("label:nth-child(2) select").value, inForm("label:nth-child(3) select").value, inForm(".note-field input").value]).toEqual(["15:00", "0", "45", "Writing"]);
  // It cannot become one that repeats, and nobody can be handed it.
  expect(changing()?.querySelectorAll("select")).toHaveLength(2);
  expect(plain(changing()?.textContent)).toContain("Everyone in Studio sees it as you save it.");
  await put(inForm("input[type=time]"), "16:00"); await put(inForm("label:nth-child(3) select"), "60");
  await press(inside("Save"));
  expect(entries()).toEqual([{ id: "p1:me1", by: "me1", start: at(16), minutes: 60, words: "Writing", name: "Ben" }]);
  expect(lines()).toEqual([`${t(at(16))}, 60 min | Writing | Only you are in`]);
  expect(said()).toBe("Your plan is saved.");
  expect(document.activeElement).toBe(inside("Change"));
  // Saved as it is, nothing is written; Escape closes it.
  const before = team.state.writes.length;
  await change(); await press(inside("Save"));
  await change(); await key("Escape", inForm("input[type=time]"));
  expect(changing()).toBeNull();
  expect(team.state.writes).toHaveLength(before);
  expect(document.activeElement).toBe(inside("Change"));
});

it("a moved plan takes nobody along: the others stay in for the old time, are told, and go along with one press", async () => {
  await plan("a", "Asha"); await plan("me1", "Ben"); await plan("c", "Cara");
  await mount();
  // Only whoever was in it first can move it.
  expect(inside("Change")).toBeUndefined();
  await act(async () => { team.entry("a", "p1:a", { start: at(16), minutes: 45, words: "", name: "Asha", was: [{ start: THREE, minutes: 45, words: "" }] }); });
  expect(said()).toBe(`Asha moved it to ${t(at(16))}.`);
  expect(lines()).toEqual([`${t(THREE)}, 45 min | You and Cara are in | Asha moved it to ${t(at(16))}. Change mine too`, `${t(at(16))}, 45 min | Asha is in`]);
  await press(inside("Change mine too"));
  expect(entries().find((e) => e.by === "me1")).toEqual({ id: "p1:me1", by: "me1", start: at(16), minutes: 45, words: "", name: "Ben" });
  expect(lines()).toEqual([`${t(THREE)}, 45 min | Cara is in`, `${t(at(16))}, 45 min | You and Asha are in`]);
  expect(said()).toBe(`You are in for ${t(at(16))}.`);
  expect(document.activeElement?.closest("li")?.textContent).toContain("You and Asha are in");
});

it("says what happens to the others before it is saved, and leaves them in what they said", async () => {
  await act(async () => { team.plan("me1", "p1", { start: THREE, name: "Ben" }, { at: NOW - MIN }); });
  await plan("a", "Asha");
  await mount();
  await change();
  expect(plain(changing()?.textContent)).toContain(`You are in for what you save here. Asha stays in for ${t(THREE)}, reads what you changed, and can change theirs with one press.`);
  await put(inForm("input[type=time]"), "15:30");
  await press(inside("Save"));
  expect(entries()).toMatchObject([{ id: "p1:me1", start: at(15, 30), was: [{ start: THREE, minutes: 45, words: "" }] }, { id: "p1:a", start: THREE }]);
  expect(lines()).toEqual([`${t(THREE)}, 45 min | Asha is in`, `${t(at(15, 30))}, 45 min | Only you are in`]);
});

it("a plan that began, was left in another window, or could not be saved while the form was open", async () => {
  await plan("me1", "Ben");
  await mount();
  await change();
  team.state.refuse = new Error("down");
  await put(inForm("input[type=time]"), "16:00");
  await press(inside("Save"));
  expect(root.querySelector(".note-problem")?.textContent).toBe("That was not saved. Try again.");
  expect(inForm("input[type=time]").value).toBe("16:00");
  team.state.refuse = undefined;
  await act(async () => { team.drop("p1:me1", KEY, "focus-plans"); });
  expect(changing()).toBeNull();
  expect(alert()).toBe("You are not in that plan any more, so nothing was changed.");
  await plan("me1", "Ben");
  await change();
  await goTo(THREE + 100);
  expect(changing()).toBeNull();
  expect(alert()).toBe("That time has begun, so nothing was changed.");
  expect(due()).toContain("Your block starts now");
});
