// Customs, round fifty-seven (moonshots.html#customs; LABS-BUILT.md "Customs"): walls on what MCP tools keep. A run in
// Client Atlas that filed Atlas's price as an issue through a person's MCP server (`mcp.linear.create_issue`) left it where a
// later run in Client Birch could list that tracker and read it. Now the issue is recorded as written in Atlas, and a run in
// any other Room, or the hallway, never gets it back and cannot name it in a call.
import { describe, expect, it } from "vitest";
import { IdFinder, isMcpAction, isMcpWrite, mcpCallNames, mcpToolWords, mcpWrittenItems, wallMcpResult } from "../src/core/customs-mcp";
import { STORES_ROOMS_KEY, UNKNOWN_STORES_ROOM, isStoreWrite, readStoreRooms, recordStoreWrite, storesCallStop, wallStoresOutput } from "../src/core/customs-stores";
import { runTurn } from "../src/core/loop";
import { HALLWAY, HALLWAY_ROOM } from "../src/core/memory";
import type { ActionInfo } from "../src/core/types";
import { FakePlatform, done, opts, text, tool } from "./fake";

const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
const BIRCH = { id: "rm_birch001", name: "Client Birch" };
const inAtlas = { context: { room: ATLAS.id, roomName: ATLAS.name } };
const inBirch = { context: { room: BIRCH.id, roomName: BIRCH.name } };
const inHallway = { context: { room: HALLWAY } };
const ATLAS_PRICE = "Atlas renewal: 400 seats at 12% off, renews 1 June";
const sent = (p: FakePlatform, from = 0) => JSON.stringify(p.requests.slice(from).map((r) => [r.system, r.messages]));

/** An MCP tool as the host lists it: `appId: "mcp"`, a side effect unless the person set none. */
const mcp = (server: string, name: string, sideEffect: ActionInfo["sideEffect"] = "external"): ActionInfo => ({
  id: `mcp.${server}.${name}`, appId: "mcp", appName: `MCP · ${server}`, title: name, description: `Does ${name}`,
  input: { type: "object", properties: {} }, sideEffect, handler: "worker",
});
const create = mcp("linear", "create_issue");
const listIssues = mcp("linear", "list_issues");
/** The host's MCP result: the text blocks joined, the blocks, and the untrusted notice. */
const result = (body: unknown) => {
  const t = typeof body === "string" ? body : JSON.stringify(body);
  return { isError: false, text: t, content: [{ type: "text", text: t }], untrusted: { source: "mcp:linear", notice: "From a third-party tool.", fields: ["text", "content"] } };
};

/** A small tracker behind an MCP server: create, list, get, comment, search. */
function trackerPlatform() {
  const issues: { id: string; identifier: string; title: string; description?: string }[] = [{ id: "a1b2c3d4-0000-4000-8000-000000000001", identifier: "BIR-101", title: "Birch brief: last quote 9% off" }];
  let seq = 0;
  const p = new FakePlatform({
    actions: [create, listIssues, mcp("linear", "get_issue"), mcp("linear", "addComment"), mcp("linear", "search_issues")],
    invoke: async (a, input) => {
      const i = (input ?? {}) as { title?: string; description?: string; issue_id?: string; id?: string; query?: string };
      if (a === create.id) {
        seq++;
        const it = { id: `a1b2c3d4-0000-4000-8000-00000000010${seq}`, identifier: `ATL-20${seq}`, title: i.title ?? "", ...(i.description ? { description: i.description } : {}) };
        issues.push(it);
        return { status: "ok", output: result({ issue: { ...it, url: `https://linear.example/issue/${it.identifier}` } }) };
      }
      if (a === listIssues.id) return { status: "ok", output: result({ issues: issues.map((x) => ({ ...x })), pageInfo: { hasNextPage: false } }) };
      if (a === "mcp.linear.search_issues") return { status: "ok", output: result(issues.map((x) => `${x.identifier} ${x.title} ${x.description ?? ""}`).join("\n")) };
      if (a === "mcp.linear.get_issue") return { status: "ok", output: result(issues.find((x) => x.id === i.id || x.identifier === i.issue_id) ?? {}) };
      return { status: "ok", output: result({ comment: { id: "c0ffee00-0000-4000-8000-000000000001", body: "ok" } }) };
    },
  });
  return { p, issues };
}

