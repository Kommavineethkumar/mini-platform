import { describe, expect, it } from "vitest";
import { offboardDoneNote, offboardPreview } from "./offboardPreview";
import type { Device, Listing, OrgTask, Person } from "./types";

const ines = { userId: "ines", name: "Ines Ferreira", managerUserId: null };
const names: Record<string, string> = { priya: "Priya Nair" };
const opts = { toName: "Lena Brandt", nameOf: (id: string) => names[id] ?? id };
const people: Person[] = [
  { userId: "ines", name: "Ines Ferreira", managerUserId: "priya", teams: [{ workspaceId: "w1", name: "Finance", role: "member", lead: false }, { workspaceId: "w2", name: "Ops", role: "member", lead: false }, { workspaceId: "w3", name: "Board", role: "member", lead: false }] },
  { userId: "kofi", name: "Kofi", managerUserId: "ines" },
  { userId: "aiko", name: "Aiko", managerUserId: "ines" },
  { userId: "priya", name: "Priya Nair" },
];
const devices = [
  { id: "d1", userId: "ines", name: "Mac", os: "macOS", miniVersion: "1", status: "approved" },
  { id: "d2", userId: "ines", name: "Old", os: "macOS", miniVersion: "1", status: "revoked" },
  { id: "d3", userId: "kofi", name: "Linux", os: "Linux", miniVersion: "1", status: "approved" },
] as Device[];
const listings = [
  { id: "l1", packageId: "a.notes", version: "1.0.0", status: "approved", requestedBy: "ines" },
  { id: "l2", packageId: "a.notes", version: "1.1.0", status: "pending", requestedBy: "ines" },
  { id: "l3", packageId: "a.board", version: "2.0.0", status: "approved", requestedBy: "kofi" },
] as Listing[];

const tasks = [{ id: "t1", done: false }, { id: "t2", done: true }, { id: "t3", done: false }] as unknown as OrgTask[];

describe("what moves when someone is offboarded", () => {
  it("counts workspaces, tasks, apps, devices and reports from what the client read", () => {
    expect(offboardPreview(ines, { people, devices, listings, tasks }, opts)).toEqual([
      { key: "workspaces", title: "3 workspaces", line: "Their access ends as soon as you confirm." },
      { key: "tasks", title: "2 open tasks", line: "They stay on the board in their name. Give them to somebody else there." },
      { key: "apps", title: "1 app", line: "The apps they publish move to Lena Brandt. 1 waiting submission is withdrawn." },
      { key: "devices", title: "1 device", line: "Signed out of the organisation." },
      { key: "reports", title: "2 reports", line: "Move to their manager, Priya Nair." },
    ]);
  });
  it("says when there is nothing to move", () => {
    const cards = offboardPreview({ userId: "aiko", name: "Aiko" }, { people, devices: [], listings: [], tasks: [] }, opts);
    expect(cards.map((c) => c.line)).toEqual(["They are in no workspace.", "Nothing waits on them.", "They have published nothing here.", "No device is signed in.", "Nobody reports to them."]);
  });
  it("says reports go to nobody when the person has no manager", () => {
    const cards = offboardPreview(ines, { people: people.map((p) => p.userId === "ines" ? { ...p, managerUserId: null } : p), devices, listings }, opts);
    expect(cards.find((c) => c.key === "reports")?.line).toBe("They will report to nobody until you set a manager.");
  });
  it("names a source it could not read instead of guessing a count", () => {
    const cards = offboardPreview(ines, {}, opts);
    expect(cards.map((c) => c.title)).toEqual(["Workspaces", "Tasks", "Apps", "Devices", "Reports"]);
    for (const c of cards) expect(c.line).toBe("Could not be read. Nothing changes until the offboarding finishes.");
  });
  it("words the done note for now and for later", () => {
    expect(offboardDoneNote("Ines Ferreira", true, "")).toBe("Done. Ines Ferreira's access ended. Everything moved as previewed.");
    expect(offboardDoneNote("Ines Ferreira", false, "12 Dec, 18:00")).toBe("Scheduled. Ines Ferreira has no access from now. On 12 Dec, 18:00 they are removed and everything moves as previewed.");
  });
});
