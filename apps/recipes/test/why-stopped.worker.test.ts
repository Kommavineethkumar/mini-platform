// A run that stops keeps why, says it in the same words in its notification and its history, and a fixed one runs again.
import { expect, it } from "vitest";
import { KEY, type Routine, type RunRecord } from "../src/core";
import worker from "../src/worker";
import { type FakeOpts, fakeCtx } from "./fake-ctx";

const ACTIONS = [
  { id: "files.tidy.plan.v1", appId: "dev.mini.files", sideEffect: "none" }, { id: "files.tidy.apply.v1", appId: "dev.mini.files", sideEffect: "local" }, { id: "notes.create.v1", appId: "dev.mini.notes", sideEffect: "local" },
];
const gone = () => { throw Object.assign(new Error("The folder Invoices does not exist."), { code: "not_found" }); };
const routine = (o: Partial<Routine> = {}): Routine => ({ id: "rt_1", recipeId: "tidy-folder", label: "Tidy the invoices", inputs: { folder: "Invoices", by: "Kind" }, schedule: { kind: "daily", at: "09:00", timeZone: "Europe/Paris" }, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, ...o });
function setup(o: FakeOpts = {}, r = routine()) {
  const f = fakeCtx({ actions: ACTIONS, invoke: gone, ...o });
  f.store.set(KEY.routine + r.id, r);
  const fire = () => Promise.resolve(worker["recipes.routine.fire.v1"]({ routineId: r.id }, f.ctx)).catch((e: Error) => e.message);
  return { ...f, fire, last: () => (f.store.get(KEY.history + r.id) as RunRecord[])[0], now: () => f.store.get(KEY.routine + r.id) as Routine };
}
const SAID = "The folder Invoices is not there any more, so nothing was tidied.";

it("keeps the cause, and the notification opens the routine at that run with the same sentence", async () => {
  const f = setup();
  expect(await f.fire()).toBe(SAID); // the host's own notice of a pause quotes this
  expect(f.last()).toMatchObject({ status: "error", summary: SAID, fail: { cause: "gone", step: 1, input: "folder", value: "Invoices" }, steps: [{ status: "error", error: "The folder Invoices does not exist." }] });
  const toast = f.caps.find((c) => c.capability === "notify" && c.op === "toast")?.args;
  expect(toast).toMatchObject({ text: `Tidy the invoices did not finish: ${SAID}`, view: { params: { tab: "routines", routineId: "rt_1", runId: f.last()?.id } } });
});

it("pauses after five in a row with the sentence as its reason", async () => {
  const f = setup();
  // The host's next time is another one after each firing; the fake one's is always the same.
  for (let i = 0; i < 5; i++) { f.store.set(`${KEY.routine}rt_1`, { ...f.now(), nextSlot: i }); await f.fire(); }
  expect(f.now()).toMatchObject({ enabled: false, pausedReason: `Paused after 5 failed runs in a row: ${SAID}` });
});

it("an answer that is no longer a choice stops it before any step, and names the input", async () => {
  const f = setup({}, routine({ inputs: { folder: "A", by: "Size" } }));
  await f.fire();
  expect(f.invoked).toEqual([]);
  expect(f.last()).toMatchObject({ summary: "“Sort by” can’t be “Size”, so nothing was tidied.", fail: { cause: "answer", input: "by" } });
});

it("a deleted recipe says so and pauses the routine", async () => {
  const f = setup({}, routine({ recipeId: "rc_gone" }));
  await f.fire();
  expect(f.last()).toMatchObject({ summary: "Its recipe was deleted, so nothing ran. The routine is paused.", fail: { cause: "recipe" } });
  expect(f.now()).toMatchObject({ enabled: false, pausedReason: "Its recipe was deleted." });
});

it("an app that is off, one that lost the action, and what an earlier step changed", async () => {
  const off = setup({ actions: ACTIONS.filter((a) => a.appId !== "dev.mini.files") });
  await off.fire();
  expect(off.last()).toMatchObject({ summary: "Files is turned off or not installed, so nothing was tidied.", fail: { cause: "app", app: "dev.mini.files" } });
  const old = setup({ actions: ACTIONS.filter((a) => a.id !== "files.tidy.plan.v1") });
  await old.fire();
  expect(old.last()?.fail).toMatchObject({ cause: "action", app: "dev.mini.files" });

  const f = setup({ invoke: (a) => (a === "notes.create.v1" ? { id: "n_1" } : gone()) }, routine({ recipeId: "rc_two" }));
  f.store.set(`${KEY.recipe}rc_two`, { id: "rc_two", title: "Two", description: "", inputs: [{ name: "folder", label: "Folder", type: "folder" }], prompt: "", apps: [], mode: "ask", actions: ["notes.create.v1", "files.tidy.plan.v1"], steps: [{ action: "notes.create.v1", input: { text: "x" } }, { action: "files.tidy.plan.v1", input: { path: "{{folder}}" } }] });
  await f.fire();
  expect(f.last()).toMatchObject({ status: "partial", summary: "The folder Invoices is not there any more, so it stopped part way.", fail: { cause: "gone", part: true } });
});

it("an app that was only slow is not called a no", async () => {
  const f = setup({ invoke: () => { throw Object.assign(new Error("files.tidy.plan.v1 took longer than 30 s."), { code: "timeout" }); } });
  await f.fire();
  expect(f.last()).toMatchObject({ fail: { cause: "slow" }, steps: [{ status: "error" }] });
});
