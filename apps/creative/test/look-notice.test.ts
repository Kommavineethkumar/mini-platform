// Telling in the inbox who is asked to look, and who asked that it was answered (src/lookNotice.ts): the words, what they never
// hold, and what is said when the portal refuses.
import { beforeEach, expect, it, vi } from "vitest";
import type { CollabScope } from "@mini/types";

const api = vi.hoisted(() => ({ create: vi.fn(), open: vi.fn(), at: vi.fn(), send: vi.fn(), close: vi.fn(), messages: true }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: { get messages() { return api.messages ? { at: api.at } : undefined; } } }));
const { canTell, lookNotice, plainWords, tellLook } = await import("../src/lookNotice");

const ASHA = { id: "u_asha", name: "Asha" }, BEN = { id: "u_ben", name: "Ben" };
const session = { id: "boxes", title: "Launch names" };
const scope = { kind: "project", key: "k", account: "acc", orgId: "one", workspaceId: "acc/ws_1", projectId: "acc/prj_1", self: ASHA } as unknown as CollabScope;

beforeEach(() => {
  api.messages = true;
  for (const f of [api.create, api.open, api.at, api.send, api.close]) f.mockReset();
  api.at.mockReturnValue({ create: api.create, open: api.open }); api.create.mockResolvedValue({ id: "conv" });
  api.open.mockReturnValue({ send: api.send, close: api.close }); api.send.mockResolvedValue({});
});

it("asks in one plain line that names one person, says which session, and leads back to it", () => {
  expect(lookNotice({ to: BEN, about: "card", asks: true, note: "Is the blue right?" }, session, scope)).toEqual({
    channel: "the session “Launch names”", body: "@{user:u_ben} Please look at a card: Is the blue right?\nmini://open?app=dev.mini.creative&item=boxes&ws=ws_1&prj=prj_1" });
  expect(lookNotice({ to: BEN, about: "session", asks: true }, { ...session, title: " " }, scope)).toMatchObject({ channel: "the session “Untitled”", body: expect.stringMatching(/^@\{user:u_ben\} Please look at this session\.\n/) });
});

it("brings the answer to whoever asked", () => {
  expect(lookNotice({ to: ASHA, about: "card", asks: false, change: null }, session, scope)?.body).toMatch(/^@\{user:u_asha\} I looked at a card: looks good\.\n/);
  expect(lookNotice({ to: ASHA, about: "session", asks: false, change: "Fewer words" }, session, scope)?.body).toMatch(/^@\{user:u_asha\} I looked at this session and would change something: Fewer words\n/);
});

it("names nobody else, whatever was typed, and stays short", () => {
  expect(plainWords("ask @Cy or @{user:u_cy},\n mail a@b.test", 200)).toBe("ask Cy or {user:u_cy}, mail a@b.test");
  const { channel, body } = lookNotice({ to: BEN, about: "card", asks: true, note: "x".repeat(900) }, { id: "boxes", title: `@everyone ${"y".repeat(200)}` }, scope) ?? { channel: "@", body: "" };
  expect(channel).not.toContain("@");
  expect([...channel].length).toBeLessThan(80);
  expect([...body].length).toBeLessThan(400);
});

it("sends one message as the person, in an open channel of the session's project, and closes what it opened", async () => {
  expect(await tellLook({ to: BEN, about: "card", asks: true }, session, scope)).toBe(true);
  expect(api.at).toHaveBeenCalledWith({ account: "acc", org: "one" });
  expect(api.create).toHaveBeenCalledWith({ kind: "channel", title: "the session “Launch names”", scope: { kind: "project", id: "prj_1" }, members: [], open: true, from: "user:u_asha" });
  expect(api.send).toHaveBeenCalledTimes(1);
  expect(api.close).toHaveBeenCalledTimes(1);
});

it("says when it was refused, tells nobody about their own ask, and is quiet in a Mini without messages", async () => {
  api.send.mockRejectedValueOnce(new Error("read only"));
  expect(await tellLook({ to: BEN, about: "card", asks: true }, session, scope)).toBe(false);
  api.send.mockClear();
  expect(await tellLook({ to: ASHA, about: "card", asks: false, change: null }, session, scope)).toBe(true);
  api.messages = false;
  expect([canTell(), await tellLook({ to: BEN, about: "card", asks: true }, session, scope)]).toEqual([false, true]);
  expect(api.send).not.toHaveBeenCalled();
});
