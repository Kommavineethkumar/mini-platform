// @vitest-environment happy-dom
// Open hours with nothing pretended: a real Portal, a real Mini for each person, and the app's own page as Asha, who offers, as Ben and
// Cat, who press the same time at once, and as Vic, who may only view. Skips itself without MINI_E2E_BINARY (tools/e2e/two-people.ts).
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import { dayKey, type ScheduleEvent } from "../src/model";
import type { OpenValue } from "../src/openHours";

const APP = "dev.mini.schedule";
const need = <T,>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`Missing ${what}`); return v; };

it.skipIf(!process.env.MINI_E2E_BINARY)("Asha offers times, two people press the same one at once and one gets it, a cancelled one opens again, and Vic can only read", async () => {
  const t = await team({ people: ["Asha", "Ben", "Cat", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  const pages: { end: () => void }[] = [];
  // Each page draws its dialogs in the one document: a dialog is found by the page that opened it last, and closed before the next.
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
  const dialogs = () => [...document.querySelectorAll<HTMLElement>('.mini-dialog[role="dialog"]')];
  const find = (text: string, within: ParentNode = document) =>
    [...within.querySelectorAll<HTMLElement>('button, [role="menuitem"]')].find((b) => b.getAttribute("aria-label")?.startsWith(text) || b.textContent?.trim().startsWith(text));
  const press = async (text: string, within?: ParentNode) => (await until(`“${text}”`, () => find(text, within))).click();
  const fill = async (label: string, text: string, within: ParentNode = document) => {
    // Each page counts its own field ids from one, so two dialogs can share an id: it is looked up in its own dialog.
    const input = await until(label, () => { const l = [...within.querySelectorAll("label")].find((x) => x.textContent?.trim() === label); return l && within.querySelector<HTMLInputElement>(`[id="${l.getAttribute("for") ?? ""}"]`); });
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return input;
  };
  const closed = () => until("the dialogs to close", () => dialogs().length === 0);
  const line = (root: ParentNode) => [...root.querySelectorAll(".open-run")].map((b) => b.getAttribute("aria-label") ?? "").join();
  const slots = (d: ParentNode) => [...d.querySelectorAll<HTMLElement>(".open-slots button")];
  try {
    const [asha, ben, cat, vic] = ["Asha", "Ben", "Cat", "Vic"].map((n) => t.of(n)) as [ReturnType<typeof t.of>, ReturnType<typeof t.of>, ReturnType<typeof t.of>, ReturnType<typeof t.of>];
    const [ma, mb, mc, mv] = [await asha.mini(APP), await ben.mini(APP), await cat.mini(APP), await vic.mini(APP)];
    // Tomorrow, which may be in the week after the one on screen: the pages are asked for Day and stepped on.
    const next = new Date(); next.setDate(next.getDate() + 1);
    const key = dayKey(next.getTime()), at = (time: string) => new Date(`${key}T${time}`).getTime();
    // Asha has something of her own then. Only she knows what.
    const own = await ma.collab.room<ScheduleEvent>("schedule-private", { scope: "personal" });
    await own.update("own", { title: "Dentist", kind: "meeting", start: at("15:00"), end: at("15:20"), host: { id: asha.id, name: "Asha" }, attendees: [] });
    const tomorrow = async (root: ParentNode) => { need([...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((b) => b.textContent === "Day"), "Day").click(); await press("Next day", root); };

    const b = await show(mb), c = await show(mc);
    await tomorrow(b); await tomorrow(c);
    const forBen = await mb.collab.room<OpenValue>("schedule-open"), events = await mb.collab.room<ScheduleEvent>("schedule");
    const a = await show(ma);
    await press("More", a);
    await press("Offer times to meet");
    await fill("What it is for (optional)", "Design questions");
    await fill("Day", key);
    expect(forBen.entries()).toEqual([]);
    await press("Share with everyone in Launch");
    await closed();

    // Four times, and the one her own event covers is not among them. Why is nowhere.
    await until("her open times in Ben's day", () => line(b).startsWith("Asha: 3 open"));
    await until("and in Cat's", () => line(c).startsWith("Asha: 3 open"));
    const hers = need(forBen.entries()[0], "her offer");
    expect(hers.by).toBe(asha.id);
    expect(Object.values(hers.value.out ?? {})).toEqual([[at("15:00")]]);
    expect(JSON.stringify(hers)).not.toContain("Dentist");
    // The Portal takes nothing from Ben under Asha's id.
    await expect(forBen.update(`${"f".repeat(32)}~${asha.id}`, { ...hers.value, out: {} })).rejects.toThrow("not_yours");
    expect(line(b)).toContain("Asha: 3 open");

    // Both have the same day open and press 2 PM in the same moment.
    need(b.querySelector<HTMLElement>(".open-run"), "Ben's line").click();
    const db = await until("Ben's dialog", () => dialogs()[0]);
    need(c.querySelector<HTMLElement>(".open-run"), "Cat's line").click();
    const dc = await until("Cat's dialog", () => dialogs().find((d) => d !== db));
    await until("the times in both", () => slots(db).length === 3 && slots(dc).length === 3);
    await fill("What you would like to talk about (optional)", "From Ben", db);
    await fill("What you would like to talk about (optional)", "From Cat", dc);
    await new Promise((r) => setTimeout(r, 20));
    const [pb, pc] = [need(slots(db)[0], "2 PM for Ben"), need(slots(dc)[0], "2 PM for Cat")];
    pb.click(); pc.click();
    const left = await until("one of them to be told", () => (dialogs().length === 1 && dialogs()[0]?.textContent?.includes("a moment before you") ? dialogs()[0] : null));
    const benWon = left === dc, winner = benWon ? ben : cat, loser = benWon ? "Cat" : "Ben";
    // The loser keeps what they typed, and the other times.
    expect([...left.querySelectorAll("input")].map((i) => i.value)).toEqual([`From ${loser}`]);
    await until("the two that are left", () => slots(left).length === 2);
    const made = () => events.entries().filter((e) => e.id.startsWith("open-"));
    await until("one event", () => made().length === 1);
    const event = need(made()[0], "the event");
    expect(event.by).toBe(winner.id);
    expect(event.value).toMatchObject({ start: at("14:00"), end: at("14:30"), host: { id: winner.id }, attendees: [{ id: asha.id, name: "Asha" }], notes: `From ${benWon ? "Ben" : "Cat"}` });
    slots(left)[0]?.click();
    await closed();
    await until("the other's own time", () => made().length === 2);
    await until("one left, for both", () => line(b).startsWith("Asha: 1 open") && line(c).startsWith("Asha: 1 open"));

    // Vic sees the time and has nothing to press.
    const v = await show(mv);
    await tomorrow(v);
    await until("the line in Vic's day", () => line(v).startsWith("Asha: 1 open"));
    need(v.querySelector<HTMLElement>(".open-run"), "Vic's line").click();
    const dv = await until("Vic's dialog", () => dialogs()[0]);
    expect(dv.textContent).toContain("Your role can see these times, but not take one.");
    expect(slots(dv)).toEqual([]);
    await press("Close", dv);
    await closed();

    // Asha cancels the first with the event's own delete, and moves the second to the evening: both times open again.
    const forAsha = await ma.collab.room<ScheduleEvent>("schedule");
    const second = await until("both events with Asha", () => (forAsha.entries().filter((e) => e.id.startsWith("open-")).length === 2 ? forAsha.entries().find((e) => e.id.startsWith("open-") && e.id !== event.id) : null));
    await forAsha.batch([{ op: "del", id: event.id }]);
    await forAsha.update(second.id, { ...second.value, start: at("20:00"), end: at("20:30") }, { ifSeq: second.seq });
    await until("three open again", () => line(b).startsWith("Asha: 3 open") && line(c).startsWith("Asha: 3 open"));
    // The moved event keeps its id, and the time it left can still be taken.
    need(b.querySelector<HTMLElement>(".open-run"), "Ben's line").click();
    const again = await until("Ben's dialog again", () => dialogs()[0]);
    (await until("2:30 PM", () => slots(again)[1])).click();
    await closed();
    await until("a second event from that time", () => made().some((e) => e.id === `${second.id}-1` && e.value.start === at("14:30")));

    // She stops. Nobody can take one any more, and what was taken stays.
    await press("More", a);
    await press("Your open hours");
    await press("Stop offering ");
    await until("nothing offered", () => line(b) === "" && line(c) === "");
    expect(made()).toHaveLength(2);
  } finally {
    for (const p of pages) p.end();
    vi.doUnmock("@mini/sdk");
    await t.end();
  }
}, 90_000);