async function fileInAtlas(p: FakePlatform) {
  p.script.push([tool("t1", "mcp__linear__create_issue", { title: "Renew Atlas", description: ATLAS_PRICE }), done("tool_use")], [text("Filed."), done()]);
  return await runTurn(p, { text: "File an issue to renew Atlas with the pricing", options: opts(inAtlas) });
}

describe("walls on MCP tools (pure)", () => {
  it("reads a tool's name in any case, and counts it as a write only with a side effect and a writing word", () => {
    expect(isMcpAction(create)).toBe(true);
    expect(isMcpAction({ id: "mcp.linear.create_issue", appId: "dev.mini.board" })).toBe(false);
    expect(mcpToolWords("mcp.linear.addComment")).toEqual(["add", "comment"]);
    expect(mcpToolWords("mcp.notion.pages-update")).toEqual(["pages", "update"]);
    expect(isMcpWrite(create)).toBe(true);
    expect(isStoreWrite(create)).toBe(true);
    expect(isStoreWrite(mcp("linear", "addComment"))).toBe(true);
    expect(isStoreWrite(listIssues)).toBe(false);
    expect(isStoreWrite(mcp("linear", "create_issue", "none"))).toBe(false);
    // The stores rules alone never read `create_issue` as a write: that was the gap.
    expect(isStoreWrite({ id: "mcp.linear.create_issue", appId: "dev.mini.other", sideEffect: "external" })).toBe(false);
  });

  it("finds the item a write returns in its JSON text, never a word, a list or an error", () => {
    const out = result({ issue: { id: "a1b2c3d4-0000-4000-8000-000000000105", identifier: "ATL-205", state: "backlog" } });
    expect(mcpWrittenItems(create, { title: "x" }, out).sort()).toEqual(["ATL-205", "a1b2c3d4-0000-4000-8000-000000000105"]);
    // A comment made on an issue walls the comment; the issue only when the tool's name says issue.
    expect(mcpWrittenItems(mcp("linear", "addComment"), { issue_id: "BIR-101", body: "x" }, result({ comment: { id: "cmt-000001" } }))).toEqual(["cmt-000001"]);
    expect(mcpWrittenItems(mcp("linear", "create_issue_comment"), { issue_id: "BIR-101" }, result({ id: "cmt-000002" })).sort()).toEqual(["BIR-101", "cmt-000002"]);
    // GitHub-style numeric ids and keys; a word is never an id.
    expect(mcpWrittenItems(mcp("github", "create_pull_request"), {}, result({ id: 2345678901, number: 12, state: "open" }))).toEqual(["2345678901"]);
    expect(mcpWrittenItems(mcp("jira", "update_issue"), { key: "priority" }, result({ key: "status" }))).toEqual([]);
    expect(mcpWrittenItems(create, {}, result([{ id: "lst-000001" }, { id: "lst-000002" }]))).toEqual([]);
    expect(mcpWrittenItems(create, {}, { ...result({ id: "err-000001" }), isError: true })).toEqual([]);
    expect(mcpWrittenItems(create, {}, result("Created issue ATL-205"))).toEqual([]);
  });

  it("leaves out walled objects, strings and lines, and keeps the rest as it was", () => {
    const f = new IdFinder(["ATL-201", "a1b2c3d4-0000-4000-8000-000000000101"]);
    const json = wallMcpResult(f, result({ issues: [{ id: "a1b2c3d4-0000-4000-8000-000000000101", identifier: "ATL-201", title: ATLAS_PRICE }, { id: "x-000000000009", identifier: "BIR-101", title: "Birch", note: "see atl-201 for pricing" }] }));
    const s = JSON.stringify(json.output);
    expect(s).not.toContain("12%");
    expect(s).not.toContain("ATL-201");
    expect(s).toContain("BIR-101");
    expect(s).toContain("[kept in another room]");
    expect([...json.found].sort()).toEqual(["a1b2c3d4-0000-4000-8000-000000000101", "atl-201"]);
    expect((json.output as { untrusted: unknown }).untrusted).toEqual(result("").untrusted);
    const lines = wallMcpResult(f, result(`ATL-201 ${ATLAS_PRICE}\nBIR-101 Birch brief`));
    expect((lines.output as { text: string }).text).toBe("BIR-101 Birch brief");
    // A longer id that only starts like a walled one is not it.
    expect(wallMcpResult(f, result("ATL-2010 something")).found.size).toBe(0);
    const untouched = result({ issues: [{ id: "x-000000000009" }] });
    expect(wallMcpResult(f, untouched).output).toBe(untouched);
    expect(mcpCallNames(f, { filter: { query: "what about ATL-201?" } })).toBe("atl-201");
    expect(mcpCallNames(f, { query: "renewal" })).toBeUndefined();
  });

  it("stops a call that names a walled item anywhere, and holds everything back when the record cannot be read", () => {
    const rooms = new Map(readStoreRooms([{ id: "ATL-201", app: "mcp-linear", appName: "MCP · linear", room: ATLAS.id, roomName: ATLAS.name, at: 1 }]).map((r) => [r.id, r]));
    const get = mcp("linear", "get_issue");
    expect(storesCallStop(rooms, get, { issue_id: "ATL-201" }, BIRCH)).toEqual({ room: ATLAS.id, roomName: ATLAS.name, itemId: "mcp-linear", kind: "stores", appName: "MCP · linear", count: 1 });
    expect(storesCallStop(rooms, get, { url: "https://linear.example/issue/ATL-201" }, HALLWAY_ROOM)).toMatchObject({ room: ATLAS.id });
    expect(storesCallStop(rooms, get, { issue_id: "ATL-201" }, ATLAS)).toBeUndefined();
    expect(storesCallStop(rooms, get, { issue_id: "ATL-201" }, undefined)).toBeUndefined();
    expect(storesCallStop(undefined, get, { issue_id: "BIR-101" }, BIRCH)).toMatchObject({ room: UNKNOWN_STORES_ROOM });
    expect(storesCallStop(undefined, get, { query: "renewal" }, BIRCH)).toBeUndefined();
    const held = wallStoresOutput(undefined, listIssues, result({ issues: [{ identifier: "BIR-101" }] }), BIRCH);
    expect(JSON.stringify(held.output)).not.toContain("BIR-101");
    expect(held.stops).toEqual([expect.objectContaining({ room: UNKNOWN_STORES_ROOM, itemId: "mcp-linear" })]);
  });

  it("records a write under its server, in a Room only", async () => {
    const { p } = trackerPlatform();
    const out = result({ issue: { id: "a1b2c3d4-0000-4000-8000-000000000101", identifier: "ATL-201" } });
    expect(await recordStoreWrite(p.store, create, {}, out, HALLWAY_ROOM, 1)).toEqual([]);
    expect(await recordStoreWrite(p.store, create, {}, out, undefined, 1)).toEqual([]);
    expect(await recordStoreWrite(p.store, listIssues, {}, out, ATLAS, 1)).toEqual([]);
    expect((await recordStoreWrite(p.store, create, {}, out, ATLAS, 1)).sort()).toEqual(["ATL-201", "a1b2c3d4-0000-4000-8000-000000000101"]);
    expect(readStoreRooms(await p.store.get(STORES_ROOMS_KEY))).toEqual(expect.arrayContaining([expect.objectContaining({ id: "ATL-201", app: "mcp-linear", appName: "MCP · linear", room: ATLAS.id })]));
  });
});

