// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { personalCollabScope, type CollabScope } from "@mini/types";
import { coreRoomPath, parseCoreDoc } from "./coreRooms";

const team = { kind: "project", key: "k", account: "acct_1", orgId: "acme", workspaceId: "acct_1/ws_1", projectId: "acct_1/prj_1" } as unknown as CollabScope;

describe("Mini's own team rooms", () => {
  it("names the room of the scope under Mini's own app id", () => {
    const url = new URL(coreRoomPath(team, "people", "/presence") ?? "", "http://x");
    expect(url.pathname).toBe("/api/v1/collab/project/acct_1%2Fprj_1/people/presence");
    expect(Object.fromEntries(url.searchParams)).toEqual({ account: "acct_1", org: "acme", app_id: "core" });
  });
  it("has no room where nobody else is", () => {
    expect(coreRoomPath(personalCollabScope("ws_local", { workspace: "Mine" }), "items")).toBeNull();
    expect(coreRoomPath({ ...team, projectId: undefined } as CollabScope, "items")).toBeNull();
  });
  it("reads a whole room, leaving out what was deleted", () => {
    const d = parseCoreDoc({ head: 4, entries: { a: { value: { n: 1 }, seq: 3, by: "u1", at: 9 }, b: { tomb: true, seq: 4 }, c: 7 } });
    expect(d).toEqual({ head: 4, whole: true, gone: [], entries: [{ id: "a", value: { n: 1 }, seq: 3, by: "u1", at: 9 }] });
  });
  it("reads only the changes, from an answer or an event", () => {
    const d = parseCoreDoc({ head: 6, ops: [{ op: "set", id: "a", value: 1, seq: 5, by: "u1", at: 2 }, { op: "del", id: "b", seq: 6 }, { op: "arr", key: "z" }, null] });
    expect(d).toEqual({ head: 6, whole: false, gone: ["b"], entries: [{ id: "a", value: 1, seq: 5, by: "u1", at: 2 }] });
  });
  it("reads nothing from an answer that is not a room", () => {
    for (const raw of [null, "no", [], { entries: [] }]) expect(parseCoreDoc(raw).entries).toEqual([]);
  });
});
