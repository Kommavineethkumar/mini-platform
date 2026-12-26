// @vitest-environment happy-dom
// Two reads of the open requests may answer out of turn (one ends as the next is asked): the newer list stays.
import { afterEach, expect, it, vi } from "vitest";
import type { ApprovalRequest } from "@mini/types";
import { api } from "../api/client";
import { pendingRequests, refreshRequests } from "./store";

afterEach(() => { vi.restoreAllMocks(); pendingRequests.value = []; });

it("an older answer that lands late does not take a new request away", async () => {
  const answers: ((list: ApprovalRequest[]) => void)[] = [];
  vi.spyOn(api, "requests").mockImplementation(() => new Promise((r) => { answers.push(r); }));
  const older = refreshRequests(), newer = refreshRequests();
  answers[1]?.([{ id: "req_new", kind: "capability", status: "pending", actor: { kind: "app", appId: "dev.mini.files" }, summary: "Files asks to use your files", risk: "medium", detail: {}, createdAt: 1, expiresAt: Date.now() + 60_000, routedTo: "user" } as unknown as ApprovalRequest]);
  await newer;
  answers[0]?.([]);
  await older;
  expect(pendingRequests.value.map((r) => r.id)).toEqual(["req_new"]);
});
