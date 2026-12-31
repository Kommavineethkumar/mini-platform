import { describe, expect, it } from "vitest";
import { chainOf, filterCounts, firstName, hashId, hubCount, layoutNetwork, liveBots, matchingIds, normNetwork, orbGradient, ORB_PALETTE, relTime, tierColorVar, type NetworkData } from "./network";

const T = 1_795_071_603_195;

function sample(): NetworkData {
  return normNetwork({
    generatedAt: T,
    canManage: true,
    viewerUserId: "usr_priya",
    people: [
      { userId: "usr_lena", name: "Lena Fischer", email: "lena@acme.test", title: "Head of Engineering", role: "owner", managerUserId: null, teams: [{ id: "ws_eng", name: "Engineering" }], joinedAt: T },
      { userId: "usr_priya", name: "Priya Raman", email: "priya@acme.test", title: "Engineering Manager", role: "admin", managerUserId: "usr_lena", teams: [{ id: "ws_eng", name: "Engineering" }], joinedAt: T },
      { userId: "usr_omar", name: "Omar Haddad", email: "omar@acme.test", title: null, role: "member", managerUserId: "usr_priya", teams: [], joinedAt: T },
      { userId: "usr_sam", name: "Sam Lee", email: "sam@acme.test", title: "Designer", role: "member", managerUserId: "usr_lena", teams: [{ id: "ws_des", name: "Design" }], joinedAt: T },
    ],
    bots: [
      bot("bot:usr_priya/bot_triage", "Triage", "usr_priya", 1),
      bot("bot:usr_omar/bot_notes", "Release notes", "usr_omar", 0),
    ],
    links: [
      { id: "l1", from: "bot:usr_priya/bot_triage", to: "bot:usr_omar/bot_notes", kind: "delegates", count90: 14, lastAt: T, live: true, state: "running", latest: { taskId: "tsk_1", title: "Which fixes shipped?", state: "running", at: T } },
    ],
  });
}

function bot(address: string, name: string, ownerUserId: string, running: number) {
  return {
    address, name, role: "Sorts support", ownerUserId, workspaceId: null, workspaceName: "Support", acceptsFrom: "team", createdAt: T,
    work: { running, queued: 0, waiting: 0, done7: 4, done30: 12, done90: 31, failed90: 1, lastActiveAt: T },
    score: { value: 14.8, trust: 94, tier: "strong", level: 5, rank: "Lead", nextLevelAt: 30, parts: [{ label: "12 tasks done in 30 days", points: 12 }], explain: "Each finished task counts 1" },
    worksOn: [], badges: [{ id: "first_task", label: "First task", earned: true }], recent: [],
  };
}

describe("normNetwork", () => {
  it("keeps a well-formed response", () => {
    const d = sample();
    expect(d.people).toHaveLength(4);
    expect(d.bots[0].score.tier).toBe("strong");
    expect(d.links[0].latest?.title).toBe("Which fixes shipped?");
    expect(d.canManage).toBe(true);
    expect(d.viewerUserId).toBe("usr_priya");
  });

  it("survives garbage and fills defaults", () => {
    const d = normNetwork({ people: [null, { name: "No id" }, { userId: "u1" }, { userId: "u1", name: "dupe" }], bots: [{ address: "bot:x", score: { tier: "legendary", trust: 400, value: -3 } }], links: [{ from: "bot:x", to: "bot:missing" }, { from: "bot:x", to: "bot:x" }] });
    expect(d.people).toEqual([{ userId: "u1", name: "Someone", email: "", title: null, role: "member", managerUserId: null, teams: [], joinedAt: null }]);
    expect(d.bots[0].score).toMatchObject({ tier: "cold", trust: 100, value: 0, level: 1, rank: "Intern", nextLevelAt: null });
    expect(d.bots[0].work.lastActiveAt).toBeNull();
    expect(d.links).toEqual([]);
    expect(normNetwork(undefined)).toEqual({ generatedAt: 0, canManage: false, viewerUserId: null, people: [], bots: [], links: [] });
  });

  it("unwraps { network }", () => {
    expect(normNetwork({ network: { people: [{ userId: "u" }] } }).people).toHaveLength(1);
  });
});

