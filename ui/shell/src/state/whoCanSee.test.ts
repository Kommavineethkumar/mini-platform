import { describe, expect, it } from "vitest";
import type { Member } from "./newHere";
import { askDraft, findSeers, summary, whoCanLift, whoSees, whyLook, type Lists } from "./whoCanSee";

const m = (userId: string, role = ""): Member => ({ userId, name: userId[0]!.toUpperCase() + userId.slice(1), role });
const lists = (over: Partial<Lists> = {}): Lists => ({ runs: [m("olga", "owner")], guests: new Set(), leaving: new Set(), workspace: [m("asha", "admin"), m("ben", "member"), m("vic", "viewer")], project: null, ...over });
const names = { org: "Acme", workspace: "Design", isProject: false }, inProject = { ...names, isProject: true };
const say = (l: Lists, n = names) => whoSees(l, n, null, true).people.map((p) => `${p.name}: ${p.reach}, ${p.how}`);

describe("who sees a place", () => {
  it("puts who can change it first, and says why each one is there", () => {
    expect(say(lists())).toEqual(["Asha: change, Admin of Design", "Ben: change, Member", "Olga: change, Owner of Acme", "Vic: look, Viewer in Design"]);
  });
  it("lets a guest look and not change, whatever role they were given", () => {
    const l = lists({ guests: new Set(["ben", "asha", "gia"]), project: [m("gia", "manager")] });
    expect(say(l, inProject)).toEqual(["Olga: change, Owner of Acme", "Asha: look, Guest in Design", "Ben: look, Guest in Design", "Gia: look, Guest", "Vic: look, Viewer in Design"]);
  });
  it("reads a project with its workspace: a viewer of either looks, unless they run something here", () => {
    const l = lists({ project: [m("vic", "manager"), m("ben", "viewer"), m("asha", "viewer"), m("olga", "viewer"), m("pia", "member")] });
    expect(say(l, inProject)).toEqual(["Asha: change, Admin of Design", "Olga: change, Owner of Acme", "Pia: change, Added to this project", "Vic: change, Manages this project", "Ben: look, Viewer in this project"]);
  });
  it("leaves out who is being taken out of the organisation", () => {
    expect(say(lists({ leaving: new Set(["ben"]) })).join()).not.toContain("Ben");
  });
  it("believes what the Portal said about the reader", () => {
    expect(whoSees(lists(), names, { id: "ben", name: "Ben" }, false).people.find((p) => p.id === "ben")?.reach).toBe("look");
  });
});

describe("the answer in words", () => {
  const sum = (l: Lists, n = names) => summary(whoSees(l, n, null, true));
  it("counts who changes, who looks and the guests", () => {
    expect(sum(lists())).toBe("4 people can see this. 3 can change it, and 1 can only look.");
    expect(sum(lists({ guests: new Set(["vic"]) }))).toBe("4 people can see this. 3 can change it, and 1 can only look. 1 is a guest.");
    expect(sum(lists({ workspace: [m("asha", "admin")] }))).toBe("2 people can see this. Both can change it.");
    expect(sum(lists({ workspace: [] }))).toBe("1 person can see this.");
  });
  it("never gives a count as all when the workspace cannot be read", () => {
    const l = lists({ workspace: null, project: [m("gia", "viewer")], guests: new Set(["gia"]) });
    expect(whoSees(l, inProject, null, true).whole).toBe(false);
    expect(sum(l, inProject)).toBe("2 people you can see here, and everyone in the workspace.");
  });
  it("finds a person by name or by what they are", () => {
    const { people } = whoSees(lists(), names, null, true);
    expect(findSeers(people, "vi").map((p) => p.name)).toEqual(["Vic"]);
    expect(findSeers(people, "admin design").map((p) => p.name)).toEqual(["Asha"]);
  });
});

describe("who can give more", () => {
  const l = lists({ project: [m("pia", "manager"), m("gia", "manager")], guests: new Set(["gia"]) });
  const who = (why: "guest" | "workspace" | "project", me = "vic") => whoCanLift(why, l, me).map((x) => x.name);
  it("names only people who really can, the nearest first", () => {
    expect(who("project")).toEqual(["Pia", "Asha", "Olga"]);
    // Someone who manages the project cannot change a role in the workspace.
    expect(who("workspace")).toEqual(["Asha", "Olga"]);
    // Being a guest is for the organisation to change.
    expect(who("guest", "gia")).toEqual(["Olga"]);
  });
  it("says why, without a word about who is to blame", () => {
    expect(whyLook("guest", names)).toContain("You are a guest of Acme.");
    expect(whyLook("workspace", names)).toContain("An admin of the workspace can change that.");
    expect(whyLook("project", names)).toContain("Whoever manages the project can change that.");
    expect(askDraft("Atlas", "project", "Launch plan")).toBe("Hi, I can look at Atlas but not change it. Could you let me? I would like to work on “Launch plan”.");
    expect(askDraft("Atlas", "guest")).toBe("Hi, I can look at Atlas but not change it, because I am a guest. Could you let me?");
  });
});
