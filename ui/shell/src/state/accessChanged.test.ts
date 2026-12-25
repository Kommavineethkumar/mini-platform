// @vitest-environment happy-dom
// Being told that somebody changed what this person can do here (accessChanged.ts): once, about the place they are in.
import { afterEach, beforeEach, expect, it } from "vitest";
import { watchAccess } from "./accessChanged";
import { contexts, toasts } from "./store";
import { closeWhoSees, seeSheet } from "./whoCanSeeStore";

const place = (role: string, id = "ws_1", name = "Studio", user = "u") => {
  contexts.value = { local: [], active: { account: "a", org: "o", workspace: `a/${id}` }, accounts: [{ id: "a", portalUrl: "", user: { id: user, email: "", name: "U" }, orgs: [{ id: "o", name: "Acme", role: "member", workspaces: [{ id: `a/${id}`, name, role, projects: [] }] }] }] } as never;
};
let stop = () => {};
const said = () => toasts.value.map((t) => t.text);
beforeEach(() => { contexts.value = null; toasts.value = []; stop = watchAccess(); });
afterEach(() => { stop(); contexts.value = null; toasts.value = []; closeWhoSees(); });

it("says once that somebody let this person change things", () => {
  place("viewer");
  expect(said()).toEqual([]);
  place("member");
  place("member");
  place("admin");
  expect(said()).toEqual(["You can change things in Studio now"]);
});

it("says that they can only look now, and shows why", () => {
  place("member");
  place("viewer");
  expect(said()).toEqual(["You can only look at Studio now"]);
  expect(seeSheet.value).toBeNull();
  toasts.value[0].onAction?.();
  expect(seeSheet.value?.scope.workspaceId).toContain("ws_1");
});

it("says nothing when they go somewhere else, sign in as somebody else, or have no team for a moment", () => {
  place("viewer");
  place("member", "ws_2", "Sales");
  place("viewer");
  place("member", "ws_1", "Studio", "v");
  contexts.value = null;
  place("viewer", "ws_1", "Studio", "v");
  expect(said()).toEqual([]);
});
