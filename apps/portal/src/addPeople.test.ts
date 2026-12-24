// Several people at once: whose list can be taken over, what a second choice does to the ticks, and what happens when one is refused.
import { describe, expect, it, vi } from "vitest";
import { addAll, namesWords, roleHere, rowsOf, sourcesOf, takeOver, tookWords, type AddPorts } from "./addPeople";
import type { MeWorkspace, Member, ScopeMember } from "./types";

const person = (userId: string, o: Partial<Member> = {}): Member => ({ userId, name: userId, email: `${userId}@example.test`, role: "member", status: "active", ...o });
const seat = (userId: string, role = "member"): ScopeMember => ({ userId, name: userId, email: "", role });
const ws = (id: string, ...projects: string[]) => ({ id, name: id, role: "admin", projects: projects.map((p) => ({ id: p, name: p, role: "manager" })) }) as unknown as MeWorkspace;

it("offers every place but the one the people are for, and says where a project is when there is more than one workspace", () => {
  expect(sourcesOf([ws("Eng", "Atlas", "Apollo")], { kind: "project", id: "Atlas" }).map((s) => s.label)).toEqual(["Eng (workspace)", "Apollo"]);
  expect(sourcesOf([ws("Eng", "Atlas"), ws("Ops")], { kind: "workspace", id: "Eng" })).toEqual([
    { key: "project:Atlas", kind: "project", id: "Atlas", label: "Atlas, Eng" }, { key: "workspace:Ops", kind: "workspace", id: "Ops", label: "Ops (workspace)" }]);
});

describe("taking over another place's people", () => {
  const free = [person("Ben"), person("Cal"), person("Dee")];
  it("ticks who is not here, with their role, and leaves ticks made by hand", () => {
    const one = takeOver(new Map([["Dee", "viewer"]]), [], [seat("Ben", "manager"), seat("Dee"), seat("Asha")], free, "project", "project");
    expect([...one.picks]).toEqual([["Dee", "viewer"], ["Ben", "manager"]]);
    expect([one.from, one.here]).toEqual([["Ben"], 1]);
    // Another place: Ben goes with the first one, Dee stays.
    const two = takeOver(one.picks, one.from, [seat("Cal", "viewer")], free, "project", "project");
    expect([...two.picks]).toEqual([["Dee", "viewer"], ["Cal", "viewer"]]);
    expect([...takeOver(two.picks, two.from, [], free, "project", "project").picks]).toEqual([["Dee", "viewer"]]);
  });
  it("never makes somebody a manager here because they run a workspace, and keeps a viewer a viewer", () => {
    expect([roleHere("admin", "workspace", "project"), roleHere("manager", "project", "workspace"), roleHere("viewer", "workspace", "project"), roleHere("manager", "project", "project")]).toEqual(["member", "member", "viewer", "manager"]);
  });
  it("says what it did", () => {
    expect([tookWords("Apollo", 2, 1), tookWords("Apollo", 1, 0), tookWords("Apollo", 0, 3), tookWords("Apollo", 0, 0)]).toEqual([
      "Ticked 2 people from Apollo. 1 is here already.", "Ticked 1 person from Apollo.", "Everyone in Apollo is here already.", "Nobody is in Apollo."]);
    expect([namesWords(["Ben"]), namesWords(["Ben", "Cal"]), namesWords(["Ben", "Cal", "Dee"]), namesWords(["Ben", "Cal", "Dee", "Eve"])]).toEqual(["Ben", "Ben and Cal", "Ben, Cal and Dee", "Ben, Cal and 2 more"]);
  });
  it("shows them first, and finds somebody by title", () => {
    expect(rowsOf(free, ["Dee"], "").map((p) => p.userId)).toEqual(["Dee", "Ben", "Cal"]);
    expect(rowsOf([...free, person("Eve", { title: "Design lead" })], [], " design ").map((p) => p.userId)).toEqual(["Eve"]);
  });
});

describe("adding them", () => {
  const ports = (o: Partial<AddPorts> = {}): AddPorts => ({ add: vi.fn(async () => []), read: vi.fn(async () => [seat("Asha", "manager")]), put: vi.fn(async () => {}), ...o });
  const picks = new Map([["Ben", "member"], ["Cal", "viewer"], ["Dee", "member"]]);
  it("goes on after a refusal and says who is left", async () => {
    const no = new Error("Cal is not active.");
    expect(await addAll(picks, ports({ add: vi.fn(async (u) => { if (u === "Cal") throw no; return []; }) }))).toEqual({ added: ["Ben", "Dee"], left: ["Cal"], why: no });
  });
  it("sends the whole list once to a portal that cannot add one person, with those who are there", async () => {
    const p = ports({ add: vi.fn(async () => null) });
    expect(await addAll(picks, p)).toEqual({ added: ["Ben", "Cal", "Dee"], left: [], why: null });
    expect(p.put).toHaveBeenCalledExactlyOnceWith([{ userId: "Asha", role: "manager" }, { userId: "Ben", role: "member" }, { userId: "Cal", role: "viewer" }, { userId: "Dee", role: "member" }]);
  });
});
