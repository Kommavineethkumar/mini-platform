// @vitest-environment happy-dom
// The inbox while a whole team works: when it reads the Portal again.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { wireInbox } from "./inbox";
import { contexts, eventTaps } from "./store";

let reads: number;
const tell = (action: string, over: object = {}) => { for (const tap of eventTaps) tap({ type: "portal.event", account: "acct_1", orgId: "org_1", action, ...over } as never); };
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(async () => {
  vi.useFakeTimers();
  vi.spyOn(api, "portal").mockImplementation((async (_a: string, _m: string, path: string) => { if (path.startsWith("orgs/org_1/notifications?")) reads++; return { notifications: [] }; }) as typeof api.portal);
  wireInbox();
  contexts.value = { local: [], accounts: [{ id: "acct_1", portalUrl: "https://p.example", user: { id: "u", email: "", name: "U" }, orgs: [{ id: "org_1", name: "Acme", role: "member", workspaces: [{ id: "acct_1/ws_1", name: "Design", kind: "team" }] }] }], active: { kind: "workspace", id: "acct_1/ws_1", account: "acct_1", org: "org_1" } } as never;
  await pass(3000);
  reads = 0;
});
afterEach(() => { contexts.value = null; vi.useRealTimers(); vi.restoreAllMocks(); });

it("reads once for what comes together", async () => {
  for (let i = 0; i < 5; i++) tell("task.update");
  await pass(399);
  expect(reads).toBe(0);
  await pass(5000);
  expect(reads).toBe(1);
});

it("reads at least every two seconds while the team never pauses", async () => {
  for (let i = 0; i < 40; i++) { tell("task.update"); await pass(250); }
  expect(reads).toBeGreaterThanOrEqual(4);
  expect(reads).toBeLessThanOrEqual(5);
});

it("reads nothing for edits in shared rooms, and still hears a message among them", async () => {
  for (let i = 0; i < 20; i++) { tell("collab.ops"); await pass(250); }
  expect(reads).toBe(0);
  tell("message.create");
  for (let i = 0; i < 4; i++) { tell("collab.ops"); await pass(250); }
  expect(reads).toBe(1);
});

it("leaves other teams alone", async () => {
  tell("task.update", { orgId: "org_2" }); tell("task.update", { account: "acct_2" });
  await pass(5000);
  expect(reads).toBe(0);
});