describe("helpers", () => {
  it("orbGradient is stable and uses the palette", () => {
    expect(orbGradient("usr_lena")).toBe(orbGradient("usr_lena"));
    const [a, b] = ORB_PALETTE[hashId("usr_lena") % ORB_PALETTE.length];
    expect(orbGradient("usr_lena")).toContain(a);
    expect(orbGradient("usr_lena")).toContain(b);
    expect(orbGradient("usr_lena").startsWith("radial-gradient(")).toBe(true);
  });

  it("tierColorVar maps each tier to a token", () => {
    expect(tierColorVar("strong")).toBe("var(--ok)");
    expect(tierColorVar("good")).toBe("var(--link)");
    expect(tierColorVar("weak")).toBe("var(--warn-ink)");
    expect(tierColorVar("cold")).toBe("var(--muted)");
  });

  it("relTime reads in plain words", () => {
    const now = new Date(2026, 10, 19, 15, 0, 0).getTime();
    expect(relTime(now - 12_000, now)).toBe("12s ago");
    expect(relTime(now - 5 * 60_000, now)).toBe("5 min ago");
    expect(relTime(now - 3 * 3_600_000, now)).toBe("today");
    expect(relTime(new Date(2026, 10, 18, 23, 0).getTime(), now)).toBe("yesterday");
    expect(relTime(new Date(2026, 10, 15, 9, 0).getTime(), now)).toBe("4 days ago");
    expect(relTime(null, now)).toBe("never");
    expect(relTime(now + 5000, now)).toBe("just now");
  });

  it("hubCount counts direct reports and owned bots", () => {
    const d = sample();
    expect(hubCount(d, "usr_lena")).toBe(2);
    expect(hubCount(d, "usr_priya")).toBe(2);
    expect(hubCount(d, "usr_omar")).toBe(1);
    expect(hubCount(d, "usr_sam")).toBe(0);
  });

  it("chainOf walks up and down from the viewer, and survives loops", () => {
    const d = sample();
    expect([...chainOf(d, "usr_priya")].sort()).toEqual(["usr_lena", "usr_omar", "usr_priya"]);
    expect(chainOf(d, null).size).toBe(0);
    expect(chainOf(d, "usr_nobody").size).toBe(0);
    const loop = normNetwork({ people: [{ userId: "a", managerUserId: "b" }, { userId: "b", managerUserId: "a" }] });
    expect([...chainOf(loop, "a")].sort()).toEqual(["a", "b"]);
  });

  it("firstName", () => {
    expect(firstName("Lena Fischer")).toBe("Lena");
    expect(firstName("lena@acme.test")).toBe("lena");
  });

  it("filters and counts", () => {
    const d = sample();
    expect(filterCounts(d)).toEqual({ all: 6, people: 4, bots: 2, leads: 2, live: 2 });
    expect([...liveBots(d)].sort()).toEqual(["bot:usr_omar/bot_notes", "bot:usr_priya/bot_triage"]);
    expect(matchingIds(d, "all", "")).toBeNull();
    expect([...matchingIds(d, "people", "design")!]).toEqual(["usr_sam"]);
    expect([...matchingIds(d, "all", "triage")!]).toEqual(["bot:usr_priya/bot_triage"]);
    expect(matchingIds(d, "leads", "")!.has("usr_sam")).toBe(false);
  });
});

describe("layoutNetwork", () => {
  it("places every node, deterministically and regardless of order", () => {
    const d = sample();
    const a = layoutNetwork(d);
    expect(a.size).toBe(6);
    for (const p of a.values()) { expect(Number.isFinite(p.x)).toBe(true); expect(Number.isFinite(p.y)).toBe(true); }
    const shuffled: NetworkData = { ...d, people: [...d.people].reverse(), bots: [...d.bots].reverse() };
    expect(layoutNetwork(shuffled)).toEqual(a);
  });

  it("keeps nodes apart", () => {
    const pos = [...layoutNetwork(sample()).values()];
    for (let i = 0; i < pos.length; i++) for (let j = i + 1; j < pos.length; j++) expect(Math.hypot(pos[i].x - pos[j].x, pos[i].y - pos[j].y)).toBeGreaterThan(15);
  });

  it("puts each level one row below its manager, with reports centred under them", () => {
    const pos = layoutNetwork(sample());
    const lena = pos.get("usr_lena")!, priya = pos.get("usr_priya")!, sam = pos.get("usr_sam")!, omar = pos.get("usr_omar")!;
    expect(lena.y).toBeLessThan(priya.y);
    expect(priya.y).toBe(sam.y);
    expect(omar.y).toBeGreaterThan(priya.y);
    expect(lena.x).toBeCloseTo((priya.x + sam.x) / 2, 0);
  });

  it("puts a large organisation where nobody has said who they report to in rows, and not on one line", () => {
    const d = sample();
    const many = Array.from({ length: 1000 }, (_, i) => ({ ...d.people[0]!, userId: `usr_new${String(i).padStart(4, "0")}`, name: `New ${i}`, managerUserId: undefined }));
    const pos = layoutNetwork({ ...d, people: [...d.people, ...many] }), at = [...pos.values()];
    const wide = Math.max(...at.map((p) => p.x)) - Math.min(...at.map((p) => p.x)), tall = Math.max(...at.map((p) => p.y)) - Math.min(...at.map((p) => p.y));
    expect([wide < 8000, tall < 8000]).toEqual([true, true]);
    expect(new Set(at.map((p) => `${p.x},${p.y}`)).size).toBe(pos.size);
    // Who does report to somebody stays above them, as before.
    expect(Math.min(...many.map((p) => pos.get(p.userId)!.y))).toBeGreaterThan(pos.get("usr_omar")!.y);
    expect(pos.get("bot:usr_priya/bot_triage")!.y).toBeGreaterThan(Math.max(...many.map((p) => pos.get(p.userId)!.y)));
  });

  it("draws each bot in a band under the people, beside its owner", () => {
    const pos = layoutNetwork(sample());
    const people = [...pos.entries()].filter(([id]) => !id.startsWith("bot:"));
    const bottom = Math.max(...people.map(([, p]) => p.y));
    const triage = pos.get("bot:usr_priya/bot_triage")!;
    expect(triage.y).toBeGreaterThan(bottom);
    expect(Math.abs(triage.x - pos.get("usr_priya")!.x)).toBeLessThan(120);
  });

  it("moves a person to their new row when their manager changes", () => {
    const d = sample();
    const moved: NetworkData = { ...d, people: d.people.map((p) => (p.userId === "usr_sam" ? { ...p, managerUserId: "usr_priya" } : p)) };
    const before = layoutNetwork(d).get("usr_sam")!, after = layoutNetwork(moved).get("usr_sam")!;
    expect(after.y).toBeGreaterThan(before.y);
  });

  it("breaks a reporting loop instead of looping", () => {
    const d = sample();
    const loop: NetworkData = { ...d, people: d.people.map((p) => (p.userId === "usr_lena" ? { ...p, managerUserId: "usr_omar" } : p)) };
    const pos = layoutNetwork(loop);
    expect(pos.size).toBe(6);
    for (const p of pos.values()) expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
  });

  it("handles empty data", () => {
    expect(layoutNetwork(normNetwork({})).size).toBe(0);
  });
});