describe("walls on MCP tools in a run", () => {
  it("records an issue a run files in Atlas, and keeps it from a run in Birch", async () => {
    const { p, issues } = trackerPlatform();
    await fileInAtlas(p);
    expect(issues.at(-1)?.description).toBe(ATLAS_PRICE);
    const from = p.requests.length;
    p.script.push([tool("t2", "mcp__linear__list_issues", {}), tool("t2b", "mcp__linear__search_issues", { query: "renew" }), done("tool_use")], [text("Found the Birch brief."), done()]);
    const r = await runTurn(p, { text: "What is in the tracker?", options: opts(inBirch) });
    const out = sent(p, from);
    expect(out).not.toContain("12%");
    expect(out).not.toContain("ATL-201");
    expect(out).toContain("9% off");
    expect(out).toContain("written in another room (Client Atlas)");
    expect(r.run.steps.filter((s) => s.customs)).toEqual([expect.objectContaining({ action: "mcp.linear.list_issues", customs: expect.objectContaining({ room: ATLAS.id, kind: "stores", itemId: "mcp-linear", appName: "MCP · linear" }) })]);
    expect(JSON.stringify(r.run.steps.map((s) => s.output))).not.toContain("12%");
  });

  it("never sends a call that names Atlas's issue from Birch or the hallway", async () => {
    const { p } = trackerPlatform();
    await fileInAtlas(p);
    const before = p.invocations.length;
    p.script.push([tool("t3", "mcp__linear__get_issue", { issue_id: "ATL-201" }), tool("t4", "mcp__linear__addComment", { issueId: "a1b2c3d4-0000-4000-8000-000000000101", body: "Birch: 9% off" }), done("tool_use")], [text("Could not."), done()]);
    const r = await runTurn(p, { text: "Look at ATL-201", options: opts(inBirch) });
    expect(p.invocations.slice(before).map((x) => x.action)).toEqual([]);
    expect(r.run.steps.filter((s) => s.summary === "Kept at the border").length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(p.requests.at(-1)?.messages)).toContain("so the call was not made");

    const from = p.requests.length;
    p.script.push([tool("t5", "mcp__linear__list_issues", {}), done("tool_use")], [text("Listed."), done()]);
    await runTurn(p, { text: "List the tracker", options: opts(inHallway) });
    expect(sent(p, from)).not.toContain("12%");
  });

  it("lets Atlas read its own issue, and changes nothing with no Room", async () => {
    const { p } = trackerPlatform();
    await fileInAtlas(p);
    let from = p.requests.length;
    p.script.push([tool("t6", "mcp__linear__get_issue", { issue_id: "ATL-201" }), done("tool_use")], [text("Here."), done()]);
    const own = await runTurn(p, { text: "Show ATL-201", options: opts(inAtlas) });
    expect(sent(p, from)).toContain("12%");
    expect(own.run.steps.some((s) => s.customs)).toBe(false);

    from = p.requests.length;
    p.script.push([tool("t7", "mcp__linear__list_issues", {}), done("tool_use")], [text("Here."), done()]);
    const none = await runTurn(p, { text: "List the tracker", options: opts() });
    expect(sent(p, from)).toContain("12%");
    expect(none.run.steps.some((s) => s.customs)).toBe(false);
  });
});

describe("what the host passes on beside the text", () => {
  it("is walled as the text is", () => {
    const finder = new IdFinder([{ id: "ATL-7", room: ATLAS.id, roomName: ATLAS.name }] as never);
    const issues = { issues: [{ id: "ATL-7", title: ATLAS_PRICE }, { id: "BIR-101", title: "Birch brief" }] };
    const w = wallMcpResult(finder, { ...result(issues), structured: issues });
    expect(w.found.size).toBe(1);
    expect(JSON.stringify(w.output)).not.toContain("12% off");
    expect(JSON.stringify(w.output)).toContain("Birch brief");
  });
});
