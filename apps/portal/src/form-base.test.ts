// What a settings form sends the Portal: `base` beside the changes, and an emptied description as "" (null means "not changed" there).
import { afterEach, expect, it, vi } from "vitest";
import { patchMilestone, patchProject, publishPolicy, putAppConfig, putOrgAccess, putOrgFederation, saveDraftPolicy, setAccount } from "./portal";

const sent = vi.hoisted(() => ({ calls: [] as unknown[][] }));
vi.mock("./host", async (orig) => ({ ...await orig<typeof import("./host")>(), mini: { portal: { request: async (_a: string, ...call: unknown[]) => { sent.calls.push(call); return {}; } } } }));
afterEach(() => { sent.calls.length = 0; });

it("sends what was shown, clears a description, and leaves both out of an older call", async () => {
  setAccount("acct");
  await patchProject("p1", { description: null }, { description: "Old" });
  await patchMilestone("m1", { description: null, dueDate: null }, { description: "Old", dueDate: "2027-01-12" });
  await patchProject("p1", { targetDate: null });
  await putAppConfig("project", "p1", "dev.mini.teamboard", { cardFields: null }, { cardFields: ["due"] });
  await putOrgAccess("acme", { joinMode: "invite_only" }, { joinMode: "domain_request" });
  expect(sent.calls).toEqual([
    ["PATCH", "/projects/p1", { description: "", base: { description: "Old" } }],
    ["PATCH", "/milestones/m1", { description: "", dueDate: null, base: { description: "Old", dueDate: "2027-01-12" } }],
    ["PATCH", "/projects/p1", { targetDate: null }],
    ["PUT", "/projects/p1/apps/dev.mini.teamboard/config", { values: { cardFields: null }, base: { cardFields: ["due"] } }],
    ["PUT", "/orgs/acme/access", { joinMode: "invite_only", base: { joinMode: "domain_request" } }],
  ]);
});

it("names the version shown in the address of settings that are saved whole", async () => {
  setAccount("acct");
  const body = { enabled: true, allow: [], deny: [] };
  await putOrgFederation("acme", body, 0);
  await saveDraftPolicy("acme", "agent", { allowFull: true }, 7);
  await publishPolicy("acme", "agent", undefined, 8);
  await saveDraftPolicy("acme", "agent", {});
  expect(sent.calls).toEqual([
    ["PUT", "/orgs/acme/federation?expectedUpdatedAt=0", body],
    ["PUT", "/orgs/acme/policies/agent?expectedUpdatedAt=7", { json: { allowFull: true } }],
    ["POST", "/orgs/acme/policies/agent/publish?expectedUpdatedAt=8", {}],
    ["PUT", "/orgs/acme/policies/agent", { json: {} }],
  ]);
});
