import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { asked, invoke, listeners, mini, move, reset, show, state } from "./togetherHost";
import { ASHA, board, event, note, NOW, person, schedule, task } from "./togetherPeople";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./togetherHost")).mini }));
import { KEEP_MS } from "../src/ask";
import { forgetTogether, loadTogether } from "../src/together-client";

const EVENTS = "schedule.events.list.v1", SEARCH = "notes.search.v1", TASKS = "teamboard.tasks.list.v1";
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: NOW }); reset(); forgetTogether(); });
afterEach(() => vi.useRealTimers());

it("asks the three apps for what they answer, through actions the manifest names", async () => {
  state.answers[SEARCH] = () => ({ notes: [note("n", "T\nAsha Rao")] });
  state.answers[TASKS] = (i) => (i.assignee ? board(task("t", "Bill", { assignee: "A. R." })) : board());
  state.answers[EVENTS] = (i) => (i.from === "2026-06-10" ? schedule(event("e", "2026-06-11T10:00", { people: ["Asha Rao"] })) : schedule());
  const got = await loadTogether(ASHA);
  expect(got.rows.map((r) => r.kind)).toEqual(["meeting", "task", "note"]);
  expect(asked(EVENTS)).toHaveLength(5);
  expect(asked(SEARCH)).toEqual([{ query: "Asha Rao", limit: 100 }, { query: "asha@example.com", limit: 100 }]);
  expect(asked(TASKS)).toEqual([{ limit: 500 }, { assignee: "asha@example.com", limit: 500 }]);
  const allowed = manifest.capabilities.find((c) => c.id === "actions.invoke")?.actions ?? [];
  for (const [action] of invoke.mock.calls) expect(allowed).toContain(action);
});

it("asks nothing for someone who cannot be told from others, and looks up no address on a personal board", async () => {
  expect((await loadTogether(person("Ann"))).rows).toEqual([]);
  expect(invoke).not.toHaveBeenCalled();
  mini.context = { workspace: "local:w" };
  await loadTogether(ASHA);
  expect(asked(TASKS)).toEqual([{ limit: 500 }]);
});

it("lets each app fail alone, and asks one that is not here only once", async () => {
  delete state.answers[EVENTS];
  state.answers[SEARCH] = () => ({ status: "denied", error: { code: "denied_by_rule", message: "A rule blocks it." } });
  state.answers[TASKS] = () => board(task("t", "Ask Asha Rao"));
  const got = await loadTogether(ASHA);
  expect(got.missing).toEqual([{ app: "Schedule", why: "absent" }, { app: "Notes", why: "refused" }]);
  expect(got.rows).toHaveLength(1);
  expect([asked(EVENTS).length, asked(SEARCH).length]).toEqual([1, 1]);
});

it("does not wait for a question in Requests, nor put it again each time the page is shown", async () => {
  state.answers[SEARCH] = () => ({ status: "pending", request: "req_1" });
  expect((await loadTogether(ASHA)).missing).toEqual([{ app: "Notes", why: "refused" }]);
  await loadTogether(ASHA, { fresh: true });
  expect(asked(SEARCH)).toHaveLength(1);
  forgetTogether();
  await loadTogether(ASHA);
  expect(asked(SEARCH)).toHaveLength(2);
});

it("takes an address nobody on the board has as no task, and any other failure as one", async () => {
  state.answers[TASKS] = (i) => { if (i.assignee) throw Object.assign(new Error('There is nobody called "asha@example.com" on this board.'), { code: "worker_error" }); return board(); };
  expect(await loadTogether(ASHA)).toMatchObject({ missing: [], partial: false });
  forgetTogether();
  state.answers[TASKS] = () => { throw Object.assign(new Error("The portal did not answer."), { code: "upstream_error" }); };
  expect((await loadTogether(ASHA)).missing).toEqual([{ app: "Board", why: "failed" }]);
});

it("reads on when a stretch held more than one answer, and says when it stopped short", async () => {
  state.answers[EVENTS] = (i) => (i.from === "2026-06-10" ? { ...schedule(event("a", "2026-06-20T10:00")), truncated: true } : i.from === "2026-06-20" ? schedule(event("b", "2026-06-21T10:00", { people: ["Asha Rao"] })) : schedule());
  const got = await loadTogether(ASHA);
  expect(asked(EVENTS)).toHaveLength(6);
  expect([got.rows.length, got.partial]).toEqual([1, false]);
  forgetTogether();
  state.answers[EVENTS] = (i) => ({ ...schedule(event("a", `${String(i.from)}T10:00`)), truncated: true });
  expect((await loadTogether(ASHA)).partial).toBe(true);
});

it("keeps an answer for a minute, shares the board between people, and asks again when told to", async () => {
  await loadTogether(ASHA);
  // The private events are asked for each time (private-events.test.ts): the count is of the answers that are held.
  const count = () => invoke.mock.calls.filter(([a]) => a !== "schedule.with.person.v1").length, n = count();
  await loadTogether(ASHA);
  expect(count()).toBe(n);
  await loadTogether(person("Tomas Lind"));
  expect(count()).toBe(n + 1);
  await loadTogether(ASHA, { fresh: true });
  expect(count()).toBe(2 * n + 1);
  vi.setSystemTime(NOW + KEEP_MS + 1);
  await loadTogether(ASHA);
  expect(count()).toBeGreaterThan(2 * n + 1);
});

it("asks nothing while the view is hidden, and drops an answer that is no longer wanted", async () => {
  show(false);
  const waiting = loadTogether(ASHA);
  await Promise.resolve();
  expect(invoke).not.toHaveBeenCalled();
  show(true);
  await waiting;
  expect(invoke).toHaveBeenCalled();
  expect(listeners()).toBe(0);

  show(false);
  const gone = new AbortController(), stopped = loadTogether(ASHA, { signal: gone.signal });
  gone.abort();
  await expect(stopped).rejects.toMatchObject({ name: "AbortError" });
  expect(listeners()).toBe(0);
  show(true);

  forgetTogether();
  let answer = (_: unknown): void => {};
  state.answers[SEARCH] = (i) => (i.query === "Asha Rao" ? new Promise((r) => { answer = r; }) : { notes: [] });
  const late = loadTogether(ASHA);
  for (let i = 0; i < 20; i++) await Promise.resolve();
  move("w2");
  answer({ notes: [note("n", "T\nAsha Rao")] });
  await expect(late).rejects.toMatchObject({ name: "AbortError" });
});
