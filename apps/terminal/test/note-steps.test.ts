// Work through a note's commands, the pure part: what counts as the step's own run, how the steps go on, what is kept and what goes back
// into the note.
import { describe, expect, it } from "vitest";
import { stepsOf } from "@mini/kit/src/noteSteps";
import { asSteps } from "../src/cmdLog";
import { runEntry } from "../src/steps/noteRuns";
import { KEPT_NOTES, begin, carry, ended, goOn, keep, overWords, pick, put, readKept, restore, sameRun, skip, started, stateWords, tally, tick, unput, withKept, type Progress } from "../src/steps/progress";
import { stepsParam } from "../src/steps/useNoteSteps";

const run = (p: Progress, i: number, exit: number | null = 0, ms = 1000, ran?: string) => ended(started(put(p, i), i, 1000, ran), i, exit, ms, ran);
const states = (p: Progress) => p.steps.map((s) => s.state).join(" ");

describe("is what ran the step?", () => {
  it.each([
    ["npm test", "npm test"], ["npm  test ", "npm test"], ["for f in *; do\n  echo $f\ndone", "for f in *; do echo $f; done"], ["docker run \\\n  -p 80:80 nginx", "docker run -p 80:80 nginx"],
  ])("the same: %j and %j", (a, b) => { expect(sameRun(a, b)).toBe("same"); });
  it.each([
    ["npm test", "npm test -- --watch"], ["npm run build", "npm run lint"], ["git push origin main", "git push origin main --force"], ["apt install nginx", "sudo apt install nginx"],
    ["make", "make -j4"], ["npm test", "cd app && npm test"], ["git push --tags origin", "git push --tags"],
  ])("changed: %j and %j", (a, b) => { expect(sameRun(a, b)).toBe("changed"); });
  it.each([
    ["npm test", "ls"], ["npm test", "npm install"], ["git push origin main", "git status"], ["cat a.txt b.txt c.txt", "cat x"], ["ls", "man ls"], ["npm test", ""],
  ])("another command: %j and %j", (a, b) => { expect(sameRun(a, b)).toBeNull(); });
});

describe("going through the steps", () => {
  it("goes on after a success, stays at a failure, and passes what was skipped", () => {
    let p = begin(4);
    p = run(p, 0);
    expect([states(p), p.current]).toEqual(["done todo todo todo", 1]);
    p = run(p, 1, 2);
    expect([states(p), p.current]).toEqual(["done failed todo todo", 1]);
    p = skip(p, 2);
    expect(p.current).toBe(1); // skipping another one leaves the one in turn
    p = run(p, 1, 0, 500);
    expect(p.current).toBe(3);
    p = tick(p, 3);
    expect([states(p), p.current, tally(p).over]).toEqual(["done done skipped done", -1, true]);
  });
  it("comes back to a step that was passed over before it is over", () => {
    let p = pick(begin(3), 2);
    p = run(p, 2);
    expect(p.current).toBe(0);
  });
  it("keeps one command at the prompt: another step that was there waits again", () => {
    expect(states(put(put(begin(3), 0), 2))).toBe("todo todo put");
    expect(states(unput(put(begin(2), 0), 0))).toBe("todo todo");
    const failed = run(begin(1), 0, 1);
    expect(unput(failed, 0)).toBe(failed);
  });
  it("goes on beside a server; stopping it later is not a failure, a crash is", () => {
    const left = goOn(started(put(begin(2), 0), 0, 1000), 0);
    expect([states(left), left.current, tally(left).over]).toEqual(["running todo", 1, false]);
    expect(tally(run(left, 1)).over).toBe(true);
    expect(states(ended(left, 0, 130, 9000))).toBe("done todo");
    expect(states(ended(left, 0, null, null))).toBe("done todo");
    expect(states(ended(left, 0, 1, 9000))).toBe("failed todo");
    expect(goOn(begin(2), 0)).toEqual(begin(2));
  });
});

describe("in words", () => {
  const says = (p: Progress, i = 0, now = 13_000) => stateWords(p.steps[i] ?? { state: "todo" }, now)?.word;
  it("says how a step stands", () => {
    expect(says(begin(1))).toBeUndefined();
    expect(says(put(begin(1), 0))).toBe("At the prompt");
    expect(says(started(begin(1), 0, 1000))).toBe("Running 0:12");
    expect(says(started(begin(1), 0, null))).toBe("Running");
    expect(says(run(begin(1), 0, 0, 4000))).toBe("Done · 4s");
    expect(says(run(begin(1), 0, 1, 4000))).toBe("Failed · exit 1");
    expect(says(run(begin(1), 0, 130, 4000))).toBe("Stopped · 4s");
    expect(says(run(begin(1), 0, null, 4000))).toBe("Stopped · 4s");
    expect(says(skip(begin(1), 0))).toBe("Skipped");
    expect(says(tick(begin(1), 0))).toBe("Done");
  });
  it("says how it went in all", () => {
    expect(overWords(tally(run(run(begin(2), 0, 0, 90_000), 1, 0, 110_000)))).toBe("All 2 steps done · 3m 20s");
    expect(overWords(tally(skip(run(begin(2), 0, 0, 200), 1)))).toBe("1 of 2 steps done, 1 skipped");
    expect(overWords(tally(run(begin(1), 0, 0, 200)))).toBe("The step is done");
    expect(overWords(tally(run(goOn(started(begin(2), 0, 0), 0), 1, 0, 2000)))).toBe("1 of 2 steps done, 1 still running · 2s");
  });
});

