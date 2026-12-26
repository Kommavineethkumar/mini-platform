// The sites an organisation lets an agent act on: the same cases as crates/mini-host/src/policy/agent_sites.rs.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { agentMayUse, agentSite, limitsAgent, readAgentSites } from "@mini/types/agentSites";

type Entry = { entry: string; site: string | null; yes?: string[]; no?: string[] };
type List = { published: unknown; sites: string[]; unread: string[] };
const doc = JSON.parse(readFileSync(new URL("../contract/agentSites.cases.json", import.meta.url), "utf8")) as { entries: Entry[]; lists: List[] };

describe("agent site cases shared with the host", () => {
  it.each(doc.entries.map((c) => [JSON.stringify(c.entry), c] as const))("%s", (_, c) => {
    expect(agentSite(c.entry) ?? null).toBe(c.site);
    const { sites } = readAgentSites([c.entry]);
    for (const url of c.yes ?? []) expect(agentMayUse(sites, url).yes, url).toBe(true);
    for (const url of c.no ?? []) expect(agentMayUse(sites, url).yes, url).toBe(false);
  });
  it.each(doc.lists.map((c) => [JSON.stringify(c.published), c] as const))("the list %s", (_, c) => {
    const list = readAgentSites(c.published);
    expect(list).toEqual({ sites: c.sites, unread: c.unread });
    expect(limitsAgent(list)).toBe(c.sites.length + c.unread.length > 0);
  });
  it("its one spelling reads as itself", () => {
    for (const { site } of doc.entries) if (site) expect(agentSite(site)).toBe(site);
  });
  it("names the entry that has the site over another scheme or port", () => {
    expect(agentMayUse(["https://shop.example"], "http://shop.example/")).toEqual({ yes: false, only: "https://shop.example" });
    expect(agentMayUse(["https://shop.example", "shop.example"], "http://shop.example/")).toEqual({ yes: true });
    expect(agentMayUse(["https://shop.example"], "https://other.example/")).toEqual({ yes: false });
  });
});
