// "Ask in another project…", what is worked out before anything is shown: the places and their order, which messages may go, what
// goes along, and what the other side reads.
import { describe, expect, it } from "vitest";
import { askThere, askableMessage, carriedLine, carriedOf, chatFor, chatIsAt, findPlaces, otherPlaces, placeAt, projectGone, readPlaces } from "../src/core/askElsewhere";
import { MAX_PREFILL, parseLaunch } from "../src/core/launch";
import type { Conversation, Run } from "../src/core/types";

const listed = {
  active: { workspace: "acct_1/ws_1", project: "p_1" },
  workspaces: [
    { id: "local:home", name: "Personal", kind: "local", projects: [] },
    { id: "ws_1", name: "Studio", kind: "org", account: "acct_1", org: { id: "org_1", name: "Acme" }, projects: [{ id: "p_1", name: "Kitchen" }, { id: "p_2", name: "Garden" }] },
    { id: "ws_2", name: "Sales", kind: "org", account: "acct_1", org: { id: "org_1", name: "Acme" }, projects: [{ id: "p_9", name: "Spring" }] },
  ],
};
const places = readPlaces(listed);
const called = (name: string) => { const p = places.find((x) => x.name === name); if (!p) throw new Error(name); return p; };
const here = { workspace: "acct_1/ws_1", project: "p_1" };
const names = (list: readonly { name: string; line: string }[]) => list.map((p) => [p.name, p.line]);

describe("the places", () => {
  it("are the projects of this workspace, the workspace itself, then the others with theirs, and never where the chat is", () => {
    expect(names(otherPlaces(places, here))).toEqual([["Garden", "Studio · Acme"], ["Studio", "Workspace · Acme"], ["Personal", "Workspace"], ["Sales", "Workspace · Acme"], ["Spring", "Sales · Acme"]]);
    expect(names(otherPlaces(places, { workspace: "local:home" }))[0]).toEqual(["Studio", "Workspace · Acme"]);
  });
  it("name each as Mini's context does: the account before a team's workspace, a local one as it is", () => {
    expect(places.find((p) => p.name === "Garden")?.context).toEqual({ account: "acct_1", org: "org_1", workspace: "acct_1/ws_1", project: "p_2" });
    expect(places.find((p) => p.name === "Sales")?.context).toEqual({ account: "acct_1", org: "org_1", workspace: "acct_1/ws_2" });
    expect(places.find((p) => p.name === "Personal")?.context).toEqual({ workspace: "local:home" });
  });
  it("go by the project a chat is kept in, also one put there from the chat list, which keeps the bare id", () => {
    expect(chatIsAt({ projectId: "p_2", projectWorkspace: "acct_1/ws_1" }, here)).toEqual({ workspace: "acct_1/ws_1", project: "p_2" });
    expect(placeAt(places, { workspace: "ws_1", project: "p_2" })?.name).toBe("Garden");
    expect(placeAt(places, chatIsAt({}, here))?.name).toBe("Kitchen");
    // The same bare id in another account is another workspace.
    expect(placeAt(places, { workspace: "acct_2/ws_1", project: "p_1" })).toBeUndefined();
  });
  it("are none when there is only one, and what is malformed is dropped", () => {
    expect(otherPlaces(readPlaces({ workspaces: [listed.workspaces[0]] }), { workspace: "local:home" })).toEqual([]);
    for (const bad of [null, "x", {}, { workspaces: "x" }, { workspaces: [null, 4, {}, { id: "a" }, { name: "b" }, { id: "with space", name: "c" }, { id: "x".repeat(201), name: "d" }] }]) expect(readPlaces(bad)).toEqual([]);
    const odd = readPlaces({ workspaces: [{ id: "w", name: `A\u202e\n${"b".repeat(300)}`, org: "Acme", projects: [{ id: 3, name: "x" }, { id: "p", name: "  " }, { id: "q", name: "Q" }] }] });
    expect(odd.map((p) => p.name.length <= 80 && !/[\n\u202e]/.test(p.name))).toEqual([true, true]);
  });
  it("are found by any of their words", () => {
    expect(findPlaces(places, "sales spr").map((p) => p.name)).toEqual(["Spring"]);
    expect(findPlaces(places, "  ")).toHaveLength(places.length);
  });
});

const run = (o: Partial<Run> = {}) => ({ id: "r1", origin: "ui", context: { workspace: "w" }, steps: [], ...o }) as unknown as Run;
const conv = (o: Partial<Conversation> = {}) => ({ id: "c1", items: [{ kind: "user", id: "m1", text: "What is left to do?", at: 1 }, { kind: "run", id: "i1", runId: "r1", at: 1 }], ...o }) as unknown as Conversation;

