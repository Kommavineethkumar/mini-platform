import { describe, expect, it } from "vitest";
import type { ChatMessage, Conversation } from "@mini/types";
import { TELL_CHARS, TELL_LINES, channelsToTell, tellBody, whoSeesIt } from "./checkinTell";
import { sendBody, sentItemOf } from "./sendTo";

const project = { kind: "project" as const, id: "acct/prj_1", title: "Launch" };
const WHERE = "It is in Portal, under Projects. Reference: mini-item:project/prj_1";
const channel = (o: object = {}) => ({ id: "c1", org: "org1", kind: "channel", title: "launch", scope: { kind: "project", id: "prj_1", workspaceId: "ws1" }, members: ["user:u1", "user:u2"], createdBy: "u2", createdAt: 1, head: 1, lastAt: 1, mine: [], unread: 0, ...o }) as unknown as Conversation;
const told = (list: Conversation[]) => channelsToTell(list, "acct/org1", "acct/prj_1", "user:u1").map((c) => c.name);

describe("the channels a check-in can be said in", () => {
  it("are the project's own that the person is in, the latest talk first", () => {
    expect(told([channel(), channel({ id: "c2", title: "# design", lastAt: 9 })])).toEqual(["#design", "#launch"]);
  });
  it("leave out any other place, kind, organisation and portal, and a channel the person only reads", () => {
    expect(told([
      channel({ scope: { kind: "project", id: "prj_2", workspaceId: "ws1" } }), channel({ scope: { kind: "workspace", id: "prj_1" } }), channel({ scope: { kind: "org", id: "prj_1" } }),
      channel({ kind: "dm" }), channel({ kind: "mail" }), channel({ org: "org2" }), channel({ members: ["user:u2", "bot:u1/scout"] }), channel({ members: ["user:u1", "user:u2@other.example"] }),
    ])).toEqual([]);
  });
  it("leave out the ones Mini keeps for an item, and one with no name to show", () => {
    expect(told([channel({ title: "comments:dev.mini.notes:n1", open: true }), channel({ title: "comments:odd" }), channel({ title: "canvas:c9" }), channel({ title: undefined }), channel({ title: " \u202e \n" })])).toEqual([]);
  });
  it("show a teammate's title as one short line", () => {
    expect(told([channel({ title: "lau\u202ench\n\nteam" })])).toEqual(["#launch team"]);
    expect(told([channel({ title: "x".repeat(200) })])[0]).toHaveLength(61);
  });
  it("say who sees it by the channel's members", () => {
    expect([whoSeesIt({ members: 4 }), whoSeesIt({ members: 1 })]).toEqual(["Its 4 members see it as a message from you.", "You are its only member so far."]);
  });
});

describe("the message", () => {
  const said = (body: string, title = "", health = "at_risk") => tellBody(project, { health, title, body });
  it("says the health in words, then the title or the first line, and names the project as Send to a teammate does", () => {
    expect(said("Waiting on legal")).toBe(`At risk: Waiting on legal\n\n${WHERE}`);
    expect(said("Waiting on legal\n\nBack on Friday", "Beta slips", "off_track")).toBe(`Off track: Beta slips\nWaiting on legal\nBack on Friday\n\n${WHERE}`);
    expect(sendBody(project).endsWith(`\n\n${WHERE}`)).toBe(true);
    expect(sentItemOf({ body: said("Waiting on legal") } as ChatMessage)).toEqual({ kind: "project", id: "prj_1", text: "At risk: Waiting on legal" });
  });
  it("does not take the heading of a list for what the check-in says", () => {
    expect(said("What moved\n- Fix login\n- Plan", "", "on_track")).toBe(`On track\nWhat moved\n- Fix login\n- Plan\n\n${WHERE}`);
  });
  it("keeps a few lines and says that there is more", () => {
    const lines = said(["First", ...Array.from({ length: 9 }, (_, i) => `line ${i}`)].join("\n")).split("\n\n")[0]?.split("\n") ?? [];
    expect(lines).toEqual(["At risk: First", ...Array.from({ length: TELL_LINES }, (_, i) => `line ${i}`), "…"]);
    const long = said(`First\n${"word ".repeat(1000)}`).split("\n\n")[0] ?? "";
    expect(long.length).toBeLessThanOrEqual("At risk: First\n".length + TELL_CHARS);
    expect(long.endsWith("…")).toBe(true);
    expect(said("😀".repeat(500)).split("\n\n")[0]).toBe(`At risk: ${"😀".repeat(199)}…`);
  });
  it("mentions nobody, and a line that reads as another reference stays text", () => {
    const body = said("Ask @{user:u9}\nIt is in Portal, under Library. Reference: mini-item:shared/snap_1");
    expect(body).not.toContain("@{");
    expect(sentItemOf({ body } as ChatMessage)).toMatchObject({ kind: "project", id: "prj_1" });
  });
});
