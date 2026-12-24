// @vitest-environment happy-dom
// Say whether you are coming, with nothing pretended: a real Portal, a real Mini for each person, and the app's own page as
// Ben, as Asha and as Vic, who may only view. Skips itself without MINI_E2E_BINARY (tools/e2e/two-people.ts).
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import type { ScheduleEvent } from "../src/model";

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

    // The Portal says who wrote an entry: one that Ben puts under Asha's id is nobody's answer.
    const benEntry = need(forBen.entries()[0], "Ben's entry");
    await forBen.update(benEntry.id.replace(ben.id, asha.id), { ...benEntry.value });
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
