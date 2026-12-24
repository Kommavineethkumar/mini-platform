import { describe, expect, it } from "vitest";
import type { Address, ChatMessage, Message } from "@mini/types";
import { parseItemLink } from "@mini/types/itemLink";
import { addProblem, backLine, boardAt, forWhom, messageLink, messageOfKey, newestOf, noteText, startOf, usualBoard } from "./fromMessage";

const names = { "user:bea": "Bea Lund" };
const msg = (body: string): Message => ({ id: "m1", conversation: "c1", seq: 1, from: "user:bea" as Address, body, mentions: [], hops: 0, at: Date.parse("2027-03-01T10:00:00") } as unknown as Message);

describe("the way back to a message", () => {
  it("names the conversation and the message, and where to be, and nothing else", () => {
    const link = messageLink("c1", "m1", { workspace: "ws1", project: "p1" });
    expect(parseItemLink(link)).toEqual({ app: "dev.mini.portal", view: "main", key: "message:c1/m1", workspace: "ws1", project: "p1" });
    expect(messageOfKey("message:c1/m1")).toEqual({ conversation: "c1", message: "m1" });
  });
  it("reads no other key as a message, and makes no link for an id that cannot be one", () => {
    for (const key of ["message:c1", "message:c1/m1/x", "message:../m1", "project:p1", "message:c1/", `message:${"a".repeat(51)}/m1`]) expect(messageOfKey(key)).toBeUndefined();
    expect(messageLink("a b", "m1", { workspace: "ws1" })).toBeNull();
    expect(backLine(null)).toBe("");
  });
});

describe("what the form starts with", () => {
  it("takes the line that names a day, with its day and hour", () => {
    expect(startOf(msg("Hello all\nPrint shop on 5 March 2027 at 3pm"), names, "2027-03-01")).toEqual({ title: "Print shop on 5 March 2027 at 3pm", day: "2027-03-05", time: "15:00" });
  });
  it("takes the words selected in it, and not words from anywhere else", () => {
    const m = msg("Call the print shop, then tell @{user:bea}");
    expect(startOf(m, names, "2027-03-01", " the print\n shop ").title).toBe("the print shop");
    expect(startOf(m, names, "2027-03-01", "another message").title).toBe("Call the print shop, then tell @Bea Lund");
  });
  it("is empty for a message that only carries a task", () => {
    expect(startOf(msg("mini://open?app=dev.mini.teamboard&view=main&item=task%3At1&ws=ws1"), names, "2027-03-01")).toEqual({ title: "", day: "", time: "09:00" });
  });
});

it("says why it cannot be added yet", () => {
  const now = new Date("2027-03-01T10:00:00"), d = { title: "Call", day: "", time: "09:00" };
  expect(addProblem("task", d, now)).toBeNull();
  expect(addProblem("note", { ...d, title: " " }, now)).toBe("Write what to keep.");
  expect(addProblem("event", d, now)).toBe("Pick a day.");
  expect(addProblem("event", { ...d, day: "2027-03-01" }, now)).toBe("That time has already passed.");
});

it("a note keeps the message, who wrote it, and the way back; a short one is not said twice", () => {
  expect(noteText("Print shop", msg("Call the print shop.\nAsk about paper."), "Bea Lund", names, "mini://x")).toBe("Print shop\n\n> Call the print shop.\n> Ask about paper.\n\nBea Lund wrote this in Messages. mini://x");
  expect(noteText("Call them", msg("Call them"), "You", names, null)).toBe("Call them\n\nYou wrote this in Messages.");
});

describe("where a task goes", () => {
  const spaces = [{ id: "acct/ws1", projects: [{ id: "acct/p1" }] }, { id: "acct/ws2" }];
  const options = [{ value: "workspace:ws1" }, { value: "project:p1" }, { value: "workspace:ws2" }];
  it("starts on the conversation's own board, else the open workspace's, else the first", () => {
    expect(usualBoard({ scope: { kind: "project", id: "p1", workspaceId: "ws1" } }, "acct/ws2", options)).toBe("project:p1");
    expect(usualBoard({ scope: { kind: "org", id: "org1" } }, "acct/ws2", options)).toBe("workspace:ws2");
    expect(usualBoard({ scope: { kind: "workspace", id: "gone" } }, "", options)).toBe("workspace:ws1");
    expect(usualBoard(null, "", [])).toBe("");
  });
  it("knows a project's workspace, and only boards this person has", () => {
    expect(boardAt("project:p1", spaces)).toEqual({ workspace: "ws1", project: "p1" });
    expect(boardAt("workspace:ws2", spaces)).toEqual({ workspace: "ws2" });
    expect(boardAt("workspace:ws9", spaces)).toBeNull();
    expect(boardAt("project:p9", spaces)).toBeNull();
  });
  it("offers it to the people here on this portal, the reader first, and never to a bot or another portal's person", () => {
    expect(forWhom(["user:bea", "user:amy", "bot:amy/helper", "user:cy@other.example"] as Address[], "user:amy" as Address)).toEqual(["user:amy", "user:bea"]);
  });
});

it("Tab stops at the newest message that is really there", () => {
  const items = [msg("a"), { ...msg("b"), id: "m2" }, { ...msg("c"), id: "m3", notice: { kind: "x" } }, { pending: true, clientId: "z", body: "d" }] as unknown as ChatMessage[];
  expect(newestOf(items)).toBe("m2");
  expect(newestOf([])).toBeUndefined();
});
