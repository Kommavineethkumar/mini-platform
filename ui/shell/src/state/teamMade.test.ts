// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { DID_STOPPED, type ActivityEntry } from "@mini/types/teamActivity";
import { sharedWith, usedFirst } from "./teamMade";

const app = (packageId: string, more = {}) => ({ packageId, name: packageId.toUpperCase(), source: "portal:acc", publisher: "Priya", scopeKind: "workspace", scopeId: "ws", ...more });
const scope = { kind: "workspace" as const, account: "acc", workspaceId: "acc/ws" };
const use = (id: string, at: number, did = "added a row"): ActivityEntry => ({ id: `${id}${at}`, app: id, key: "k", title: "K", by: { id: "u", name: "U" }, at, did: [did], seq: at });

describe("the apps shared with a place", () => {
  it("are the workspace's, and in a project the project's too, never another place's or the public ones", () => {
    const all = [app("b"), app("a"), app("p", { scopeKind: "project", scopeId: "p1" }), app("x", { scopeId: "other" }), app("o", { scopeKind: "org", scopeId: "org" }), app("m", { source: "local" }), app("e", { source: "portal:else" }), app("n", { name: "  " })];
    expect(sharedWith(all as never, scope).map((a) => a.id)).toEqual(["a", "b"]);
    expect(sharedWith(all as never, { ...scope, kind: "project", projectId: "p1" }).map((a) => a.id)).toEqual(["a", "b", "p"]);
  });
  it("come in the order people used them, then by name", () => {
    const all = sharedWith([app("a"), app("b"), app("c")] as never, scope);
    expect(usedFirst(all, [use("c", 5), use("b", 9), use("a", 20, DID_STOPPED)]).map((a) => a.id)).toEqual(["b", "c", "a"]);
  });
});
