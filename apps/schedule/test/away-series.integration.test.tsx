// @vitest-environment happy-dom
// A repeating event that meets people's days away, with nothing pretended: a real Portal, a real Mini for each person, and the app's own
// page as Asha, who made it. Skips itself without MINI_E2E_BINARY (tools/e2e/two-people.ts).
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import type { AwayValue } from "../src/away";
import { addDays, dayKey, startOfDay, type ScheduleEvent } from "../src/model";

const APP = "dev.mini.schedule";

it.skipIf(!process.env.MINI_E2E_BINARY)("Asha is told once Ben and Cleo say they are away on a day of her daily event, leaves that day out, and it is gone for Ben too", async () => {
  const t = await team({ people: ["Asha", "Ben", "Cleo"], apps: [APP], project: "Launch" });
  let end = () => {};
  const dialog = () => document.querySelector<HTMLElement>('.mini-dialog[role="dialog"]');
  const press = async (text: string) => (await until(`“${text}”`, () => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label")?.startsWith(text) || b.textContent?.trim().startsWith(text)) && !b.disabled))).click();
  try {
    const [asha, ben, cleo] = [t.of("Asha"), t.of("Ben"), t.of("Cleo")];
    const [ma, mb, mc] = [await asha.mini(APP), await ben.mini(APP), await cleo.mini(APP)];
    const today = startOfDay(Date.now()), day = dayKey(addDays(today, 1)), noon = (at: number) => new Date(at).setHours(12, 0, 0, 0);
    const events = await ma.collab.room<ScheduleEvent>("schedule"), forBen = await mb.collab.room<ScheduleEvent>("schedule");
    await events.update("sync", { title: "Sync", kind: "meeting", start: noon(today), end: noon(today) + 3_600_000, repeat: "daily", host: { id: asha.id, name: "Asha" }, attendees: [{ id: ben.id, name: "Ben" }, { id: cleo.id, name: "Cleo" }] });
    vi.resetModules();
    vi.doMock("@mini/sdk", async (load) => ({ ...await load<object>(), mini: ma }));
    const { render, h } = await import("preact");
    const { App } = await import("../src/App");
    const root = document.body.appendChild(document.createElement("div"));
    render(h(App, {}), root);
    end = () => { render(null, root); root.remove(); };
    (await until("the views", () => [...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((b) => b.textContent === "Day"))).click();
    await press("Next day");
    const card = () => root.querySelector<HTMLElement>(`[data-day="${day}"] button[data-event="sync"]`);
    const says = () => card()?.getAttribute("aria-label")?.includes("Everyone invited is away".toLowerCase()) || card()?.getAttribute("aria-label")?.includes("Everyone invited is away");
    await until("tomorrow's", card);
    const away = async (m: typeof mb, id: string, name: string) => { await (await m.collab.room<AwayValue>("schedule-away")).update(`k1234567~${id}`, { from: day, to: day, name }); };
    await away(mb, ben.id, "Ben");
    await until("Ben's day away", () => root.querySelector(".away-run")?.textContent?.includes("Ben away"));
    // One of two is half, but it is not several: who is away is over the day already.
    expect(says()).toBe(false);
    await away(mc, cleo.id, "Cleo");
    await until("the word on her event", says);
    card()?.click();
    await until("the line in the event", () => dialog()?.querySelector(".away-most")?.textContent?.includes("Everyone invited is away on"));
    await press("Leave out this day");
    await until("the dialog to close", () => !dialog());
    await until("Ben to have it", () => forBen.get("sync")?.value.skipped?.join() === day);
    expect(card()).toBeNull();
  } finally {
    end();
    vi.doUnmock("@mini/sdk");
    await t.end();
  }
}, 60_000);
