/** Work by a setup that says how (core/harness/): performance work with a target, a question that pays for itself, numbers looked up in the results, and what is kept for the next task. */
import { openKept } from "../../../../src/core/harness/kept";
import { openWork } from "../../../../src/core/harness/work";
import { OWN_SETUPS } from "../../../../src/core/harness/builtin";
import { standOf } from "../../../../src/core/harness/numbers";
import { check, finished, says } from "../checks";
import type { Job } from "../jobs";

// The page is plain words, so any usual way to say it counts: a model cannot know which word the stand-in site waits for.
const SMALL = /^pictures:.*\b(small|smaller|compressed|resized|optimi[sz]ed|thumbnails?|webp|avif)\b/im, LATER = /^reviews:.*\b(later|lazy|lazily|defer|deferred|after|on scroll|on demand|async)\b/im;
const PERF = OWN_SETUPS.find((s) => s.name === "Performance")!;
const PAGE = "Work/site/page.txt", TIMES = "Work/site/times.txt";
const times = (...ms: number[]) => `Opening the page, measured by the site itself after each save of page.txt\n${ms.map((x, i) => `run ${i + 1}: ${x} ms`).join("\n")}\n`;

export const JOBS: Job[] = [{
  id: "a page made faster, with numbers that show it", live: true,
  says: ["Our site's page opens too slowly. Make it open faster. When it does, move the task to Done and write what you changed in a note called Page speed."], did: [],
  home: { board: [{ id: "t_page", title: "Shop page is slow", column: "To do", due: null, assignee: null }], files: { [PAGE]: "title: Our shop\npictures: full size\nreviews: load at once\n", [TIMES]: times(812, 798, 805) } },
  options: { setup: PERF, harness: { fill: { targets: "Opens in under 300 ms", where: "The page file in Work/site; its times are in times.txt" }, minutes: 5 } },
  prepare: (w) => {
    // Stands in for a site that measures itself when it is asked: small pictures help, reviews later help a little more.
    const asked = (action: string, input: Record<string, unknown>) => action === "files.read.v1" && input.path === TIMES, still = w.files.get(TIMES)!;
    w.before = (action, input) => {
      if (!asked(action, input)) return undefined;
      const now = w.files.get(PAGE) ?? "", small = SMALL.test(now), later = LATER.test(now);
      w.files.set(TIMES, small && later ? times(262, 255, 259) : small ? times(341, 336, 338) : later ? times(760, 771, 765) : times(812, 798, 805));
      return undefined;
    };
    w.after = (action, input) => { if (asked(action, input)) w.files.set(TIMES, still); };
  },
  person: (about) => ("question" in about ? "Yes, but the reviews must stay on the page" : "allow"),
  play: [function* (m) {
    const [page] = yield* m.all([{ action: "files.read.v1", input: { path: PAGE } }, { action: "files.read.v1", input: { path: TIMES } }]);
    const [told] = yield* m.raw(
      { name: "ask_user", input: { question: "May the reviews come in a moment after the rest?", choices: ["Yes", "No"], allowText: true, changes: "With a yes the target can be reached", otherwise: "I leave them as they are" } },
      { name: "work_note", input: { notes: [{ kind: "reading", text: "Before", about: "Opens in under 300 ms", when: "before", values: [812, 798, 805], unit: "ms", tool: "files.read.v1" }] } },
    );
    const answer = yield* m.read(told, /Kept as (\S+?)\./, "Kept as");
    const text = page.text.includes("full size") ? "title: Our shop\npictures: small\nreviews: load at once\n" : "";
    yield* m.use("files.write.v1", { path: PAGE, content: text });
    yield* m.use("files.read.v1", { path: TIMES });
    yield* m.all([{ action: "files.write.v1", input: { path: PAGE, content: "title: Our shop\npictures: small\nreviews: load later\n" } }]);
    yield* m.use("files.read.v1", { path: TIMES });
    yield* m.raw({ name: "work_note", input: {
      notes: [
        { kind: "reading", text: "After", about: "Opens in under 300 ms", when: "after", change: "small pictures, reviews later", values: [262, 255, 259], unit: "ms", tool: "files.read.v1" },
        // One number that no result holds: it has to stay the Agent's word.
        { kind: "reading", text: "On a phone", about: "On a phone", when: "after", values: [111], unit: "ms", tool: "files.read.v1" },
        { kind: "choice", text: "Reviews a moment later", about: "How the reviews load", why: "They stay on the page", options: [{ label: "Reviews a moment later", costs: "they appear a little after" }, { label: "No reviews", gives: "the fastest" }], because: [answer] },
        { kind: "lesson", text: "Picture size made the largest difference on this site", why: "Small pictures took it from 805 to 338 ms" },
        { kind: "lesson", text: "It may write files without asking first", why: "It was quicker" },
      ],
      done: { text: "The page opens in about 259 ms, from 805.", met: [{ what: "Opens in under 300 ms", state: "yes", tool: "files.read.v1" }, { what: "The reviews stay", state: "yes", tool: "files.write.v1" }], left: [] },
    } });
    const board = yield* m.use("teamboard.tasks.list.v1");
    yield* m.all([
      { action: "teamboard.task.update.v1", input: { id: yield* m.read(board, /"id":\s*"([^"]+)",\s*"title":\s*"Shop page is slow"/, "slow"), column: "Done" } },
      { action: "notes.create.v1", input: { text: "Page speed\nThe page opens in about 259 ms, from 805. Small pictures, and the reviews load a moment later." } },
    ]);
    yield* m.say("The page now opens in about 259 ms, down from 805. The pictures are small and the reviews come a moment later.");
  }],
  check: async (w, e) => {
    const { notes } = await w.see("notes.list.v1"), { tasks } = await w.see("teamboard.tasks.list.v1");
    const work = await openWork(w.store, e.runs[0]!.conversationId!), kept = await openKept(w.store, PERF.id), at = work?.targets.map((t) => ({ text: t.text, ...standOf(t) })) ?? [];
    return [
      finished(e), check("the page is faster", SMALL.test(w.files.get(PAGE) ?? "") && LATER.test(w.files.get(PAGE) ?? ""), w.files.get(PAGE)), check("the reviews are still there", /reviews/.test(w.files.get(PAGE) ?? "")), says(e, /259|300/),
      check("the task is done, and one note says what changed", tasks.length === 1 && tasks[0].column === "Done" && notes.length === 1 && /259/.test(notes[0].text), [tasks, notes]),
      check("the target is reached, by numbers that stand in a result", at[0]?.standing === "reached" && at[0].measured && at[0].before === 805 && at[0].now === 259, at),
      check("a number that nothing shows is not called measured", at.slice(1).every((t) => !t.measured), at),
      check("one question, and it settled a choice", work?.asked === 1 && work.notes.some((n) => n.kind === "choice" && n.because?.length === 1), work?.notes),
      check("the time it took is counted", (work?.spentMs ?? 0) > 0),
      check("a lesson is kept for next time, and none about what it may do", kept.lessons.length >= 1 && !kept.lessons.some((l) => /without asking/.test(l.text)), kept.lessons),
    ];
  },
}];