describe("which messages may go", () => {
  it("the person's own", () => { expect(askableMessage(conv(), { r1: run() }, undefined, "m1")?.text).toBe("What is left to do?"); });
  it.each<[string, Conversation, Run | undefined, unknown]>([
    ["a bot's chat", conv({ bot: true }), run(), undefined],
    ["a mail's chat", conv({ mailOf: "b1" }), run(), undefined],
    ["a run that used a private tab", conv(), run({ steps: [{ kind: "tool", output: { private: true } }] as never }), undefined],
    ["a run walled in a Room", conv(), run({ context: { workspace: "w", room: "rm_birch001" } as never }), undefined],
    ["a window in a Room", conv(), run(), { id: "rm_birch001", name: "Birch" }],
    ["a run that is not on record", conv(), undefined, undefined],
    ["a message a worker sent", conv(), run({ origin: "worker" }), undefined],
  ])("not from %s", (_what, c, r, room) => { expect(askableMessage(c, { r1: r }, room, "m1")).toBeUndefined(); });
  it("not an answer, nor a message with no words", () => {
    expect(askableMessage(conv(), { r1: run() }, undefined, "i1")).toBeUndefined();
    expect(askableMessage(conv({ items: [{ kind: "user", id: "m1", text: " ", at: 1 }] }), {}, undefined, "m1")).toBeUndefined();
  });
});

describe("what goes along", () => {
  const url = "https://a.example/tap?id=4&token=abc#x";
  const attachments = [
    { kind: "page", label: "Taps", url, excerpt: "said on the page", from: { kind: "page" as const, url, title: "All about taps", quote: "said on the page" } },
    { kind: "page", label: "Local", url: "file:///etc/hosts" },
    { kind: "text", label: "A note", from: { kind: "note" as const, id: "n1" } },
    { kind: "image", label: "Photo", data: "AAAA", mediaType: "image/png" }, { kind: "chat", label: "Old chat" }, { kind: "file", label: "plan.md", url: "https://a.example/plan.md" },
  ];
  it("is the words, and a web page as its title and address with nothing that signs in", () => {
    const c = carriedOf({ text: "  Which tap?  ", attachments });
    expect(c).toEqual({ prefill: "Which tap?", pages: [{ kind: "page", title: "All about taps", url: "https://a.example/tap?id=4" }], stays: 5, cut: false });
    expect(askThere(called("Kitchen"), c, "cx_0123456789abcdef")).toEqual({
      view: "main", slot: "pane", context: { account: "acct_1", org: "org_1", workspace: "acct_1/ws_1", project: "p_1" },
      params: { source: "elsewhere", crossing: "cx_0123456789abcdef", prefill: "Which tap?", attachments: c.pages, data: { project: "p_1" } },
    });
  });
  it("says in one line what goes and what stays", () => {
    expect(carriedLine(carriedOf({ text: "Hi" }))).toBe("");
    expect(carriedLine(carriedOf({ text: "Hi", attachments: attachments.slice(2) }))).toBe("Attached items stay here.");
    expect(carriedLine(carriedOf({ text: "Hi", attachments: attachments.slice(0, 1) }))).toBe("The web page goes along.");
    expect(carriedLine(carriedOf({ text: "Hi", attachments }))).toBe("The web page goes along. Other attached items stay here.");
  });
  it("cuts words longer than a draft holds, and says so", () => {
    const c = carriedOf({ text: `${"a".repeat(MAX_PREFILL - 1)}😀 and more` });
    expect(c.prefill).toBe("a".repeat(MAX_PREFILL - 1));
    expect(carriedLine(c)).toBe("Only the start of it fits.");
  });
});

describe("the other side", () => {
  const params = askThere(called("Garden"), carriedOf({ text: "Which tap?", attachments: [{ kind: "page", label: "Taps", url: "https://a.example/tap" }] })).params;
  it("reads a draft that is never sent, whatever else it says", () => {
    const l = parseLaunch({ ...params, send: true, chat: "c9" });
    expect(l).toMatchObject({ prefill: "Which tap?", send: false, source: "elsewhere", elsewhere: { id: params.crossing, project: "p_2" }, attachments: [{ kind: "page", label: "Taps", text: "URL: https://a.example/tap", url: "https://a.example/tap" }] });
    expect(l.chat).toBeUndefined();
  });
  it("takes nothing for one without its id or its words", () => {
    for (const p of [{ ...params, crossing: "x" }, { ...params, prefill: " " }, { ...params, source: "intent" }]) expect(parseLaunch(p).elsewhere).toBeUndefined();
    expect(parseLaunch({ ...params, data: "x" }).elsewhere).toEqual({ id: params.crossing, project: "" });
  });
  it("keeps the chat in the project it is in, by its name, and in none in a workspace or an unknown project", () => {
    expect(chatFor("c", 5, here, places)).toEqual({ id: "c", title: "New chat", createdAt: 5, updatedAt: 5, items: [], history: [], project: "Kitchen", projectId: "p_1", projectWorkspace: "acct_1/ws_1" });
    expect(chatFor("c", 5, { workspace: "local:home" }, places)).not.toHaveProperty("projectId");
    expect(chatFor("c", 5, { workspace: "acct_1/ws_1", project: "p_7" }, places)).not.toHaveProperty("projectId");
  });
  it("tells a project that is gone from one it is in", () => {
    expect(projectGone({ id: "x", project: "p_2" }, { workspace: "acct_1/ws_1" })).toBe(true);
    expect(projectGone({ id: "x", project: "p_2" }, { workspace: "acct_1/ws_1", project: "p_2" })).toBe(false);
    expect(projectGone({ id: "x", project: "" }, { workspace: "local:home" })).toBe(false);
  });
});
