import { describe, expect, it } from "vitest";
import { mayShareHere, mayWriteHere } from "./mayWrite";

const host = (canWrite: boolean | null) => ({ collab: { teamScope: () => (canWrite === null ? undefined : { capabilities: { canWrite } }) } });

describe("mayWriteHere", () => {
  it("is false only where the team's place says so", () => {
    expect(mayWriteHere(host(false))).toBe(false);
    expect(mayWriteHere(host(true))).toBe(true);
  });
  it("is true in a workspace of one's own, in an older Mini, and before the app is hosted", () => {
    expect(mayWriteHere(host(null))).toBe(true);
    expect(mayWriteHere({})).toBe(true);
    expect(mayWriteHere({ collab: {} })).toBe(true);
    expect(mayWriteHere({ get collab(): undefined { throw new Error("not hosted"); } })).toBe(true);
  });
});

describe("mayShareHere", () => {
  const as = (role?: string) => ({ collab: { teamScope: () => ({ ...(role ? { role } : {}), capabilities: { canWrite: false } }) } });
  it("is false only for a guest of the organisation", () => {
    expect(mayShareHere(as("guest"))).toBe(false);
    expect(["viewer", "member", "owner", undefined].map((r) => mayShareHere(as(r)))).toEqual([true, true, true, true]);
  });
  it("is false for a guest who was given a role in a project of their own", () => {
    expect(mayShareHere({ collab: { teamScope: () => ({ role: "viewer", guest: true, capabilities: { canWrite: false } }) } })).toBe(false);
  });
  it("is true in a workspace of one's own, in an older Mini, and before the app is hosted", () => {
    expect(mayShareHere(host(null))).toBe(true);
    expect(mayShareHere({})).toBe(true);
    expect(mayShareHere({ get collab(): undefined { throw new Error("not hosted"); } })).toBe(true);
  });
});
