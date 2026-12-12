// The project brief (handoff Prompt 31): two people on one project, each on their own device, writing one brief.
// The rooms are the SDK's real `mini.collab` rooms; only the portal is a stand-in (`brief-portal.ts`) that keeps the
// portal's compare-and-set, merge and permission rules.
import { describe, expect, it, vi } from "vitest"
import { MiniApiError } from "@mini/sdk";
import { briefSession, diffLines, MAX_HEADING, MAX_SECTIONS, draftStore, joinSections, orderedSections, initializeSharedBrief, shareAsBrief, splitSections, validSection, type BriefRoom, type Section } from "../src/brief";
import { briefPortal } from "./brief-portal";

const tick = () => new Promise((r) => setTimeout(r, 0));
async function settle() { for (let i = 0; i < 5; i++) await tick(); }
/** The room sends at most 10 heartbeats a second (and one went out when it opened): wait out that window. */
const heartbeat = async () => { await new Promise((r) => setTimeout(r, 120)); await settle(); };

/** Ada (member) and Ben (member) open the same project's brief, which Ada starts from a personal note. */
async function twoWriters(text = "# Goal\nShip the beta.\n\n# Risks\nNone yet.\nMore later.\nEnd.") {
  const portal = briefPortal();
  const ada = portal.user("usr_ada", "Ada", "member");
  const ben = portal.user("usr_ben", "Ben", "member");
  const roomA = await ada.open();
  await shareAsBrief(roomA, text);
  const roomB = await ben.open();
  await settle();
  const a = briefSession(roomA, draftStore(ada.kv, roomA.scope.key));
  const b = briefSession(roomB, draftStore(ben.kv, roomB.scope.key));
  const id = (room: BriefRoom, heading: string) => orderedSections(room).find((s) => s.heading === heading)!.id;
  return { portal, ada, ben, roomA, roomB, a, b, goal: id(roomA, "Goal"), risks: id(roomA, "Risks") };
}

describe("sections", () => {
  it("splits a note into sections at its headings and joins them back", () => {
    const text = "Intro line\n\n# Goal\nShip it.\n\n## Risks\nNone.";
    const parts = splitSections(text);
    expect(parts).toEqual([{ heading: "", body: "Intro line" }, { heading: "Goal", body: "Ship it." }, { heading: "Risks", body: "None." }]);
    expect(splitSections(joinSections(parts))).toEqual(parts);
  });

  it("keeps heading-shaped lines inside fenced examples in their original brief section", () => {
    const bashExample = ["````bash", "# Keep the local cache", "```", "## Still inside the longer fence", "````"].join("\n");
    const markdownExample = ["~~~markdown", "## Example heading", "~~~"].join("\n");
    const body = [bashExample, markdownExample].join("\n\n");
    const parts = splitSections(["# Goal", body, "# Risks", "None."].join("\n").replace(/\n/g, "\r\n"));
    expect(parts).toEqual([{ heading: "Goal", body }, { heading: "Risks", body: "None." }]);
    expect(splitSections(joinSections(parts))).toEqual(parts);
  });

  it("rejects entries that are not sections", () => {
    expect(validSection("s1", { id: "s1", heading: "H", body: "b" })).toBeNull();
    expect(validSection("s1", { id: "s2", heading: "H", body: "b" })).not.toBeNull();
    expect(validSection("s1", { id: "s1", heading: 3, body: "b" })).not.toBeNull();
    expect(validSection("s1", null)).not.toBeNull();
  });

  it("compares a draft with the shared text line by line", () => {
    expect(diffLines("a\nmine\nc", "a\ntheirs\nc")).toEqual([
      { kind: "same", text: "a" }, { kind: "mine", text: "mine" }, { kind: "theirs", text: "theirs" }, { kind: "same", text: "c" },
    ]);
  });
});

