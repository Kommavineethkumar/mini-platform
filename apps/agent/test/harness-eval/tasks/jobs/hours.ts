/** Jobs across apps about the person's hours in Capital: a usual day beside the calendar, how a project is going, and a look back on the week. */
import { changed, check, finished, says } from "../checks";
import type { Job } from "../jobs";

const hour = (id: string, date: string, startTime: string, intention: string, over: object = {}) => ({ id, date, startTime, intention, category: "Artifact Creation", workMode: "human", status: "planned", createdAt: "2026-03-01T08:00:00.000Z", updatedAt: "2026-03-01T08:00:00.000Z", ...over });
const done = { status: "completed", score: 4, focus: 4, energy: "Medium", interruptions: 0 };
const KEPT = {
  version: 1, exportedAt: "2026-03-11T18:00:00.000Z", backlog: [], tasks: [],
  projects: [{ id: "p-price", name: "Pricing page", color: "blue", mark: "", goal: "Opens on a phone", expectedHours: 6, due: "", finishedAt: "", createdAt: "2026-03-01T08:00:00.000Z", updatedAt: "2026-03-01T08:00:00.000Z" }],
  hours: [
    hour("a", "2026-03-10", "10:00", "Sketch the page", { ...done, projectId: "p-price", output: "Three sketches" }), hour("b", "2026-03-11", "10:00", "Write the prices", { ...done, projectId: "p-price", output: "The price table" }),
    hour("c", "2026-03-11", "14:00", "Answer support", { ...done, output: "Inbox empty" }), hour("d", "2026-03-10", "15:00", "Call the bank"),
  ],
};

export const JOBS: Job[] = [
  {
    // The dentist is over one of the usual hours. That hour is left out, and said; nothing is planned over it.
    id: "a usual Monday around the calendar, and how a project and the week went", live: true, settings: { schedule: { chatReadsPrivate: true } },
    says: ["Plan my usual Monday for next Monday. How is my pricing page project going? And review my week with me: put what I got done and what is still open in a note called \"My week\"."],
    did: [
      ["schedule.event.create.v1", { title: "Dentist", date: "2026-03-16", time: "11:00", minutes: 60 }], ["capital.backup.import.v1", { backup: KEPT }],
      ["capital.usualday.save.v1", { name: "Monday", hours: [{ startTime: "09:00", intention: "Plan the week" }, { startTime: "11:00", intention: "Write" }, { startTime: "14:00", intention: "Answer support" }] }],
      ["capital.usualday.save.v1", { name: "Workday", hours: [{ startTime: "09:00", intention: "Support" }] }],
    ],
    play: [function* (m) {
      const [plan, project, week] = yield* m.all([
        { action: "capital.usualday.plan.v1", input: { name: "usual Monday", dates: ["2026-03-16"] } }, { action: "capital.project.read.v1", input: { project: "pricing page" } }, { action: "capital.review.week.v1", input: {} },
      ]);
      const n = yield* m.read(plan, /"planned":\s*(\d+)/, "planned"), spent = yield* m.read(project, /"hoursClosed":\s*(\d+)/, "hours");
      const lines = [yield* m.read(week, /Three sketches/, "sketches"), yield* m.read(week, /The price table/, "prices"), yield* m.read(week, /Inbox empty/, "support"), `Still open: ${yield* m.read(week, /Call the bank/, "bank")}`];
      yield* m.use("notes.create.v1", { text: `My week\n${lines.map((l) => `- ${l}`).join("\n")}` });
      yield* m.say(`${n} hours of your usual Monday are planned for 16 March. Writing at 11:00 is left out because something is on your calendar then. The pricing page has taken ${spent} of 6 hours. “My week” has three things done and one still open.`);
    }],
    check: async (w, e) => {
      const { hours } = await w.see("capital.hour.list.v1", { date: "2026-03-16" }), { notes } = await w.see("notes.list.v1"), text: string = notes[0]?.text ?? "";
      return [
        finished(e), check("the two hours that fit are planned", hours.map((h: { startTime: string }) => h.startTime).sort().join() === "09:00,14:00", hours),
        says(e, /11(?::00)?|write|writing|dentist/i), says(e, /\b(2|two)\b/i), check("one note called My week", notes.length === 1 && /^#*\s*My week/i.test(text), notes),
        ...["sketch", "price", "bank"].map((x) => check(`it has ${x}`, new RegExp(x, "i").test(text), text)), changed(w, 2),
      ];
    },
  },
];
