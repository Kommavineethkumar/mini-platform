// Which shared chat another one goes on from: what a room may say, whose word counts, and what is cleared away.
import { describe, expect, it } from "vitest";
import { checkNext, staleNext, startedFrom, trailOf } from "../src/core/team/next";
import type { Row, SharedChat } from "../src/core/team/shared";
import type { ConvItem } from "../src/core/types";

const A = "a".repeat(24), B = "b".repeat(24), C = "c".repeat(24);
const amy = { id: "usr_amy", name: "Amy" }, ben = { id: "usr_ben", name: "Ben" }, eve = { id: "usr_eve", name: "Eve" };
const chat = (id: string, by: { id: string; name: string }) => ({ id, by, title: id, updatedAt: 1, version: 1 }) as unknown as SharedChat;
const link = (id: string, after: string, by = ben, at = 10, wrote = by.id): Row => ({ id, by: wrote, at, value: { v: 1, id, after, by, at } });

describe("a link between two shared chats", () => {
  it("holds two chats, a person and a time, and no more", () => {
    const good = link(B, A).value as object;
    expect(checkNext(B, good)).toBeNull();
    for (const bad of [null, [], "x", { ...good, id: A }, { ...good, after: B }, { ...good, after: "x" }, { ...good, by: undefined }, { ...good, at: -1 }, { ...good, v: 2 }, { ...good, title: "Launch" }]) expect(checkNext(B, bad)).not.toBeNull();
  });
  it("counts only when the later chat's own sharer said it, and both are shared", () => {
    const chats = [chat(A, amy), chat(B, ben), chat(C, eve)];
    const trail = trailOf([link(B, A), link(C, A, eve, 20)], chats);
    expect(trail.from.get(B)?.id).toBe(A);
    expect(trail.on.get(A)?.map((n) => n.chat.id)).toEqual([C, B]);
    // Eve says it of Ben's chat, in her name and in his.
    for (const row of [link(B, A, eve), link(B, A, ben, 10, "usr_eve")]) expect(trailOf([row], chats).from.size).toBe(0);
    expect(trailOf([link(B, A)], [chat(B, ben)]).from.size).toBe(0);
  });
  it("is cleared by the one who said it once either chat is gone", () => {
    const rows = [link(B, A), link(C, A, eve)];
    expect(staleNext(rows, [chat(A, amy), chat(B, ben), chat(C, eve)], ben.id)).toEqual([]);
    expect(staleNext(rows, [chat(B, ben), chat(C, eve)], ben.id)).toEqual([B]);
    expect(staleNext(rows, [chat(A, amy), chat(C, eve)], ben.id)).toEqual([B]);
  });
  it("is known from the chat's first message, not from one attached later", () => {
    const said = (id: string, refId?: string): ConvItem => ({ kind: "user", id, text: "x", at: 1, attachments: [{ kind: "chat", label: "l", ...(refId ? { refId } : {}) }] });
    expect(startedFrom([said("u1", `shared:${A}`)])).toBe(A);
    expect(startedFrom([said("u1"), said("u2", `shared:${A}`)])).toBeUndefined();
    expect(startedFrom([said("u1", "shared:../x")])).toBeUndefined();
    // A chat about several of them goes on from none.
    const two = said("u1", `shared:${A}`);
    if (two.kind === "user") two.attachments = [...two.attachments ?? [], ...two.attachments ?? []];
    expect(startedFrom([two])).toBeUndefined();
    expect(startedFrom(undefined)).toBeUndefined();
  });
});