describe("making a note shared", () => {
  it("turns a note into one section per heading, in order, and refuses a second brief", async () => {
    const { roomA, roomB } = await twoWriters();
    expect(orderedSections(roomB).map((s) => s.heading)).toEqual(["Goal", "Risks"]);
    await expect(shareAsBrief(roomA, "# Other")).rejects.toThrow(/already has a brief/);
  });

  it("refuses a personal note with too many sections without publishing a prefix", async () => {
    const portal = briefPortal();
    const room = await portal.user("usr_ada", "Ada", "member").open();
    const long = Array.from({ length: MAX_SECTIONS + 1 }, (_, i) => `# Section ${i}\nText.`).join("\n");
    try {
      await expect(shareAsBrief(room, long)).rejects.toThrow(/too many sections/);
      expect(portal.log).toEqual([]);
      expect(orderedSections(room)).toEqual([]);
    } finally { room.close(); }
  });

  it("does not silently shorten a heading in a shared Notes brief", async () => {
    const portal = briefPortal();
    const room = await portal.user("usr_ada", "Ada", "member").open();
    const heading = "z".repeat(MAX_HEADING);
    try {
      await expect(shareAsBrief(room, `# ${heading}x\nExact draft`)).rejects.toThrow(/heading is too long/);
      expect(portal.log).toEqual([]);
      expect(await shareAsBrief(room, `# ${heading}\nExact draft`)).toMatchObject({ count: 1, confirmed: true });
      expect(orderedSections(room)[0]).toMatchObject({ heading, body: "Exact draft" });
    } finally { room.close(); }
  });

  it("is refused for someone who can only read", async () => {
    const portal = briefPortal();
    const viewer = portal.user("usr_vic", "Vic", "viewer");
    const room = await viewer.open();
    await expect(shareAsBrief(room, "# Goal\nx")).rejects.toThrow();
    expect(portal.log).toEqual([]);
  });
});

describe("two writers", () => {
  it("each sees who is editing which section", async () => {
    const { a, b, goal } = await twoWriters();
    a.focus(goal);
    await heartbeat();
    expect(b.editors(goal).map((p) => p.name)).toEqual(["Ada"]);
    a.focus(null);
    await heartbeat();
    expect(b.editors(goal)).toEqual([]);
  });

  it("merges edits to different sections without losing either", async () => {
    const { a, b, roomA, roomB, goal, risks } = await twoWriters();
    const baseGoal = roomA.get(goal)!.value, baseRisks = roomB.get(risks)!.value;
    const [ra, rb] = await Promise.all([
      a.save(goal, { heading: "Goal", body: "Ship the beta in May." }, baseGoal),
      b.save(risks, { heading: "Risks", body: "Hiring.\nMore later.\nEnd." }, baseRisks),
    ]);
    await settle();
    expect(ra.ok && rb.ok).toBe(true);
    for (const room of [roomA, roomB]) {
      expect(room.get(goal)!.value.body).toBe("Ship the beta in May.");
      expect(room.get(risks)!.value.body).toBe("Hiring.\nMore later.\nEnd.");
    }
  });

  it("merges different lines of one section, even when the second writer has not seen the first edit", async () => {
    const { a, b, roomA, roomB, ben, risks } = await twoWriters();
    const base = roomB.get(risks)!.value;
    ben.offline();
    await a.save(risks, { heading: "Risks", body: "Budget.\nMore later.\nEnd." }, roomA.get(risks)!.value);
    const r = await b.save(risks, { heading: "Risks", body: "None yet.\nMore later.\nThe end." }, base);
    expect(r.ok).toBe(true);
    await ben.online();
    await settle();
    for (const room of [roomA, roomB]) expect(room.get(risks)!.value.body).toBe("Budget.\nMore later.\nThe end.");
    expect(await b.drafts()).toEqual([]);
  });

  it("never overwrites an edit to the same lines: the later one is kept as a draft and the shared text is untouched", async () => {
    const { a, b, roomA, roomB, ben, goal } = await twoWriters();
    const base = roomB.get(goal)!.value;
    ben.offline();
    await a.save(goal, { heading: "Goal", body: "Ship the beta to ten teams." }, roomA.get(goal)!.value);
    await b.save(goal, { heading: "Goal", body: "Ship the beta by Friday." }, base);
    await ben.online();
    await settle();
    for (const room of [roomA, roomB]) expect(room.get(goal)!.value.body).toBe("Ship the beta to ten teams.");
    const [draft] = await b.drafts();
    expect(draft).toMatchObject({ sectionId: goal, body: "Ship the beta by Friday.", reason: "conflict", theirs: { body: "Ship the beta to ten teams.", by: "usr_ada" } });
  });

  it("lets the author recover a draft by keeping both versions, and then forgets it", async () => {
    const { a, b, roomA, roomB, ben, goal } = await twoWriters();
    const base = roomB.get(goal)!.value;
    ben.offline();
    await a.save(goal, { heading: "Goal", body: "Ada's goal." }, roomA.get(goal)!.value);
    await b.save(goal, { heading: "Goal", body: "Ben's goal." }, base);
    await ben.online();
    await settle();
    const r = await b.recover(goal, "both");
    await settle();
    expect(r.ok).toBe(true);
    const body = roomA.get(goal)!.value.body;
    expect(body).toContain("Ada's goal.");
    expect(body).toContain("Ben's goal.");
    expect(await b.drafts()).toEqual([]);
  });

  it("discarding a draft (\"theirs\") leaves the shared text as it is", async () => {
    const { a, b, roomA, roomB, ben, goal } = await twoWriters();
    const base = roomB.get(goal)!.value;
    ben.offline();
    await a.save(goal, { heading: "Goal", body: "Kept." }, roomA.get(goal)!.value);
    await b.save(goal, { heading: "Goal", body: "Dropped." }, base);
    await ben.online();
    await settle();
    await b.recover(goal, "theirs");
    expect(await b.drafts()).toEqual([]);
    expect(roomA.get(goal)!.value.body).toBe("Kept.");
  });

  it("keeps an edit to a section someone deleted meanwhile as a draft", async () => {
    const { a, b, roomA, roomB, goal } = await twoWriters();
    const base = roomB.get(goal)!.value;
    await a.remove(goal, roomA.get(goal)!.seq);
    await settle();
    const r = await b.save(goal, { heading: "Goal", body: "Still needed." }, base);
    expect(r.ok).toBe(false);
    expect((await b.drafts())[0]).toMatchObject({ sectionId: goal, body: "Still needed.", theirs: null });
  });

  it("adds and reorders sections for everyone", async () => {
    const { a, roomB, goal, risks } = await twoWriters();
    const id = await a.add("Timeline", goal);
    await settle();
    expect(orderedSections(roomB).map((s) => s.id)).toEqual([goal, id, risks]);
    await a.move(risks, -1);
    await settle();
    expect(orderedSections(roomB).map((s) => s.id)).toEqual([goal, risks, id]);
  });
});

