// Labs, Ask from where it asked, round forty-one: the agent's no on its own tab, kept until its page changes (core/agentNo.ts).
import { describe, expect, it } from "vitest";
import { AGENT_NO_BY_MAX, MAX_AGENT_NOES, agentNoBy, agentNoLabel, agentNoNote, dropAgentNoesFor, endAgentNoes, noteAgentNoIn } from "./agentNo";

const tab = { id: "t1", url: "https://meet.example.com/room" };

describe("the agent's no", () => {
  it("is noted with who said it and where it asked from, replacing an earlier one for the same permission", () => {
    let a = noteAgentNoIn([], tab, "https://meet.example.com", "camera", "Sam's task", 10, { kind: "control", name: "Join with camera", agent: true });
    expect(a).toEqual([{ tabId: "t1", url: tab.url, origin: "https://meet.example.com", permission: "camera", at: 10, by: "Sam's task", from: { kind: "control", name: "Join with camera", agent: true } }]);
    a = noteAgentNoIn(a, tab, "https://meet.example.com", "camera", "", 20);
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ at: 20, by: "The agent" });
    expect(a[0]?.from).toBeUndefined();
  });

  it("is not noted for a tab on no web site, or without an origin or permission", () => {
    expect(noteAgentNoIn([], { id: "t1", url: "about:blank" }, "https://x.example", "camera", "", 1)).toEqual([]);
    expect(noteAgentNoIn([], tab, "", "camera", "", 1)).toEqual([]);
    expect(noteAgentNoIn([], tab, "https://x.example", "", "", 1)).toEqual([]);
  });

  it("keeps at most the newest MAX_AGENT_NOES", () => {
    let a = noteAgentNoIn([], tab, "https://a.example", "p0", "", 0);
    for (let i = 1; i < MAX_AGENT_NOES + 5; i++) a = noteAgentNoIn(a, tab, "https://a.example", `p${i}`, "", i);
    expect(a).toHaveLength(MAX_AGENT_NOES);
    expect(a[0]?.permission).toBe("p5");
  });

  it("ends when the tab closes or its address changes, and keeps the same array otherwise", () => {
    const a = noteAgentNoIn(noteAgentNoIn([], tab, "https://meet.example.com", "camera", "", 1), { id: "t2", url: "https://b.example/" }, "https://b.example", "geolocation", "", 2);
    expect(endAgentNoes(a, [tab, { id: "t2", url: "https://b.example/" }])).toBe(a);
    expect(endAgentNoes(a, [tab]).map((x) => x.tabId)).toEqual(["t1"]);
    expect(endAgentNoes(a, [{ ...tab, url: "https://meet.example.com/room#later" }, { id: "t2", url: "https://b.example/" }]).map((x) => x.tabId)).toEqual(["t2"]);
  });

  it("goes when the person answered a request covering any of its permissions on that tab", () => {
    const a = noteAgentNoIn(noteAgentNoIn([], tab, "https://meet.example.com", "camera+microphone", "", 1), tab, "https://meet.example.com", "geolocation", "", 2);
    expect(dropAgentNoesFor(a, "t1", "https://meet.example.com", ["microphone"]).map((x) => x.permission)).toEqual(["geolocation"]);
    expect(dropAgentNoesFor(a, "t2", "https://meet.example.com", ["camera"])).toBe(a);
    expect(dropAgentNoesFor(a, "t1", "https://other.example", ["camera"])).toBe(a);
  });

  it("keeps the run's name to one short plain line", () => {
    expect(agentNoBy("  Sam's\n task‮  ")).toBe("Sam's task");
    expect(agentNoBy(undefined)).toBe("The agent");
    expect(agentNoBy(42)).toBe("The agent");
    expect(agentNoBy("x".repeat(200))).toHaveLength(AGENT_NO_BY_MAX);
  });

  it("says who said no and that nothing was kept, in plain words", () => {
    expect(agentNoNote(["Sam's task", "Sam's task"])).toBe("Sam's task said no while the agent drove this tab. Nothing was allowed or kept. The page asks again the next time it wants it.");
    expect(agentNoNote(["The agent"])).toMatch(/^The agent said no while it drove this tab\./);
    expect(agentNoNote(["A", "B"])).toMatch(/^The agent said no/);
    expect(agentNoLabel(["camera", "microphone", "location"])).toBe("The agent didn't allow camera, microphone and location here. Site information");
    expect(agentNoLabel([])).toBe("The agent didn't allow a permission here. Site information");
    for (const s of [agentNoNote(["x"]), agentNoLabel(["camera"])]) expect(s).not.toMatch(/—/);
  });
});
