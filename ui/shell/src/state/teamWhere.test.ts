import { expect, it } from "vitest";
import { saysTeamPlace } from "./teamWhere";

const tree = {
  active: { workspace: "acc/other" }, local: [{ id: "local:me", name: "Mine" }],
  accounts: [{ id: "acc", orgs: [{ id: "org", name: "Northwind", workspaces: [{ id: "acc/design", name: "Design team", projects: [{ id: "acc/site", name: "Website" }] }] }] }],
} as never;
const CONTEXT = { account: "acc", org: "org", workspace: "acc/design", project: "acc/site" };
const said = (text: string, action = "platform.team.item.handover.v1", context: unknown = CONTEXT, appName: unknown = "Platform tools") => {
  const card = { where: { text }, offers: [] } as never;
  return saysTeamPlace(card, { action, detail: { appName, context } } as never, tree).where.text;
};

it("names the place the request was asked in, not the app Mini runs it with, nor the place that is open now", () => {
  expect(said("Platform tools · Ben")).toBe("Website in Design team, Northwind · Ben");
  expect(said("Platform tools", undefined, { ...CONTEXT, project: undefined })).toBe("Design team, Northwind");
});

it("leaves the card as it is when the place cannot be named in full, and for anything that is not the team's", () => {
  for (const c of [null, undefined, {}, "acc", { ...CONTEXT, project: "acc/gone" }, { ...CONTEXT, workspace: "acc/gone" }, { workspace: "local:me" }]) expect(said("Platform tools · Ben", undefined, c === undefined ? null : c)).toBe("Platform tools · Ben");
  expect(said("Platform tools · a.txt", "platform.git.commit.v1")).toBe("Platform tools · a.txt");
  expect(said("example.com")).toBe("example.com");
  expect(said("Platform tools", undefined, CONTEXT, 3)).toBe("Platform tools");
});
