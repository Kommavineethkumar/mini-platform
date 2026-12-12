import { describe, expect, it, vi } from "vitest";
import { packetShare } from "./core/share";
import { closeManagedPacket, lookupManagedPacketOutcome, lookupPacketPreparation, projectChoices, requestPacketPreparation, reserveReviewedPacket, sendPacket, type PortalApi } from "./portalShare";

describe("portalShare", () => {
  it("lists the projects a person belongs to, with where each lives", async () => {
    const api: PortalApi = { request: async (a, m, p) => { expect([a, m, p]).toEqual(["acct", "GET", "/me"]); return { orgs: [{ id: "o1", name: "Acme", workspaces: [{ id: "w1", name: "Research", projects: [{ id: "p1", name: "Atlas" }] }, { id: "w2", name: "Empty" }] }] } as any; } };
    expect(await projectChoices(api, "acct")).toEqual([{ orgId: "o1", orgName: "Acme", workspaceId: "w1", workspaceName: "Research", projectId: "p1", projectName: "Atlas" }]);
  });

  it("posts the packet as a project-scoped snapshot and returns the link", async () => {
    const calls: unknown[][] = [];
    const api: PortalApi = { request: async (...a: any[]) => { calls.push(a); return { snapshot: { id: "s1", expiresAt: 9 }, path: "/portal/v1/snapshots/tok", url: null } as any; } };
    const s = packetShare([{ url: "https://a.example/", title: "A" }], { projectId: "p1", projectName: "Atlas" })!;
    expect(await sendPacket(api, "acct", "o 1", s.request)).toEqual({ id: "s1", path: "/portal/v1/snapshots/tok", url: null, expiresAt: 9 });
    expect(calls).toEqual([["acct", "POST", "/orgs/o%201/snapshots", s.request]]);
  });
});

const review = { projectId: "p/1", packetId: "packet-client-uuid-a", baseRevision: 2 };
const address = { ...review, submissionId: "r1.portal-issued-identifier" };
const packetPath = "/projects/p%2F1/research-packets/packet-client-uuid-a";
const outcomePath = `${packetPath}/submissions/${address.submissionId}`;

it("enables managed packets only for the explicit complete feature version", async () => {
  const request = vi.fn();
  const api: PortalApi = { request };
  const me = { user: { id: "author" }, orgs: [{ id: "org", name: "Org", workspaces: [
    { id: "w", name: "Workspace", projects: [{ id: "p", name: "Project" }] },
  ] }] };
  for (const flags of [{ researchPacketRevisions: true }, { researchPacketClosure: 1 }, {
    researchPacketRevisions: true, researchPacketClosure: 2,
  }]) {
    request.mockResolvedValue({ ...me, ...flags });
    expect((await projectChoices(api, "acct"))[0]?.managedPacketClosure).toBeUndefined();
  }
  request.mockResolvedValue({ ...me, researchPacketRevisions: true, researchPacketClosure: 1 });
  expect((await projectChoices(api, "acct"))[0]).toMatchObject({ versionedPackets: true, managedPacketClosure: true, draftOwner: "author" });
  expect((await projectChoices(api, "acct"))[0]?.recoverablePacketPrepare).toBeUndefined();
  request.mockResolvedValue({ ...me, researchPacketRevisions: true, researchPacketClosure: 1, researchPacketPrepareReceipt: 1 });
  expect((await projectChoices(api, "acct"))[0]?.recoverablePacketPrepare).toBe(true);
});

it("reserves exactly the reviewed base without posting the packet contents", async () => {
  const request = vi.fn().mockResolvedValueOnce({ ...address, expiresAt: 900 });
  const api: PortalApi = { request };
  expect(await reserveReviewedPacket(api, "acct", review)).toEqual({ address, expiresAt: 900 });
  expect(request.mock.calls).toEqual([["acct", "POST", `${packetPath}/reservations`, { baseRevision: 2 }]]);
  for (const changed of [{ projectId: "other" }, { baseRevision: 1 }, { submissionId: "legacy-submission-key" }, { expiresAt: -1 }]) {
    request.mockResolvedValueOnce({ ...address, expiresAt: 900, ...changed });
    await expect(reserveReviewedPacket(api, "acct", review)).rejects.toThrow(/exact packet review/);
  }
});

it("reads and closes only the matching managed outcome without falling back", async () => {
  const closed = { ...address, state: "closed_without_publication", closedAt: 900 };
  const published = { ...address, state: "published", receipt: { snapshotId: "s", revision: 3, publishedAt: 2, readable: true } };
  const request = vi.fn().mockResolvedValueOnce(closed).mockResolvedValueOnce(published);
  const api: PortalApi = { request };
  expect(await lookupManagedPacketOutcome(api, "acct", address)).toEqual({ state: closed.state, closedAt: 900 });
  expect(await closeManagedPacket(api, "acct", address)).toEqual({ state: published.state, receipt: published.receipt });
  expect(request.mock.calls).toEqual([["acct", "GET", outcomePath], ["acct", "POST", `${outcomePath}/close`, { baseRevision: 2 }]]);
  for (const invalid of [{ projectId: "other" }, { submissionId: "r1.wrong-submission-id" }, { baseRevision: 1 },
    { closedAt: Infinity }, { state: "missing" }, { receipt: published.receipt }]) {
    request.mockResolvedValueOnce({ ...closed, ...invalid });
    await expect(lookupManagedPacketOutcome(api, "acct", address)).rejects.toThrow(/exact packet send/);
  }
  request.mockClear();
  const missing = Object.assign(new Error("Not found."), { status: 404 });
  request.mockRejectedValueOnce(missing);
  await expect(lookupManagedPacketOutcome(api, "acct", address)).rejects.toBe(missing);
  await expect(closeManagedPacket(api, "acct", { ...address, submissionId: "legacy-submission-key" })).rejects.toThrow(/does not support/);
  expect(request.mock.calls).toEqual([["acct", "GET", outcomePath]]);
});

it("recovers a named preparation with a read and never retries an unconfirmed request", async () => {
  const prepareKey = "original-prepare-identity";
  const draftReview = { ...review, prepareKey };
  const receipt = { ...address, prepareKey, expiresAt: 900 };
  const dropped = new Error("The committed reservation reply was lost.");
  const request = vi.fn().mockRejectedValueOnce(dropped).mockResolvedValueOnce(receipt);
  const api: PortalApi = { request };
  await expect(requestPacketPreparation(api, "acct", draftReview)).rejects.toBe(dropped);
  expect(await lookupPacketPreparation(api, "acct", draftReview)).toEqual({ address, prepareKey, expiresAt: 900 });
  expect(request.mock.calls).toEqual([["acct", "POST", `${packetPath}/reservations`, { baseRevision: review.baseRevision, prepareKey }],
    ["acct", "GET", `${packetPath}/reservations/${prepareKey}`]]);
  request.mockResolvedValueOnce({ ...receipt, prepareKey: "different-prepare-identity" });
  await expect(lookupPacketPreparation(api, "acct", draftReview)).rejects.toThrow(/exact packet preparation/);
  expect(request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
});
