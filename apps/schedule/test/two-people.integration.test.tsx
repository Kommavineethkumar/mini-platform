// @vitest-environment happy-dom
// Say whether you are coming, with nothing pretended: a real Portal, a real Mini for each person, and the app's own page as
// Ben, as Asha and as Vic, who may only view. Skips itself without MINI_E2E_BINARY (tools/e2e/two-people.ts).
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import { dayKey, type ScheduleEvent } from "../src/model";
import type { TalkEntry } from "../src/talk";
import { readTurns, swapId, type TurnsValue } from "../src/turns";

const APP = "dev.mini.schedule";
const need = <T,>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`Missing ${what}`); return v; };

/** The app's page as one person: its own copy of every module, over that person's `mini`. */
async function page(mini: unknown) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (load) => ({ ...await load<object>(), mini }));
  const { render, h } = await import("preact");
  const { App } = await import("../src/App");
  const root = document.body.appendChild(document.createElement("div"));
  render(h(App, {}), root);
  const block = () => need([...root.querySelectorAll<HTMLButtonElement>(".ev-body")].find((b) => b.textContent?.includes("Planning")), "the event");
  // One dialog is open at a time, wherever it is drawn.
  const who = () => need(document.querySelector<HTMLElement>(".who"), "who is coming");
  const group = (name: string) => [...who().querySelectorAll(".who-group")].find((g) => g.querySelector(".who-label")?.textContent?.startsWith(name))?.querySelector("ul")?.textContent ?? "";
  return {
    label: () => block().getAttribute("aria-label") ?? "", block, who, group,
    open: async () => { block().click(); await until("the dialog", who); },
    close: async () => {
      document.querySelector('[role="dialog"]')?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await until("the dialog to close", () => !document.querySelector(".who"));
    },
    press: (text: string) => need([...who().querySelectorAll("button")].find((b) => b.textContent === text), text).click(),
    end: () => { render(null, root); root.remove(); },
  };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("Ben answers, Asha sees it at once, a moved event asks again, and Vic can only read", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  const pages: { end: () => void }[] = [];
  try {
    const [asha, ben, vic] = ["Asha", "Ben", "Vic"].map((n) => t.of(n)) as [ReturnType<typeof t.of>, ReturnType<typeof t.of>, ReturnType<typeof t.of>];
    const [ma, mb, mv] = await Promise.all([asha.mini(APP), ben.mini(APP), vic.mini(APP)]);
    const show = async (m: unknown) => { const p = await page(m); pages.push(p); return p; };

    // Tonight from ten to one: always still ahead, always in the week that is shown, tall enough for its words.
    const start = new Date().setHours(22, 0, 0, 0), HOUR = 3_600_000;
    const event: ScheduleEvent = { title: "Planning", kind: "meeting", start, end: start + 3 * HOUR, host: { id: asha.id, name: "Asha" }, attendees: [{ id: ben.id, name: "Ben" }] };
    const events = await ma.collab.room<ScheduleEvent>("schedule");
    const made = await events.update("plan", event);

    const b = await show(mb);
    await until("Ben to be asked", () => b.label().includes("you have not answered yet"));
    const a = await show(ma);
    await until("Asha's page", () => a.label());
    expect(a.label()).not.toContain("you have not answered yet");
    await a.open();
    expect(a.group("No answer yet")).toBe("Ben");

    // Ben's own window answers while Asha has the event open.
    const forBen = await mb.collab.room<{ answer: string }>("schedule-replies");
    await a.close();
    await b.open();
    b.press("Can’t");
    await until("Ben's answer in his page", () => b.group("Can’t") === "You");
    await b.close();
    await until("Ben's quieter event", () => b.block().closest(".ev")?.classList.contains("cant"));
    await until("Asha's page to say it", () => a.label().includes("1 coming"));
    await a.open();
    expect(a.group("Can’t")).toBe("Ben");

    // Only Asha gives her answer: the Portal takes none from Ben under her id.
    const benEntry = need(forBen.entries()[0], "Ben's entry");
    await expect(forBen.update(benEntry.id.replace(ben.id, asha.id), { ...benEntry.value })).rejects.toThrow("not_yours");
    await forBen.update(benEntry.id, { ...benEntry.value, answer: "maybe" });
    await until("Ben's second thought, live in Asha's open dialog", () => a.group("Maybe") === "Ben");
    expect(a.group("Coming")).toContain("You");
    await a.close();

    // Answering changed nothing about the event, so Asha's move from the version she had is no conflict.
    await events.update("plan", { ...event, start: start + HOUR }, { ifSeq: made.seq } as never);
    await until("Ben to be asked again", () => b.label().includes("the time changed after you answered"));
    await b.open();
    expect(b.group("Maybe")).toContain("before the time changed");
    b.press("Coming");
    await until("Ben's new answer", () => b.group("Coming").includes("You"));
    await b.close();
    await until("both coming, for Asha", () => a.label().includes("2 coming"));

    // What the Agent is told, from the copy on Asha's own device.
    const told = await until("the list action to have it", async () => {
      const out = await asha.action("schedule.events.list.v1", {});
      return out.events?.find((e: { answers?: { coming: string[] } }) => e.answers?.coming.includes("Ben"));
    });
    expect(told.answers).toEqual({ coming: ["Asha", "Ben"], maybe: [], cannot: [], noAnswer: [] });

    const v = await show(mv);
    await until("Vic to see who is coming", () => v.label().includes("2 coming"));
    await v.open();
    expect(v.who().querySelector('[role="toolbar"]')).toBeNull();
    expect(v.who().textContent).toContain("Your role can see the answers here, but not give one.");
    const forVic = await mv.collab.room<{ answer: string }>("schedule-replies");
    expect(forVic.readOnly).toBe(true);
    await expect(forVic.update("x", { answer: "yes" })).rejects.toThrow();
  } finally {
    for (const p of pages) p.end();
    vi.doUnmock("@mini/sdk");
    await t.end();
  }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("Asha shares when she is busy: Ben sees the time and nothing else, until she takes it back", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  const pages: { end: () => void }[] = [];
  /** The app as one person, driven by what is on the screen. Pages share one document, so only one has a dialog or menu open. */
  const show = async (mini: unknown) => {
    vi.resetModules();
    vi.doMock("@mini/sdk", async (load) => ({ ...await load<object>(), mini }));
    const { render, h } = await import("preact");
    const { App } = await import("../src/App");
    const root = document.body.appendChild(document.createElement("div"));
    render(h(App, {}), root);
    pages.push({ end: () => { render(null, root); root.remove(); } });
    await until("the page", () => [...root.querySelectorAll('[role="tab"]')].some((b) => b.textContent === "Day"));
    return root;
  };
  const find = (text: string, within: ParentNode = document) =>
    [...within.querySelectorAll<HTMLElement>('button, [role="tab"], [role="checkbox"], input[type="checkbox"]')].find((b) => b.getAttribute("aria-label") === text || (b.closest("label") ?? b).textContent?.trim().startsWith(text));
  const press = async (text: string, within?: ParentNode) => (await until(`“${text}”`, () => find(text, within))).click();
  const type = async (label: string, text: string) => {
    const input = await until(label, () => document.getElementById([...document.querySelectorAll("label")].find((l) => l.textContent?.trim() === label)?.getAttribute("for") ?? "") as HTMLInputElement | null);
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const closed = () => until("the dialog to close", () => !document.querySelector('[role="dialog"]'));
  const suit = () => document.querySelector(".suit")?.textContent ?? "";
  const heldFor = (root: ParentNode, name: string) => [...root.querySelectorAll(".together-col")].find((c) => c.getAttribute("aria-label") === name)?.querySelectorAll(".together-held") ?? [];
  try {
    const [asha, ben, vic] = ["Asha", "Ben", "Vic"].map((n) => t.of(n)) as [ReturnType<typeof t.of>, ReturnType<typeof t.of>, ReturnType<typeof t.of>];
    const [ma, mb, mv] = [await asha.mini(APP), await ben.mini(APP, { labsFindTime: true, labsEveryonesDay: true }), await vic.mini(APP)];
    const HOUR = 3_600_000, start = new Date().setHours(22, 0, 0, 0), tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const noon = tomorrow.setHours(12, 0, 0, 0);
    const people = { host: { id: asha.id, name: "Asha" }, attendees: [{ id: ben.id, name: "Ben" }] };
    const events = await ma.collab.room<ScheduleEvent>("schedule");
    await events.update("plan", { title: "Planning", kind: "meeting", start: noon, end: noon + HOUR, ...people });

    const forBen = await mb.collab.room<{ to: number; spans: [number, number][] }>("schedule-busy");
    const a = await show(ma);
    // Asha keeps an event to herself, by its own form, and nobody hears of it.
    await press("New event", a);
    await press("Only me");
    await type("Title", "Therapy");
    await type("Starts", "22:05");
    await type("Ends", "23:20");
    await press("Create event");
    await closed();
    expect(forBen.entries()).toEqual([]);

    // She lets them see when she is busy, from the same place.
    await press("New event", a);
    await press("Only me");
    await press("Share when I’m busy, Off");
    (await until("the choice", () => document.querySelector<HTMLElement>('.busy-choice :is(input[type="checkbox"], [role="checkbox"])'))).click();
    const got = await until("Ben to hear of it", () => forBen.entries()[0]);
    await until("the words to follow", () => document.querySelector('[role="dialog"]')?.textContent?.includes("Others here see only that you are busy then."));
    expect(got.by).toBe(asha.id);
    expect(got.value.spans).toEqual([[start, start + 1.5 * HOUR]]);
    expect(JSON.stringify(got.value)).not.toContain("Therapy");
    await press("Cancel");
    await closed();

    const b = await show(mb);
    await press("New event", b);
    await press("More options");
    await type("People", "Asha");
    await type("Starts", "23:00");
    await type("Ends", "23:45");
    await until("Find a time to say it", () => suit().includes("Asha is busy then."));
    expect(suit()).toContain("the busy times Asha shares");
    await press("Cancel");
    await closed();
    await press("Day", b);
    await press("More", b);
    await press("Everyone’s day");
    await until("the block in Asha's column", () => heldFor(b, "Asha").length === 1);
    expect(b.textContent).toContain("Busy");
    expect(b.innerHTML).not.toContain("Therapy");

    // Only Asha says when she is busy: the Portal takes nothing from Ben under her id.
    await expect(forBen.update(got.id.replace(/^[^~]+/, "another-computer"), { to: got.value.to, spans: [[noon, noon + HOUR]] })).rejects.toThrow("not_yours");
    const told = await until("the list action to have it", async () => {
      const out = await ben.action("schedule.events.list.v1", {});
      return out.othersBusy ? out : null;
    });
    const hour = (h: number, m = 0) => { const d = new Date(start); d.setHours(h, m); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`; };
    expect(told.othersBusy).toEqual([{ person: "Asha", start: hour(22), end: hour(23, 30) }]);
    expect(JSON.stringify(told)).not.toContain("Therapy");

    // Vic may only read, so there is no control.
    const v = await show(mv);
    await press("New event", v);
    await until("Vic's new event", () => document.querySelector('[role="dialog"]'));
    expect(find("Share when I’m busy")).toBeUndefined();
    const forVic = await mv.collab.room<unknown>("schedule-busy");
    expect(forVic.readOnly).toBe(true);
    await expect(forVic.update("x", { to: 1, spans: [] })).rejects.toThrow();
    await press("Cancel");
    await closed();

    // Asha takes it all back from the menu, turns it on once more, and takes that back too.
    await press("More", a);
    await press("Share when I’m busy");
    await until("Ben's page to lose the block", () => heldFor(b, "Asha").length === 0);
    expect(forBen.entries().filter((e) => e.by === asha.id)).toEqual([]);
    await press("More", a);
    await press("Share when I’m busy");
    await until("the block again", () => heldFor(b, "Asha").length === 1);
    await press("More", a);
    await press("Share when I’m busy");
    await until("nothing of Asha's", () => heldFor(b, "Asha").length === 0);
    await until("the Agent to hear nothing more", async () => !(await ben.action("schedule.events.list.v1", {})).othersBusy);
  } finally {
    for (const p of pages) p.end();
    vi.doUnmock("@mini/sdk");
    await t.end();
  }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("Asha asks which time suits, Ben answers, Asha sees it and settles, and Ben sees the event", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  const pages: { end: () => void }[] = [];
  const show = async (mini: unknown) => {
    vi.resetModules();
    vi.doMock("@mini/sdk", async (load) => ({ ...await load<object>(), mini }));
    const { render, h } = await import("preact");
    const { App } = await import("../src/App");
    const root = document.body.appendChild(document.createElement("div"));
    render(h(App, {}), root);
    pages.push({ end: () => { render(null, root); root.remove(); } });
    await until("the page", () => [...root.querySelectorAll('[role="tab"]')].some((b) => b.textContent === "Agenda"));
    return root;
  };
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
  const find = (text: string, within: ParentNode = document) =>
    [...within.querySelectorAll<HTMLElement>('button, [role="tab"]')].find((b) => b.getAttribute("aria-label")?.startsWith(text) || b.textContent?.trim().startsWith(text));
  const press = async (text: string, within?: ParentNode) => (await until(`“${text}”`, () => find(text, within))).click();
  const fill = async (label: string, text: string) => {
    const input = await until(label, () => (document.querySelector(`[aria-label="${label}"]`) ??
      document.getElementById([...document.querySelectorAll("label")].find((l) => l.textContent?.trim() === label)?.getAttribute("for") ?? "")) as HTMLInputElement | null);
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const closed = () => until("the dialog to close", () => !dialog());
  const time = (i: number) => need(document.querySelectorAll<HTMLElement>(".which-time")[i], `time ${i + 1}`);
  const says = (i: number) => time(i).textContent?.replace(/\s+/g, " ") ?? "";
  const line = (root: ParentNode) => root.querySelector(".which-line")?.textContent ?? "";
  try {
    const [asha, ben, vic] = ["Asha", "Ben", "Vic"].map((n) => t.of(n)) as [ReturnType<typeof t.of>, ReturnType<typeof t.of>, ReturnType<typeof t.of>];
    const [ma, mb, mv] = [await asha.mini(APP), await ben.mini(APP), await vic.mini(APP)];
    // Three weeks ahead, so whatever day this runs on, all three are still to come.
    const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + 21 + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    const at = (n: number, hour: number) => new Date(`${day(n)}T${String(hour).padStart(2, "0")}:00`).getTime();

    const b = await show(mb);
    const a = await show(ma);
    await press("New event", a);
    await fill("Title", "Review");
    await press("Ask which time suits");
    await fill("People", "Ben");
    for (const [i, [d, h]] of ([[0, "10:00"], [0, "15:00"], [1, "11:00"]] as const).entries()) {
      await fill(`Time ${i + 1}, date`, day(d));
      await fill(`Time ${i + 1}, starts`, h);
    }
    await until("the times to be in order", () => !document.querySelector(".which-wrong"));
    need([...need(dialog(), "the form").querySelectorAll("button")].find((x) => x.textContent === "Ask"), "Ask").click();
    await closed();
    await until("Asha's own line", () => line(a).includes("You asked which time suits: Review"));

    const events = await mb.collab.room<ScheduleEvent>("schedule");
    const forBen = await mb.collab.room<{ choices?: Record<string, string>; name: string }>("schedule-which-time");
    await until("Ben to be asked", () => line(b).includes("Asha asks which time suits: Review"));
    expect(events.entries()).toEqual([]);
    await press("Answer: Review", b);
    await until("the question", () => document.querySelectorAll(".which-time").length === 3);
    expect(find("Use this time", need(dialog(), "the question"))).toBeUndefined();
    await press("Can’t", time(0));
    await until("the first answer", () => says(0).includes("You"));
    await press("Works", time(1));
    await until("the second", () => says(1).includes("You"));
    await press("If need be", time(2));
    await until("the third", () => says(2).includes("You"));
    await press("Done");
    await closed();
    await until("Ben's line to go", () => line(b) === "");

    // The Portal takes no answer from Ben under Vic's id, and no question in Asha's name.
    const question = need(forBen.entries().find((e) => e.by === asha.id), "Asha's question");
    const id = need(question.id.split("~")[1], "its id");
    await expect(forBen.update(`a~${id}~${vic.id}`, { choices: { [at(0, 10)]: "yes" }, name: "Vic" })).rejects.toThrow("not_yours");
    await expect(forBen.update(`q~99999999-0000-0000-0000-000000000000~${asha.id}`, { ...question.value, title: "Forged" } as never)).rejects.toThrow("not_yours");

    await until("Asha to see that Ben answered", () => line(a).includes("everyone has answered"));
    expect(line(a)).not.toContain("Forged");
    await press("Choose a time: Review", a);
    await until("the answers", () => document.querySelectorAll(".which-time").length === 3);
    expect(document.querySelector(".which-best")?.textContent).toContain("It works for everyone.");
    expect(says(0)).toContain("Can’t 1 Ben");
    expect(says(0)).not.toContain("Vic");
    expect(says(1)).toContain("Best");
    await press("Use this time", time(1));
    await closed();

    const made = await until("the event, for Ben", () => events.get(id));
    expect(made.by).toBe(asha.id);
    expect(made.value).toMatchObject({ title: "Review", start: at(0, 15), end: at(0, 15) + made.value.end - made.value.start, host: { name: "Asha" }, attendees: [{ id: ben.id, name: "Ben" }] });
    await until("the question to go", () => !forBen.entries().some((e) => e.id === question.id));
    expect([line(a), line(b)]).toEqual(["", ""]);
    // Ben said it works, so he is on it as coming: from what he wrote himself, with no reply made for him.
    await until("Asha's page to count him", () => [...a.querySelectorAll(".ev-body")].some((x) => x.getAttribute("aria-label")?.includes("2 coming")));
    expect((await mb.collab.room("schedule-replies")).entries()).toEqual([]);
    const told = await until("the list action to agree", async () => {
      const out = await ben.action("schedule.events.list.v1", { from: day(0), to: day(1) });
      return out.events?.find((e: { answers?: { coming: string[] } }) => e.answers?.coming.includes("Ben"));
    });
    expect(told.answers).toEqual({ coming: ["Asha", "Ben"], maybe: [], cannot: [], noAnswer: [] });

    // Vic may only read: no way to ask, and nothing the room would take.
    const v = await show(mv);
    await press("New event", v);
    await until("Vic's new event", dialog);
    expect(find("Ask which time suits", need(dialog(), "the form"))).toBeUndefined();
    const forVic = await mv.collab.room<unknown>("schedule-which-time");
    expect(forVic.readOnly).toBe(true);
    await expect(forVic.update(`a~${id}~${vic.id}`, { choices: {}, name: "Vic" })).rejects.toThrow();
  } finally {
    for (const p of pages) p.end();
    vi.doUnmock("@mini/sdk");
    await t.end();
  }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("Asha brings what last time left and adds to it, Ben sees it live and ticks her point off, and Vic can only read", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  const pages: { end: () => void }[] = [];
  const show = async (mini: unknown) => { const p = await page(mini); pages.push(p); await until("the event", () => p.label()); return p; };
  const talk = () => need(document.querySelector<HTMLElement>(".talk"), "what to talk about");
  const list = () => [...document.querySelectorAll(".talk-row")].map((r) => r.querySelector(".mini-check, .talk-read")?.textContent?.replace(/\s+/g, " "));
  const press = (text: string) => need([...talk().querySelectorAll("button")].find((b) => b.textContent === text), text).click();
  const tick = (i: number) => need(document.querySelectorAll<HTMLElement>('.talk-row input[type="checkbox"]')[i], `point ${i + 1}`).click();
  const add = async (text: string) => {
    const area = await until("the field", () => document.querySelector<HTMLTextAreaElement>(".talk-add textarea"));
    area.value = text;
    area.dispatchEvent(new Event("input", { bubbles: true }));
    await until("what was typed", () => [...talk().querySelectorAll("button")].some((b) => b.textContent?.startsWith("Add") && !b.disabled));
    area.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  };
  try {
    const [asha, ben, vic] = ["Asha", "Ben", "Vic"].map((n) => t.of(n)) as [ReturnType<typeof t.of>, ReturnType<typeof t.of>, ReturnType<typeof t.of>];
    const [ma, mb, mv] = [await asha.mini(APP), await ben.mini(APP), await vic.mini(APP)];
    // Weekly since last week, so tonight's is the next one, and last week's is over.
    const HOUR = 3_600_000, start = new Date(Date.now() - 7 * 24 * HOUR).setHours(22, 0, 0, 0);
    const event: ScheduleEvent = { title: "Planning", kind: "meeting", start, end: start + 3 * HOUR, repeat: "weekly", host: { id: asha.id, name: "Asha" }, attendees: [{ id: ben.id, name: "Ben" }] };
    await (await ma.collab.room<ScheduleEvent>("schedule")).update("plan", event);
    const forBen = await mb.collab.room<Record<string, unknown>>("schedule-talk");
    const at = { event: "plan", start, of: start, name: "Ben" };
    const [first, second, forged] = [`~11111111-0000-0000-0000-000000000000~${ben.id}`, `~22222222-0000-0000-0000-000000000000~${ben.id}`, `~33333333-0000-0000-0000-000000000000~${asha.id}`];
    await forBen.update(`p${first}`, { ...at, text: "Hiring", at: 1 });
    await forBen.update(`p${second}`, { ...at, text: "Room", at: 2 });
    await forBen.update(`t${second}`, { done: true });
    // What he writes under Asha's id is nobody's.
    await forBen.update(`p${forged}`, { ...at, text: "Forged", at: 3 });

    // Asha brings what last week left, and adds two of her own.
    const a = await show(ma);
    await a.open();
    await until("the offer", () => [...talk().querySelectorAll("button")].some((x) => x.textContent === "Bring 1 point from last time"));
    expect(list()).toEqual([]);
    press("Bring 1 point from last time");
    await until("Ben's point, here", () => list().join() === "Hiring · Ben");
    press("Add a point");
    await add("- Budget\n- Names");
    await until("all three", () => list().join() === "Hiring · Ben,Budget · You,Names · You");
    // Ben adds one from his own window while she has it open.
    await until("the place it was brought to", () => forBen.get(`w${first}`));
    await forBen.update(`p~44444444-0000-0000-0000-000000000000~${ben.id}`, { ...forBen.get(`w${first}`)?.value, name: "Ben", text: "Launch", at: Date.now() + HOUR });
    await until("Ben's new point, live", () => list()[3] === "Launch · Ben");
    // Escape in the field would only leave the field.
    (document.activeElement as HTMLElement | null)?.blur();
    await a.close();

    // Ben sees who wrote what, and ticks Asha's point off. It is still hers.
    const room = await ma.collab.room<Record<string, unknown>>("schedule-talk");
    const budget = need(room.entries().find((e) => e.value.text === "Budget"), "Budget");
    const b = await show(mb);
    await b.open();
    await until("the points in Ben's page", () => list().join() === "Hiring · You,Budget · Asha,Names · Asha,Launch · You");
    tick(1);
    const ticked = await until("the tick to reach Asha", () => room.get(`t${budget.id.slice(1)}`));
    expect(ticked.by).toBe(ben.id);
    expect(room.get(budget.id)?.by).toBe(asha.id);
    await b.close();

    const v = await show(mv);
    await v.open();
    await until("the points in Vic's page", () => list().join() === "Hiring · Ben,Talked about: Budget · Asha,Names · Asha,Launch · Ben");
    expect(talk().querySelectorAll("button, input, textarea")).toHaveLength(0);
    const forVic = await mv.collab.room<Record<string, unknown>>("schedule-talk");
    await expect(forVic.update(`t${budget.id.slice(1)}`, { done: true })).rejects.toThrow();
  } finally {
    for (const p of pages) p.end();
    vi.doUnmock("@mini/sdk");
    await t.end();
  }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("what last week left Ben to do is at this week's time for Asha, her press marks it done where he wrote it, and Vic can only read", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  const pages: { end: () => void }[] = [];
  const show = async (mini: unknown) => { const p = await page(mini); pages.push(p); await until("the event", () => p.label()); await p.open(); return p; };
  const list = () => [...document.querySelectorAll<HTMLElement>(".talk-steps")].find((x) => x.querySelector("h4")?.textContent?.startsWith("Since last time"));
  const said = () => list()?.querySelector("h4")?.textContent;
  const words = () => [...(list()?.querySelectorAll(".talk-step-words") ?? [])].map((x) => x.textContent?.replace(/\s+/g, " ")).join();
  try {
    const [asha, ben, vic] = ["Asha", "Ben", "Vic"].map((n) => t.of(n)) as [ReturnType<typeof t.of>, ReturnType<typeof t.of>, ReturnType<typeof t.of>];
    const [ma, mb, mv] = [await asha.mini(APP), await ben.mini(APP), await vic.mini(APP)];
    const HOUR = 3_600_000, start = new Date(Date.now() - 7 * 24 * HOUR).setHours(22, 0, 0, 0), b = { id: ben.id, name: "Ben" };
    const event: ScheduleEvent = { title: "Planning", kind: "meeting", start, end: start + 3 * HOUR, repeat: "weekly", host: { id: asha.id, name: "Asha" }, attendees: [b] };
    await (await ma.collab.room<ScheduleEvent>("schedule")).update("plan", event);
    const forBen = await mb.collab.room<Record<string, unknown>>("schedule-talk"), at = { event: "plan", start, of: start, name: "Ben", who: b };
    const [first, second] = [`s~11111111-0000-0000-0000-000000000000~${ben.id}`, `s~22222222-0000-0000-0000-000000000000~${ben.id}`];
    await forBen.update(first, { ...at, text: "Book the room", at: 1 });
    await forBen.update(second, { ...at, text: "Ask the printers", at: 2 });

    const v = await show(mv);
    await until("both in Vic's page", () => words() === "Book the room · Ben,Ask the printers · Ben");
    expect(list()?.querySelectorAll("button")).toHaveLength(0);
    await v.close();

    const a = await show(ma);
    await until("both in Asha's page", () => words() === "Book the room · Ben,Ask the printers · Ben");
    need(list()?.querySelector<HTMLElement>('button[aria-haspopup="menu"]'), "More").click();
    (await until("It is done", () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent === "It is done"))).click();
    await until("one left, and one done", () => said() === "Since last time: 1 done, 1 still open" && words() === "Ask the printers · Ben,Book the room · Ben");
    await a.close();
    // His words are as he wrote them, and his own page says the same.
    expect(forBen.get(first)?.value).toMatchObject({ text: "Book the room", start });
    await show(mb);
    await until("the same in Ben's page", () => said() === "Since last time: 1 done, 1 still open" && words() === "Ask the printers · You,Book the room · You");
  } finally {
    for (const p of pages) p.end();
    vi.doUnmock("@mini/sdk");
    await t.end();
  }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("Ben writes what came of it and who does what, Asha sees it live and makes it a task for him, and Vic can only read", async () => {
  const BOARD = "dev.mini.teamboard", HOUR = 3_600_000;
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP, BOARD], project: "Launch" });
  const pages: { end: () => void }[] = [];
  const show = async (mini: unknown) => { const p = await page(mini); pages.push(p); await until("the event", () => p.label()); return p; };
  const talk = () => need(document.querySelector<HTMLElement>(".talk"), "the section");
  const find = (text: string) => [...talk().querySelectorAll("button")].find((b) => b.textContent === text);
  const press = async (text: string) => (await until(`“${text}”`, () => find(text))).click();
  const all = (what: string) => [...document.querySelectorAll(what)].map((x) => x.textContent?.replace(/\s+/g, " ").trim()).join();
  const write = async (label: string, text: string) => {
    const input = await until(label, () => document.querySelector<HTMLInputElement>(`.talk [aria-label="${label}"]`));
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 50));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  };
  try {
    const [asha, ben, vic] = ["Asha", "Ben", "Vic"].map((n) => t.of(n)) as [ReturnType<typeof t.of>, ReturnType<typeof t.of>, ReturnType<typeof t.of>];
    const [ma, mb, mv] = [await asha.mini(APP), await ben.mini(APP), await vic.mini(APP)];
    // On now, whatever the time of day is: it began this morning at the latest and goes on for hours.
    const now = Date.now(), midnight = new Date(now).setHours(0, 0, 0, 0), start = Math.max(midnight, now - 2 * HOUR);
    const event: ScheduleEvent = { title: "Planning", kind: "meeting", start, end: now + 3 * HOUR, host: { id: asha.id, name: "Asha" }, attendees: [{ id: ben.id, name: "Ben" }] };
    await (await ma.collab.room<ScheduleEvent>("schedule")).update("plan", event);
    const [forAsha, forBen] = [await ma.collab.room<Record<string, unknown>>("schedule-talk"), await mb.collab.room<Record<string, unknown>>("schedule-talk")];
    const at = { event: "plan", start, of: start };
    const pointId = `p~11111111-0000-0000-0000-000000000000~${asha.id}`;
    await forAsha.update(pointId, { ...at, text: "Launch day", at: 1, name: "Asha" });
    await until("Asha's point at Ben's", () => forBen.get(pointId));

    // Ben says what her point came to; it is ticked off with it. Then who does what.
    const b = await show(mb);
    await b.open();
    await press("What came of it?");
    await write("What came of it", "Ship on Monday");
    await until("the outcome", () => all(".talk-came") === "What came of it: Ship on Monday · You");
    await press("Add a next step");
    await write("What happens next", "Send the notes");
    await until("the step", () => all(".talk-step-words") === "Send the notes · You");
    const stepId = (await until("the step to be kept", () => forBen.entries().find((e) => e.id.startsWith("s~")))).id;
    (document.activeElement as HTMLElement | null)?.blur();
    await press("Done");
    await b.close();

    // Asha has it open while he writes another. What he writes under her id is nobody's.
    const a = await show(ma);
    await a.open();
    await until("both, in Asha's page", () => all(".talk-came") === "What came of it: Ship on Monday · Ben" && all(".talk-step-words") === "Send the notes · Ben");
    expect(forAsha.get(`t${pointId.slice(1)}`)?.by).toBe(ben.id);
    const step = need(forBen.get(stepId), "his step").value;
    await forBen.update(`s~22222222-0000-0000-0000-000000000000~${asha.id}`, { ...step, text: "Forged" });
    await forBen.update(`s~33333333-0000-0000-0000-000000000000~${ben.id}`, { ...step, text: "Book the room", at: Date.now() + HOUR, who: { id: asha.id, name: "Asha" } });
    await until("his second step, live", () => all(".talk-step-words") === "Send the notes · Ben,Book the room · You");

    // She makes the first a task: a real one on the project's board, his to do, and he sees that it is there.
    await press("Make it a task");
    await until("the task's place in her page", () => [...talk().querySelectorAll("button")].some((b) => b.textContent?.startsWith("On the Board: ")));
    const board = await t.admin("GET", `/projects/${t.project}/board`) as { tasks: { id: string; title: string; notes?: string }[] };
    const task = need(board.tasks.find((x) => x.title === "Send the notes"), "the task");
    expect(board.tasks).toHaveLength(1);
    expect(JSON.stringify(task)).toContain(ben.id);
    expect(task.notes).toContain("From “Planning”");
    await until("the link, at Ben's", () => (forBen.get(`k${stepId.slice(1)}`)?.value as { task?: string } | undefined)?.task === task.id);
    await a.close();

    // Ben finishes it on the Board. Asha opens the meeting: the step is done, and nobody had to say it here too.
    const { columns } = (await ben.action("teamboard.tasks.list.v1", {})).board as { columns: { id: string; name: string }[] };
    const last = need(columns.at(-1), "the last column");
    await ben.action("teamboard.task.update.v1", { id: task.id, column: last.id });
    // What her page asked of the Board just now answers it for half a second more (oneAsk in the kit), and all of this took less.
    await new Promise((r) => setTimeout(r, 600));
    await a.open();
    await until("done, in Asha's page", () => find("Done on the Board"));
    expect(document.querySelector(".talk-step-words.done")?.textContent).toContain("Send the notes");
    await a.close();

    // Vic reads all of it, and changes none.
    const v = await show(mv);
    await v.open();
    await until("it all, in Vic's page", () => all(".talk-came") === "What came of it: Ship on Monday · Ben" && all(".talk-step-words") === "Send the notes · Ben,Book the room · Asha");
    expect(talk().querySelectorAll("input, textarea, select")).toHaveLength(0);
    await until("what Vic may press", () => [...talk().querySelectorAll("button")].map((x) => x.textContent).join() === "Done on the Board,Copy as text");
    const forVic = await mv.collab.room<Record<string, unknown>>("schedule-talk");
    await expect(forVic.update(`s~44444444-0000-0000-0000-000000000000~${vic.id}`, { ...step })).rejects.toThrow();
  } finally {
    for (const p of pages) p.end();
    vi.doUnmock("@mini/sdk");
    await t.end();
  }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("Asha turns on taking turns, she and Ben swap and undo it, two at once end the same for both, and who leaves is out", async () => {
  const t = await team({ people: ["Asha", "Ben", "Cat", { name: "Vic", role: "viewer" }], apps: [APP, "dev.mini.teamboard"], project: "Launch" });
  const pages: { end: () => void }[] = [];
  const show = async (mini: unknown) => { const p = await page(mini); pages.push(p); await until("the event", () => p.label()); return p; };
  const turns = () => document.querySelector<HTMLElement>(".turns");
  const says = () => turns()?.querySelector(".turns-now")?.textContent ?? "";
  const find = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('.turns button, [role="menu"] button, [role="menuitem"]')].find((b) => b.textContent?.startsWith(text) && !b.disabled);
  const press = async (text: string) => (await until(`“${text}”`, () => find(text))).click();
  const told = async (who: { action: (a: string, i: unknown) => Promise<{ events?: { leads?: string }[] }> }, days: { from: string; to: string }) => (await who.action("schedule.events.list.v1", days)).events?.map((e) => e.leads).join();
  try {
    const [asha, ben, cat, vic] = ["Asha", "Ben", "Cat", "Vic"].map((n) => t.of(n)) as [ReturnType<typeof t.of>, ReturnType<typeof t.of>, ReturnType<typeof t.of>, ReturnType<typeof t.of>];
    const [ma, mb, mv] = [await asha.mini(APP), await ben.mini(APP), await vic.mini(APP)];
    // Weekly since last week, so tonight's is the next one, and last week's is over. At ten, or a little from now when it is past that.
    const soon = new Date(Date.now() + 5 * 60_000), [h, m] = soon.getHours() >= 22 ? [soon.getHours(), soon.getMinutes()] : [22, 0];
    const HOUR = 3_600_000, date = (n: number) => { const d = new Date(); d.setDate(d.getDate() + 7 * n); return d.setHours(h, m, 0, 0); };
    const start = date(-1), days = { from: dayKey(date(-1)), to: dayKey(date(3)) };
    const event: ScheduleEvent = { title: "Planning", kind: "meeting", start, end: start + HOUR, repeat: "weekly", host: { id: asha.id, name: "Asha" }, attendees: [{ id: ben.id, name: "Ben" }, { id: cat.id, name: "Cat" }] };
    await (await ma.collab.room<ScheduleEvent>("schedule")).update("plan", event);
    const [forAsha, forBen] = [await ma.collab.room<TurnsValue>("schedule-talk"), await mb.collab.room<TurnsValue>("schedule-talk")];
    const events = new Map([["plan", event]]);
    /** Who leads tonight and the two after it, as one person's own copy has it. */
    const order = (room: typeof forAsha) => { const all = readTurns(room.entries() as TalkEntry[], events, { now: Date.now() }); return [0, 1, 2].map((n) => all.of("plan", dayKey(date(n)))?.leader?.name).join(); };

    // Nothing is assigned before somebody turns it on, and then everyone sees it.
    const a = await show(ma);
    await a.open();
    expect(says()).toBe("");
    expect(a.label()).not.toContain("you lead this one");
    await press("Take turns leading");
    await press("Start taking turns");
    await until("Asha to lead tonight", () => says() === "You lead this one");
    await until("Ben to have it", () => order(forBen) === "Asha,Ben,Cat");
    expect(forBen.get("g~plan")?.by).toBe(asha.id);
    // Last week's is over, and nobody is said to have led it.
    // From the copy on her own device.
    await until("the Agent to be told", async () => await told(asha, days) === ",Asha,Ben,Cat,Asha");

    // She cannot, and trades with Ben for his next one.
    await press("Swap with…");
    await press("Ben");
    await until("the swap, for Asha", () => says() === "Ben leads" && !!turns()?.textContent?.includes("Swapped with you: you lead") && !!find("Undo the swap"));
    await a.close();
    await until("the swap, for Ben", () => order(forBen) === "Ben,Asha,Cat");

    // Ben sees it on the event and in it, and takes it back.
    const b = await show(mb);
    await until("Ben's event to say it", () => b.label().includes("you lead this one"));
    await b.open();
    expect(says()).toBe("You lead this one");
    expect(turns()?.textContent).toContain("Swapped with Asha, who leads");
    await press("Undo the swap");
    await until("the undo, for Ben", () => says() === "Asha leads");
    await b.close();
    await until("the undo, on Asha's event", () => a.label().includes("you lead this one"));
    expect(order(forAsha)).toBe("Asha,Ben,Cat");

    // At once: Asha gives tonight to Ben, and Ben gives his next one to Cat. Only the one stored first can count.
    await a.open();
    await press("Swap with…");
    const his = readTurns(forBen.entries() as TalkEntry[], events, { now: Date.now() }).of("plan", dayKey(date(1)));
    const crossing = forBen.batch([{ op: "set", id: swapId(crypto.randomUUID(), ben.id), value: { turns: need(his, "Ben's turn").key, a: 1, b: 2, from: { id: ben.id, name: "Ben" }, to: { id: cat.id, name: "Cat" }, name: "Ben", at: Date.now() } }]);
    await Promise.all([press("Ben"), crossing]);
    const ended = await until("both to have the same", () => { const [x, y] = [order(forAsha), order(forBen)]; return x === y && x !== "Asha,Ben,Cat" && turns()?.querySelector("button:not([disabled])") ? x : ""; });
    expect(["Ben,Asha,Cat", "Asha,Cat,Ben"]).toContain(ended);
    if (ended === "Asha,Cat,Ben") {
      // Hers came second, or was never made: she still leads, and is told so in words that stay.
      await until("the plain sentence", () => /Someone else changed the turns at the same moment|The turns changed a moment ago/.test(turns()?.textContent ?? ""));
      expect(says()).toBe("You lead this one");
    } else expect(says()).toBe("Ben leads");
    await a.close();

    // Vic reads who leads, and has nothing to press. The Portal would refuse it too.
    const v = await show(mv);
    await v.open();
    await until("Vic to read it", () => says() === `${ended.split(",")[0]} leads`);
    expect(turns()?.querySelectorAll("button, input")).toHaveLength(0);
    const forVic = await mv.collab.room<TurnsValue>("schedule-talk");
    await expect(forVic.batch([{ op: "del", id: "g~plan" }])).rejects.toThrow();
    await v.close();

    // Cat leaves the workspace and its project, where she has a role of her own: the first Schedule that opens after it takes her out
    // of the turns, and nobody leads silently.
    await t.admin("DELETE", `/projects/${t.project}/members/${cat.id}`);
    await t.admin("DELETE", `/workspaces/${t.workspace}/members/${cat.id}`);
    const again = await show(await asha.mini(APP));
    await until("Cat to be out for everyone", () => order(forBen) && !order(forBen).includes("Cat"), 30_000);
    expect(new Set(order(forBen).split(","))).toEqual(new Set(["Asha", "Ben"]));
    expect(await until("the Agent to know", async () => { const x = await told(asha, days); return x?.includes("Cat") ? "" : x; })).toBe(`,${order(forBen)},${order(forBen).split(",")[1]}`);

    // Turned off, nothing of it is left on the event.
    await again.open();
    await press("Change who takes turns");
    await press("Stop taking turns");
    await until("it to be off for Ben", () => !forBen.get("g~plan"));
    await until("the words to go", () => says() === "" && find("Take turns leading"));
    await again.close();
    expect(b.label()).not.toContain("you lead this one");
  } finally {
    for (const p of pages) p.end();
    vi.doUnmock("@mini/sdk");
    await t.end();
  }
}, 120_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("the key Asha's open event has opens the same event for Ben", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [APP], project: "Launch" });
  const pages: { end: () => void }[] = [];
  /** `mini` with the shared items kept here: the shell that carries them from one person to the other is not part of these tests. */
  const carried = (mini: object) => {
    const at = { item: null as { key: string; title: string } | null, named: [] as string[], open: undefined as ((key: string) => void) | undefined };
    const shared = { show: (item: typeof at.item) => { at.item = item; if (item) at.named.push(item.title); }, onOpen: (fn: (key: string) => void) => { at.open = fn; return () => { at.open = undefined; }; } };
    return { at, mini: Object.defineProperty(mini, "shared", { configurable: true, value: shared }) };
  };
  const title = () => document.querySelector<HTMLInputElement>('[role="dialog"] input')?.value;
  try {
    const [ma, mb] = [carried(await t.of("Asha").mini(APP)), carried(await t.of("Ben").mini(APP))];
    const HOUR = 3_600_000, start = new Date().setHours(22, 0, 0, 0), host = { id: t.of("Asha").id, name: "Asha" };
    const events = await (ma.mini as Awaited<ReturnType<ReturnType<typeof t.of>["mini"]>>).collab.room<ScheduleEvent>("schedule");
    await events.update("plan", { title: "Planning", kind: "meeting", start, end: start + 3 * HOUR, host, attendees: [] });
    const a = await page(ma.mini);
    pages.push(a);
    await until("Asha's page", () => a.label());
    expect(ma.at.item).toBeNull();
    await a.open();
    expect(ma.at.item).toEqual({ key: "plan", title: "Planning" });
    await a.close();
    await until("nothing to be named any more", () => ma.at.item === null);

    const b = await page(mb.mini);
    pages.push(b);
    await until("Ben's page", () => b.label());
    need(mb.at.open, "Ben's listener")("plan");
    await until("the same event, at Ben's", () => title() === "Planning");
    expect(mb.at.item).toEqual({ key: "plan", title: "Planning" });
    await b.close();
    need(mb.at.open, "Ben's listener")("not-there");
    await until("a plain word about it", () => document.body.textContent?.includes("That event is no longer on this schedule."));
    expect([ma.at.named, mb.at.named]).toEqual([["Planning"], ["Planning"]]);
  } finally {
    for (const p of pages) p.end();
    vi.doUnmock("@mini/sdk");
    await t.end();
  }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("Asha shares the days she is away, Ben sees them where they matter, Vic can only read, and they go when she deletes them", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  const pages: { end: () => void }[] = [];
  const show = async (mini: unknown) => {
    vi.resetModules();
    vi.doMock("@mini/sdk", async (load) => ({ ...await load<object>(), mini }));
    const { render, h } = await import("preact");
    const { App } = await import("../src/App");
    const root = document.body.appendChild(document.createElement("div"));
    render(h(App, {}), root);
    pages.push({ end: () => { render(null, root); root.remove(); } });
    await until("the page", () => [...root.querySelectorAll('[role="tab"]')].some((b) => b.textContent === "Agenda"));
    return root;
  };
  const dialog = () => document.querySelector<HTMLElement>('.mini-dialog[role="dialog"]');
  const find = (text: string, within: ParentNode = document) =>
    [...within.querySelectorAll<HTMLElement>('button, [role="menuitem"]')].find((b) => b.getAttribute("aria-label")?.startsWith(text) || b.textContent?.trim().startsWith(text));
  const press = async (text: string, within?: ParentNode) => (await until(`“${text}”`, () => find(text, within))).click();
  const fill = async (label: string, text: string) => {
    const input = await until(label, () => document.getElementById([...document.querySelectorAll("label")].find((l) => l.textContent?.trim() === label)?.getAttribute("for") ?? "") as HTMLInputElement | null);
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const closed = () => until("the dialog to close", () => !dialog());
  const line = (root: ParentNode) => [...root.querySelectorAll(".away-run")].map((b) => b.getAttribute("aria-label") ?? "").join();
  try {
    const [asha, ben, vic] = ["Asha", "Ben", "Vic"].map((n) => t.of(n)) as [ReturnType<typeof t.of>, ReturnType<typeof t.of>, ReturnType<typeof t.of>];
    const [ma, mb, mv] = [await asha.mini(APP), await ben.mini(APP), await vic.mini(APP)];
    const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return dayKey(d.getTime()); };
    // An event names all three, so each of them can be named to the Agent.
    const at = new Date(`${day(1)}T10:00`).getTime();
    await (await ma.collab.room<ScheduleEvent>("schedule")).update("plan", { title: "Planning", kind: "meeting", start: at, end: at + 3_600_000, host: { id: asha.id, name: "Asha" }, attendees: [{ id: ben.id, name: "Ben" }, { id: vic.id, name: "Vic" }] });

    const b = await show(mb);
    const forBen = await mb.collab.room<Record<string, unknown>>("schedule-away");
    const a = await show(ma);
    // From today on, so the first of them is in the week on screen whatever day this runs on.
    await press("More", a);
    await press("Say you are away");
    await fill("First day", day(0));
    await fill("Last day", day(2));
    await fill("Who covers for you (optional)", "Ben");
    await fill("A few words (optional)", "Dentist, then the train");
    expect(forBen.entries()).toEqual([]);
    expect(line(b)).toBe("");
    await press("Share with everyone in Launch");
    await closed();

    await until("Asha's days, in Ben's week", () => line(b).startsWith("Asha away, you cover"));
    const hers = need(forBen.entries()[0], "her entry");
    expect(hers.by).toBe(asha.id);
    expect(hers.value).toMatchObject({ from: day(0), to: day(2), name: "Asha", cover: { id: ben.id, name: "Ben" } });
    // Ben says nothing about Vic's days: the Portal takes nothing from him under Vic's id.
    await expect(forBen.update(`forged~${vic.id}`, { from: day(0), to: day(2), name: "Vic" })).rejects.toThrow("not_yours");

    // The form says so before he asks her to something on such a day.
    await press("New event", b);
    await fill("Title", "Review");
    await fill("People", "Asha, Vic");
    await fill("Date", day(1));
    const warned = await until("the warning", () => document.querySelector(".suit-clash")?.textContent);
    expect(warned).toContain("Asha is away");
    expect(warned).not.toContain("Vic");
    await fill("Date", day(3));
    await until("no warning on the day she is back", () => !document.querySelector(".suit-clash")?.textContent);
    dialog()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    if (dialog()) await press("Discard");
    await closed();

    // The Agent hears the days and who covers, and never the words.
    const list = () => ben.action("schedule.events.list.v1", { from: day(0), to: day(4) });
    const told = await until("the Agent to hear of it", async () => (await list()).away);
    expect(told).toEqual([{ person: "Asha", from: day(0), to: day(2), cover: "Ben" }]);
    expect(JSON.stringify(await list())).not.toContain("Dentist");

    // Vic may only read: the line is there, no way to say or change anything, and nothing the room would take.
    const v = await show(mv);
    await until("the line in Vic's page", () => line(v).startsWith("Asha away, Ben covers"));
    expect(find("Say you are away", v)).toBeUndefined();
    find("More", v)?.click();
    await new Promise((r) => setTimeout(r, 50));
    expect(find("Say you are away")).toBeUndefined();
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    const forVic = await mv.collab.room<Record<string, unknown>>("schedule-away");
    expect(forVic.readOnly).toBe(true);
    await expect(forVic.update(`mine~${vic.id}`, { from: day(0), to: day(0), name: "Vic" })).rejects.toThrow();

    // She takes them back, and nothing of them is left with the others.
    await press("More", a);
    await press("Your days away");
    await press("Delete ", need(await until("her list", dialog), "her list"));
    await until("nothing of hers with Ben", () => line(b) === "" && !forBen.entries().some((e) => e.by === asha.id));
    await until("the Agent to hear nothing more", async () => !(await list()).away);
  } finally {
    for (const p of pages) p.end();
    vi.doUnmock("@mini/sdk");
    await t.end();
  }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("Ben says he will be late, Asha sees it on the card at once, and it goes when he takes it back", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [APP] });
  const pages: { end: () => void }[] = [];
  try {
    const [asha, ben] = ["Asha", "Ben"].map((n) => t.of(n)) as [ReturnType<typeof t.of>, ReturnType<typeof t.of>];
    const [ma, mb] = [await asha.mini(APP), await ben.mini(APP)];
    const start = Math.ceil(Date.now() / 60_000) * 60_000 + 4 * 60_000;
    await (await ma.collab.room<ScheduleEvent>("schedule")).update("plan", { title: "Planning", kind: "meeting", start, end: start + 3_600_000, host: { id: asha.id, name: "Asha" }, attendees: [{ id: ben.id, name: "Ben" }] });
    const a = await page(ma), hers = need(document.body.lastElementChild, "Asha's page");
    pages.push(a);
    const b = await page(mb), his = need(document.body.lastElementChild, "Ben's page");
    pages.push(b);
    const press = async (text: string) => (await until(`“${text}”`, () => [...his.querySelectorAll<HTMLButtonElement>(".late button")].find((x) => x.textContent === text))).click();
    await press("I’ll be late");
    await press("10 min");
    await until("Asha to see it", () => hers.querySelector(".late")?.textContent?.includes("Ben will be about 10 min late."));
    await until("his own line", () => his.querySelector(".late")?.textContent?.includes("You will be about 10 min late."));
    await until("the list action to say it", async () => {
      const out = await asha.action("schedule.events.list.v1", {});
      return out.events?.some((e: { answers?: { late?: string[] } }) => e.answers?.late?.join() === "Ben, about 10 min");
    });
    await press("Take it back");
    await until("Asha's line to go", () => !hers.querySelector(".late")?.textContent?.includes("Ben"));
  } finally {
    for (const p of pages) p.end();
    vi.doUnmock("@mini/sdk");
    await t.end();
  }
}, 60_000);