describe("read-only and revoked access", () => {
  it("a read-only member sees the brief and who is editing, but cannot write", async () => {
    const { portal, a, goal } = await twoWriters();
    const vic = portal.user("usr_vic", "Vic", "viewer");
    const roomV = await vic.open();
    await settle();
    expect(roomV.capabilities.canWrite).toBe(false);
    expect(orderedSections(roomV).map((s) => s.heading)).toEqual(["Goal", "Risks"]);
    a.focus(goal);
    await heartbeat();
    const v = briefSession(roomV, draftStore(vic.kv, roomV.scope.key));
    expect(v.editors(goal).map((p) => p.name)).toEqual(["Ada"]);
    const before = portal.log.length;
    await expect(roomV.update(goal, { id: goal, heading: "Goal", body: "x" })).rejects.toThrow();
    expect(portal.log.length).toBe(before);
  });

  it("a writer whose access is revoked while changes wait offline keeps them as drafts; nothing reaches the brief", async () => {
    const { portal, b, roomA, roomB, ben, goal } = await twoWriters();
    ben.offline();
    const r = await b.save(goal, { heading: "Goal", body: "Written on the train." }, roomB.get(goal)!.value);
    expect(r.ok).toBe(true); // queued, shown as pending
    ben.setRole("viewer");
    await ben.online();
    await settle();
    expect(roomA.get(goal)!.value.body).toBe("Ship the beta.");
    expect(portal.entry(goal)!.value).toMatchObject({ body: "Ship the beta." });
    const [draft] = await b.drafts();
    expect(draft).toMatchObject({ sectionId: goal, body: "Written on the train.", reason: "denied" });
    expect(roomB.get(goal)!.value.body).toBe("Ship the beta.");
  });
});

describe("drafts on this device", () => {
  it("survive a restart and ignore damaged records", async () => {
    const kv = new Map<string, unknown>();
    const store = { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => { kv.set(k, v); }, delete: async (k: string) => { kv.delete(k); }, list: async (p = "") => [...kv.keys()].filter((k) => k.startsWith(p)) };
    const one = draftStore(store, "scope/1");
    await one.put({ sectionId: "s1", heading: "H", body: "b", theirs: null, reason: "conflict", savedAt: 1 });
    kv.set("notes.brief.drafts/scope%2F1/broken", { nope: true });
    const again = draftStore(store, "scope/1");
    expect((await again.list()).map((d) => d.sectionId)).toEqual(["s1"]);
    expect(await draftStore(store, "scope/2").list()).toEqual([]);
  });
});

