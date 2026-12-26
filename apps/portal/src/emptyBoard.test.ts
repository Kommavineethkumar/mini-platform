import { expect, it } from "vitest";
import { emptyBoardRow } from "./emptyBoard";
import { rollupProjects } from "./projects";
import type { MeWorkspace, OrgTask } from "./types";

const workspaces = [
  { id: "acct/ws1", name: "Design", role: "admin", projects: [{ id: "p1", name: "Launch", role: "" }] },
  { id: "ws2", name: "Sales", role: "", projects: [] },
] as unknown as MeWorkspace[];
const input = { workspaces, meId: "me", today: "2026-12-24", orgRole: "member" };

it("is the row the board gets with its first task, with nothing counted", () => {
  const real = rollupProjects({ ...input, tasks: [{ id: "t", title: "t", workspaceId: "acct/ws1", projectId: null, done: true } as OrgTask] }).find((r) => r.kind === "workspace");
  const row = emptyBoardRow(input, "ws1");
  expect(row).toEqual({ ...real, total: 0, done: 0, pct: 0 });
  expect(row).toMatchObject({ key: "ws:ws1", name: "Design board", workspaceName: "Design", projectId: null, roleLabel: "Workspace admin", manages: true, open: 0, mine: 0, unassigned: 0, health: "on_track", targetDate: null });
});

it("says what the person may do there as every other row does, and is nothing for a workspace they do not have", () => {
  expect(emptyBoardRow(input, "ws2")).toMatchObject({ roleLabel: "Viewer", member: false, manages: false });
  expect(emptyBoardRow({ ...input, orgRole: "guest" }, "ws1")).toMatchObject({ roleLabel: "Guest", manages: false });
  for (const id of ["ws9", "", "p1"]) expect(emptyBoardRow(input, id), id).toBeUndefined();
});
