import { expect, it, vi } from "vitest";

const names = ["Sprint 1", "Sprint 10", "Sprint 2"].map((name) => ({ id: name, name }));
vi.mock("./host", async (orig) => ({ ...(await orig<typeof import("./host")>()), mini: { portal: { request: async (_a: string, _m: string, path: string) =>
  path === "/me" ? { user: { id: "u" }, orgs: [{ id: "o", workspaces: [{ id: "w", name: "Studio", projects: names }, { id: "old", name: "No list" }] }, { id: "bare" }] } : { projects: names } } } }));
const api = await import("./portal");

it("lists projects as a person counts them wherever the portal's own order is shown, and leaves an answer without lists alone", async () => {
  api.setAccount("a");
  const inOrder = ["Sprint 1", "Sprint 2", "Sprint 10"];
  expect((await api.projects("w")).map((p) => p.name)).toEqual(inOrder);
  const me = await api.me();
  expect(me.orgs[0]!.workspaces[0]!.projects.map((p) => p.name)).toEqual(inOrder);
  expect([me.orgs[0]!.workspaces[1]!.projects, me.orgs[1]!.workspaces]).toEqual([undefined, undefined]);
});