describe("online first brief initialization", () => {
  it("trusts the complete first-brief receipt even if a follow-up room read would fail", async () => {
    const room = await briefPortal().user("usr_ada", "Ada", "member").open();
    const request = vi.fn(async (method: string) => {
      if (method === "GET") throw new MiniApiError("network_error", "Connection dropped after the share.");
      return { head: 3, applied: [{ i: 0, seq: 1 }, { i: 1, seq: 2 }, { i: 2, seq: 3 }], rejected: [] };
    });
    try {
      expect(await initializeSharedBrief(room, "# Goal\nShip.\n# Next\nReview.", () => room.scope, request))
        .toEqual({ count: 2, confirmed: true });
      expect(request).toHaveBeenCalledTimes(1);
    } finally { room.close(); }
  });

  it("does not accept an incomplete or duplicate acknowledgement as proof of sharing", async () => {
    const room = await briefPortal().user("usr_ada", "Ada", "member").open();
    const request = vi.fn(async (method: string) => method === "POST"
      ? { head: 2, applied: [{ i: 0, seq: 1 }, { i: 0, seq: 2 }], rejected: [] }
      : { v: 1, room: "notes.brief", entries: {} });
    try {
      expect(await initializeSharedBrief(room, "# Goal\nShip.\n# Next\nReview.", () => room.scope, request))
        .toEqual({ count: 2, confirmed: false });
      expect(request.mock.calls.map(call => call[0])).toEqual(["POST", "GET"]);
    } finally { room.close(); }
  });

  it("submits reviewed sections once and confirms a lost response by reading the exact entries", async () => {
    const room = await briefPortal().user("usr_ada", "Ada", "member").open();
    const calls: string[] = [];
    const batch = vi.spyOn(room, "batch");
    let submitted: Section[] = [];
    try {
      const result = await initializeSharedBrief(room, "# Goal\nShip it.\n# Risks\nNone.", () => room.scope, async (method, path, body) => {
        calls.push(method);
        expect(path).toContain("/notes.brief");
        expect(new URL(path, "http://localhost").searchParams.get("account")).toBe(room.scope.account);
        expect(new URL(path, "http://localhost").searchParams.get("org")).toBe(room.scope.orgId);
        if (method === "POST") {
          expect(path).toContain("/notes-brief-initialize-v1?");
          submitted = (body as { sections: Section[] }).sections;
          throw new MiniApiError("network_error", "Lost response.");
        }
        expect(path).not.toContain("notes-brief-initialize-v1");
        return { v: 1, room: "notes.brief", entries: Object.fromEntries(submitted.map((value, i) => [value.id, { value, seq: i + 1, by: room.scope.self?.id }])) };
      });
      expect(result).toEqual({ count: 2, confirmed: true });
      expect(calls).toEqual(["POST", "GET"]);
      expect(submitted.map(({ heading, body }) => [heading, body])).toEqual([["Goal", "Ship it."], ["Risks", "None."]]);
      expect(batch).not.toHaveBeenCalled();
    } finally { room.close(); }
  });

  it.each([404, 409])("does not fall back, re-send or read after a definite server refusal (%i)", async status => {
    const room = await briefPortal().user("usr_ada", "Ada", "member").open();
    const request = vi.fn(async () => { throw new MiniApiError("not_found", "Refused.", status); });
    const batch = vi.spyOn(room, "batch");
    try {
      await expect(initializeSharedBrief(room, "Private draft.", () => room.scope, request)).rejects.toThrow(/nothing was shared/i);
      expect(request).toHaveBeenCalledTimes(1);
      expect(batch).not.toHaveBeenCalled();
    } finally { room.close(); }
  });

  it("does not send when the reviewed writer has changed", async () => {
    const room = await briefPortal().user("usr_ada", "Ada", "member").open();
    const request = vi.fn();
    try {
      await expect(initializeSharedBrief(room, "Private draft.", () => ({ ...room.scope, self: { id: "usr_ben", name: "Ben" } }), request)).rejects.toThrow(/nothing was shared/i);
      expect(request).not.toHaveBeenCalled();
    } finally { room.close(); }
  });
});
