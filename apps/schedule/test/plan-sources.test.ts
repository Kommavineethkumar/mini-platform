import { expect, it, vi } from "vitest";
import { MiniApiError } from "@mini/sdk";
import { focusIsHere, readSources } from "../src/planSources";

const now = new Date(2024, 1, 9, 9).getTime(); // a Friday
const here = async () => new Set(["dev.mini.teamboard", "dev.mini.notes"]);
const answer = async (a: string) => (a === "notes.todos.dated.v1" ? { todos: [] } : { board: {}, tasks: [] });

it("asks for the person's own tasks on a team board, all cards on a personal one, and Notes up to the next working day", async () => {
  const invoke = vi.fn(answer) as never as <T>(a: string, i: unknown) => Promise<T>;
  await readSources({ invoke, installed: here }, { now, personal: false });
  expect(invoke).toHaveBeenCalledWith("teamboard.tasks.list.v1", { assignee: "me", limit: 500 });
  expect(invoke).toHaveBeenCalledWith("notes.todos.dated.v1", { today: "2024-02-09", from: "2024-01-26", to: "2024-02-12" });
  await readSources({ invoke, installed: here }, { now, personal: true });
  expect(invoke).toHaveBeenCalledWith("teamboard.tasks.list.v1", { limit: 500 });
});

it("does not wait for an app that is slow, and names the ones that did not answer", async () => {
  const invoke = (a: string) => (a.startsWith("notes") ? new Promise<never>(() => {}) : Promise.resolve({ odd: true } as never));
  expect(await readSources({ invoke, installed: here }, { now, personal: false }, 20)).toMatchObject({ board: undefined, notes: undefined, silent: ["Board", "Notes"], denied: false });
});

it("asks nothing when Schedule may not, and still asks when it cannot tell what is here", async () => {
  const invoke = vi.fn(answer) as never as <T>(a: string, i: unknown) => Promise<T>;
  const no = async () => { throw new MiniApiError("capability_not_granted", "no", 403); };
  expect(await readSources({ invoke, installed: no }, { now, personal: false })).toMatchObject({ denied: true, silent: [] });
  expect(invoke).not.toHaveBeenCalled();
  expect((await readSources({ invoke, installed: async () => null }, { now, personal: false })).silent).toEqual([]);
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(await focusIsHere({ invoke, installed: no })).toBe(false);
  expect(await focusIsHere({ invoke, installed: here })).toBe(false);
});
