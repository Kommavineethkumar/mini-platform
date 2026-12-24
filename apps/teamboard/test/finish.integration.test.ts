// Who may finish a team's task, over one real Portal (tools/e2e/two-people.ts): the person, and no app that asks for them. An app
// is told so with the board, so its own "done" is never a button that always fails.
import { expect, it } from "vitest";
import { team } from "../../../tools/e2e/two-people";

const BOARD = "dev.mini.teamboard", LIST = "teamboard.tasks.list.v1", UPDATE = "teamboard.task.update.v1";

it.skipIf(!process.env.MINI_E2E_BINARY)("a person finishes a team's task, and an app that cannot is told before it offers to", async () => {
  const t = await team({ people: ["Asha"], apps: [BOARD, "dev.mini.focus", "dev.mini.dashboard"], project: "Launch" });
  try {
    const asha = t.of("Asha"), { task } = await asha.action("teamboard.task.create.v1", { title: "Write the post" });
    const { board } = await asha.action(LIST, {}), done = { id: task.id, column: board.columns.at(-1).id };
    expect(board.finishOnBoard).toBeUndefined();
    for (const app of ["dev.mini.focus", "dev.mini.dashboard"]) {
      const mini = await asha.mini(app);
      expect(await mini.call(LIST, {})).toMatchObject({ board: { finishOnBoard: true } });
      await expect(mini.invokeOrWait(UPDATE, done)).rejects.toMatchObject({ code: "forbidden", message: expect.stringContaining("Only a person can move a task to the last column") });
      // Anything short of finishing still goes through.
      await mini.invokeOrWait(UPDATE, { id: task.id, column: board.columns[1].id });
    }
    expect((await asha.action(UPDATE, done)).task.columnId).toBe(done.column);
  } finally { await t.end(); }
}, 60_000);
