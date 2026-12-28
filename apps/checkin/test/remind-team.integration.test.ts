// The reminder in a shared project, against a real Portal and host (tools/e2e/two-people.ts): it goes by the person's own
// check-ins and tasks there, names the project, and is set, answered and kept by that person's Mini alone.
import { expect, it } from "vitest";
import { team } from "../../../tools/e2e/two-people";
import { buttonId, readButton } from "../src/remind";

const APP = "dev.mini.checkin", BOARD = "dev.mini.teamboard", FOCUS = "dev.mini.focus";
const words = (done: string) => `## Completed\n${done}\n\n## Up next\nNone\n\n## Blockers\nNone`;
it.skipIf(!process.env.MINI_E2E_BINARY)("reminds each person of their own check-in, by the project's name", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [APP, BOARD, FOCUS], project: "Website" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), [a, b] = await Promise.all([asha.mini(APP), ben.mini(APP)]);
    const run = (m: typeof a) => m.call("checkin.remind.run.v1", { id: t.project });
    for (const m of [a, b]) expect(await m.call("checkin.remind.set.v1", { days: [1, 2, 3, 4, 5], time: "17:30" })).toMatchObject({ words: expect.stringMatching(/^Weekdays at /), reminder: { id: t.project, place: { name: "Website", project: t.project } } });
    expect(await run(a)).toEqual({ shown: false, why: "nothing_new" });

    const path = `projects/${t.project}`;
    await a.portal.request(asha.account, "POST", `${path}/tasks`, { title: "Very private title", column: "done", assignee: `user:${asha.id}` });
    const shown = await run(a);
    expect(shown).toMatchObject({ shown: true, card: { title: "Time to check in on Website", subtitle: "1 thing finished in the last 7 days" } });
    expect(JSON.stringify(shown)).not.toContain("private title");
    // Ben has finished nothing here, and what Asha did is not his to report.
    expect(await run(b)).toEqual({ shown: false, why: "nothing_new" });

    // The button carries enough to be answered from any other workspace of the same person.
    const button = readButton(buttonId("later", a.context));
    expect(button?.context).toEqual({ account: a.context.account, workspace: a.context.workspace });
    expect(await a.call("checkin.remind.answer.v1", { answer: "later" }, { context: button!.context! })).toMatchObject({ place: { project: t.project } });

    await b.portal.request(ben.account, "POST", `${path}/updates`, { health: "on_track", body: words("- Ben's own"), syncProjectHealth: false });
    expect(await run(a)).toMatchObject({ shown: true }); // someone else's check-in is not hers
    await a.call("checkin.post.v1", { done: "- Mine", health: "on_track" });
    expect(await run(a)).toEqual({ shown: false, why: "checked_in" });
    await a.call("checkin.remind.off.v1", {});
    expect(await run(a)).toEqual({ shown: false, why: "gone" });
    expect(await run(b)).toEqual({ shown: false, why: "checked_in" });
  } finally { await t.end(); }
}, 180_000);