describe("what is kept", () => {
  const C = ["npm ci", "npm test", "npm test", "export API_TOKEN=abc123", "npm publish"];
  let p = run(begin(5), 0, 0, 4000);
  p = run(p, 1, 1, 2000, "npm test -- --bail");
  p = skip(p, 2);
  p = run(p, 3, 0, 10);

  it("comes back as it was, and holds no command of the note, not even a digest of one with a secret", () => {
    const kept = keep("n_1", C, p, 7), text = JSON.stringify(kept);
    expect(text).not.toMatch(/npm ci|TOKEN|abc123|publish/);
    expect(kept.steps[3]).toEqual({ i: 3, s: "done", e: 0, t: 10 });
    const back = restore(readKept(JSON.parse(JSON.stringify([kept])))[0], C);
    expect(back.steps).toEqual(p.steps);
    expect(back.current).toBe(1);
  });
  it("does not keep what was put or ran, and a changed command with a secret only as changed", () => {
    expect(keep("n", ["a", "b"], started(put(begin(2), 0), 1, 5), 1).steps).toEqual([]);
    expect(keep("n", ["deploy"], run(begin(1), 0, 0, 5, "deploy --token abc123"), 1).steps[0]).toMatchObject({ r: "" });
    expect(restore(keep("n", ["serve", "b"], goOn(started(begin(2), 0, 5), 0), 1), ["serve", "b"]).steps[0]).toEqual({ state: "done", left: true });
  });
  it("stays with its command when the note changed", () => {
    const back = restore(keep("n", C, p, 7), ["new first", ...C.slice(0, 2), "npm run other"]);
    expect(states(back)).toBe("todo done failed todo");
    const now = carry(p, C, ["npm test", "npm ci"]);
    expect([states(now.p), now.p.current, now.to]).toEqual(["failed done", 0, [1, 0, undefined, undefined, undefined]]);
  });
  it("the note used last comes first, twenty at most, one with nothing done goes, and a broken store reads as nothing", () => {
    let list = readKept("odd");
    for (let i = 0; i < 25; i++) list = withKept(list, keep(`n_${i}`, ["a"], skip(begin(1), 0), i));
    expect(list).toHaveLength(KEPT_NOTES);
    expect(list[0]?.id).toBe("n_24");
    expect(withKept(list, keep("n_24", ["a"], begin(1), 99)).some((n) => n.id === "n_24")).toBe(false);
    expect(readKept([null, { id: 1 }, { id: "a", at: 1, steps: [null, { i: 0, s: "running" }, { i: 0, s: "done", e: "x" }] }])).toEqual([{ id: "a", at: 1, steps: [{ i: 0, s: "done" }] }]);
  });
});

describe("back into the note", () => {
  const at = new Date(2026, 11, 24, 15, 14).getTime(), entry = (c: string[], p: Progress) => runEntry(c, p, at, "en-US").replace(/\u202f/g, " ").replace(" at ", ", ");
  it("one line when every step passed", () => {
    expect(entry(["a", "b"], run(run(begin(2), 0, 0, 90_000), 1, 0, 110_000))).toBe("**Dec 24, 3:14 PM**: 2 of 2 steps done. The commands took 3m 20s.");
  });
  it("and one for each that failed, was skipped, stopped or changed, with secrets covered", () => {
    let p = run(begin(6), 0, 2);
    p = skip(p, 1);
    p = run(p, 2, 130);
    p = run(p, 3, 0, 1000, "deploy --token hunter2hunter2 web");
    p = goOn(started(put(p, 4), 4, 5), 4);
    expect(entry(["npm test", "cat <<EOF\nx\nEOF", "echo `date`", "deploy web", "npm start", "never"], p).split("\n")).toEqual([
      "**Dec 24, 3:14 PM**: 1 of 6 steps done. The commands took 3s.",
      "- Step 1 failed with exit code 2: `npm test`", "- Step 2 was skipped: `cat <<EOF …`", "- Step 3 was stopped: `` echo `date` ``",
      "- Step 4 was changed first. This ran: `deploy --token <covered> web`", "- Step 5 was still running: `npm start`",
    ]);
    expect(entry(["export MY_SECRET=one two"], skip(begin(1), 0))).not.toMatch(/=one|two/);
  });
  it("is never read as steps itself", () => {
    expect(stepsOf(`## Runs\n\n${entry(["npm test", "npm publish"], skip(run(begin(2), 0, 1), 1))}`)).toEqual([]);
  });
});

it("“Copy as steps” reads back as the same commands", () => {
  const commands = ["npm ci", "echo `date`", "for f in *; do\n  echo \"$f\"\n\ndone", "cat <<'EOF' > a.md\n```sh\nls\n```\nEOF", "our-tool", "git commit -m 'a  b'"];
  expect(stepsOf(asSteps(commands)).map((s) => s.command)).toEqual(commands);
});

it("takes view params of exactly one shape", () => {
  expect(stepsParam({ steps: { noteId: "n_abc12" } })).toBe("n_abc12");
  for (const odd of [undefined, null, {}, { steps: "n_1" }, { steps: { noteId: 1 } }, { steps: { noteId: "../x" } }, { steps: { noteId: "n_1 " } }, { steps: { noteId: `n_${"a".repeat(200)}` } }]) expect(stepsParam(odd)).toBeNull();
});
