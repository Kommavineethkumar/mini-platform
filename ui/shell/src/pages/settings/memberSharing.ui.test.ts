// @vitest-environment happy-dom
// The switch "Members share their own apps" (MemberSharing.tsx): it shows the publishing policy in force and changes one key of it.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import { eventTaps } from "../../state/store";
import { MemberSharing } from "./MemberSharing";
import { searchSettings } from "./search";

let root: HTMLElement, features: string[], policies: object, calls: [string, string, string, unknown][], refuse: boolean;
const toast = vi.fn();
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  features = ["listing.people", "policy.keys"]; policies = {}; calls = []; refuse = false;
  vi.spyOn(api, "portal").mockImplementation((async (account: string, method: string, path: string, body: { memberShare: boolean }) => {
    calls.push([account, method, path, body]);
    if (path === "health") return { features };
    if (method === "GET") return { orgId: "org_1", policies };
    if (refuse) throw new Error("You don't have permission to do that here.");
    policies = { publishing: { version: 1, json: body } };
    return { policy: {} };
  }) as never);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); toast.mockReset(); });

const settle = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); });
const open = async (role: string, named = false) => {
  act(() => render(h(MemberSharing, { account: "acct_a", org: { id: "acct_a/org_1", name: "Acme", role, workspaces: [] } as never, id: "org-sharing", named, toast }), root));
  await settle();
};
const toggle = () => root.querySelector<HTMLButtonElement>('[role="switch"]');
const on = () => toggle()?.getAttribute("aria-checked");

it("is on until the organisation says otherwise, and an admin turns it off for that organisation alone", async () => {
  await open("admin");
  expect(on()).toBe("true");
  expect(root.textContent).toContain("Apps already shared stay shared.");
  act(() => toggle()!.click()); await settle();
  expect(calls.filter(([, m]) => m !== "GET")).toEqual([["acct_a", "PATCH", "orgs/org_1/policies/publishing", { memberShare: false }]]);
  expect(on()).toBe("false");
  expect(toast).toHaveBeenCalledWith("An admin now approves each app a member shares");
});

it.each(["member", "developer", "approver"])("a %s sees how it is set and cannot change it", async (role) => {
  policies = { publishing: { json: { memberShare: false } } };
  await open(role);
  expect(on()).toBe("false");
  expect(root.querySelector("fieldset")?.disabled).toBe(true);
  expect(root.textContent).toContain("Set by your organisation · Acme");
});

it("follows a change made in the publishing policy", async () => {
  await open("owner");
  policies = { publishing: { json: { memberShare: false } } };
  act(() => eventTaps.forEach((tap) => { tap({ type: "portal.invalidate", account: "acct_a", scopes: ["policy"] } as never); })); await settle();
  expect(on()).toBe("false");
});

it("keeps showing what is in force when a change is refused, and says why", async () => {
  refuse = true;
  await open("owner");
  act(() => toggle()!.click()); await settle();
  expect(on()).toBe("true");
  expect(root.textContent).toContain("permission");
  expect(toast).not.toHaveBeenCalled();
});

it("is not there for a guest, or where the Portal is too old to have it", async () => {
  await open("guest");
  expect(toggle()).toBeNull(); expect(calls).toEqual([]);
  features = ["listing.people"];
  await open("owner");
  expect(toggle()).toBeNull();
});

it("names the organisation when there are several, and Settings search finds it", async () => {
  await open("owner", true);
  expect(root.textContent).toContain("Members share their own apps in Acme");
  expect(searchSettings([{ value: "accounts", label: "Accounts and organisations", icon: "org" }], "share apps")[0]).toMatchObject({ value: "accounts", row: "org-sharing" });
});
