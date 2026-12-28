// @vitest-environment happy-dom
// What the person handed over before they were away, kept on this computer: for how long as they are in that place and signed in to it.
import { afterEach, beforeEach, expect, it } from "vitest";
import { keepHanded, resetAwayForTests } from "./awayHanded";
import { activeTeamScope } from "./itemDiscussions";
import { contexts } from "./store";
import { resetActivityForTests, wireActivity } from "./teamActivity";
import { must } from "../testSupport";

const KEY = "mini.away.handed.v1", CANVAS = "dev.mini.canvas";
const tree = (o: { status?: string; workspaces?: string[]; projects?: string[]; project?: string } = {}) => ({
  active: { account: "acc", org: "org", workspace: "acc/ws", ...(o.project ? { project: o.project } : {}) }, local: [],
  accounts: [{ id: "acc", status: o.status ?? "online", user: { id: "u_me", name: "Ana" }, orgs: [{ id: "org", name: "Org", role: "member", workspaces: (o.workspaces ?? ["acc/ws"]).map((id) => ({ id, name: id, role: "member", projects: (o.projects ?? ["acc/p1"]).map((p) => ({ id: p, name: p, role: "member" })) })) }] }],
}) as never;
const hand = (title: string) => keepHanded(must(activeTeamScope.peek()), { app: CANVAS, key: "pay", title, to: { id: "u_priya", name: "Priya" }, at: Date.now() - 5000 });
const kept = () => ["Salary plan", "Launch plan"].filter((t) => (localStorage.getItem(KEY) ?? "").includes(t));

beforeEach(() => {
  localStorage.clear(); resetAwayForTests(); wireActivity();
  contexts.value = tree(); hand("Salary plan");
  contexts.value = tree({ project: "acc/p1" }); hand("Launch plan");
});
afterEach(() => { contexts.value = null; resetActivityForTests(); });

it("stays while the person is there, also while the account is out of reach or Mini does not know yet", () => {
  contexts.value = tree();
  contexts.value = tree({ status: "offline", workspaces: [] });
  contexts.value = null;
  expect(kept()).toEqual(["Salary plan", "Launch plan"]);
});
it("goes with a project or a workspace the person is no longer in", () => {
  contexts.value = tree({ projects: [] });
  expect(kept()).toEqual(["Salary plan"]);
  contexts.value = tree({ workspaces: ["acc/other"], projects: [] });
  expect(localStorage.getItem(KEY)).toBeNull();
});
it("goes when the account is signed out or taken off this computer", () => {
  contexts.value = tree({ status: "signed_out" });
  expect(localStorage.getItem(KEY)).toBeNull();
  contexts.value = tree(); hand("Salary plan");
  contexts.value = { active: { workspace: "local:me" }, local: [{ id: "local:me", name: "Mine" }], accounts: [] } as never;
  expect(localStorage.getItem(KEY)).toBeNull();
});
