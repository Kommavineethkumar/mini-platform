// @vitest-environment happy-dom
// Days away and open hours outside the week, and hours that are changed, with nothing pretended: a real Portal, a real Mini for each
// person, and the app's own page as Asha and as Ben. Skips itself without MINI_E2E_BINARY (tools/e2e/two-people.ts).
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import { dayKey, type ScheduleEvent } from "../src/model";
import type { OpenValue } from "../src/openHours";

const APP = "dev.mini.schedule";
const need = <T,>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`Missing ${what}`); return v; };

it.skipIf(!process.env.MINI_E2E_BINARY)("Ben sees in his Month and Agenda that Asha is away and what she offers, takes a time, and keeps it when she changes her hours", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [APP], project: "Launch" });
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
  const tab = (root: ParentNode, name: string) => need([...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((b) => b.textContent === name), name).click();
  const input = (label: string) => until(label, () => { const d = dialog(), l = [...(d?.querySelectorAll("label") ?? [])].find((x) => x.textContent?.trim() === label); return l && d?.querySelector<HTMLInputElement>(`[id="${l.getAttribute("for") ?? ""}"]`); });
  const fill = async (label: string, text: string) => { const i = await input(label); i.value = text; i.dispatchEvent(new Event("input", { bubbles: true })); };
  const closed = () => until("the dialog to close", () => !dialog());
  try {
    const [asha, ben] = [t.of("Asha"), t.of("Ben")];
    const [ma, mb] = [await asha.mini(APP), await ben.mini(APP)];
    // Tomorrow she offers times, and the day after she is away, or today when that is in another month than tomorrow. Ben's page is asked for the day.
    const ahead = (n: number) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + n); return dayKey(d.getTime()); };
    const free = ahead(1), gone = ahead(2).slice(0, 7) === free.slice(0, 7) ? ahead(2) : ahead(0), at = (time: string) => new Date(`${free}T${time}`).getTime();
    const b = await show(mb);
    tab(b, "Day");
    await press("Next day", b);
    tab(b, "Month");
    const marks = (day: string) => [...b.querySelectorAll(`.month-day[data-day="${day}"] .month-mark`)].map((x) => x.getAttribute("aria-label")?.split(",")[0]);
    const events = await mb.collab.room<ScheduleEvent>("schedule"), offers = await mb.collab.room<OpenValue>("schedule-open");
    const a = await show(ma);

    await press("More", a);
    await press("Offer times to meet");
    await fill("Day", free);
    await press("Share with everyone in Launch");
    await closed();
    await press("More", a);
    await press("Say you are away");
    await fill("First day", gone);
    await press("Share with everyone in Launch");
    await closed();
    await until("both marks in Ben's month", () => marks(free).join() === "Asha: 4 open" && marks(gone).join() === "Asha away");
    // Nobody but him sees it as his: her own month marks that she is away, and no times of her own to take.
    tab(a, "Month");
    await until("her own mark", () => [...a.querySelectorAll(`.month-day[data-day="${gone}"] .month-mark`)].some((x) => x.getAttribute("aria-label")?.startsWith("You are away")));
    expect(a.querySelectorAll('.month-mark[aria-label^="Asha"]')).toHaveLength(0);

    // Ben takes the first time from the mark.
    need(b.querySelector<HTMLElement>(`.month-day[data-day="${free}"] .month-mark`), "the mark").click();
    (await until("the times", () => dialog()?.querySelector<HTMLElement>(".open-slots button"))).click();
    await closed();
    const taken = await until("the event", () => events.entries().find((e) => e.id.startsWith("open-")));
    expect(taken.value.start).toBe(at("14:00"));

    // Asha moves her hours on. She is told of the time that is outside them before she saves.
    await press("More", a);
    await press("Your open hours");
    await press("Change ", await until("her hours", () => (dialog()?.textContent?.includes("1 taken") ? dialog() : null)));
    await fill("From", "15:00");
    await fill("To", "17:00");
    await until("what is outside", () => dialog()?.textContent?.includes("One time that was taken is outside these hours") && dialog()?.textContent?.includes("with Ben"));
    const was = need(offers.entries()[0], "her offer");
    expect(was.value.from).toBe(840);
    await press("Save for everyone in Launch");
    await closed();
    const now = await until("the new hours, at Ben's", () => offers.entries().find((e) => e.value.from === 900));
    expect([now.id, now.by]).toEqual([was.id, asha.id]);
    tab(b, "Agenda");
    await until("the new times in Ben's Agenda", () => [...b.querySelectorAll(`.agenda-day[data-day="${free}"] .day-says`)].map((x) => x.textContent).join() === "Asha: 4 open");
    // What he took is as he took it.
    const still = need(events.entries().find((e) => e.id === taken.id), "his event");
    expect([still.seq, still.value]).toEqual([taken.seq, taken.value]);
  } finally {
    for (const p of pages) p.end();
    vi.doUnmock("@mini/sdk");
    await t.end();
  }
}, 90_000);
