// Policy you can read: the sentence table, the person's reading of the published policy, and the admin's draft diff.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AREAS, FIELDS, defaultValues, jsonToForm } from "./policy";
import { direction, policyReadOn, readDraft, readPublished, sentencesFor, sentencesFromValues, sourceLine, tally, unreadSites } from "./policyRead";

describe("sentences", () => {
  it("writes every key of every area as a sentence, with no field title or raw value leaking through", () => {
    for (const a of AREAS) {
      const out = sentencesFromValues(a.id, defaultValues(a.id));
      expect(out.length).toBeGreaterThanOrEqual(FIELDS[a.id].length);
      for (const s of out) {
        expect(s.text).toMatch(/[.]$/);
        // A key without a writer falls back to "Title: value."; every shipped key has its own words.
        expect(s.text).not.toMatch(/^[^:]+: /);
        expect(s.enforcement).toMatch(/\.$/);
      }
    }
  });

  it("says Mini's defaults as defaults, and nothing is locked by them", () => {
    const all = AREAS.flatMap((a) => sentencesFromValues(a.id, defaultValues(a.id)));
    expect(all.every((s) => s.isDefault)).toBe(true);
    expect(all.filter((s) => s.locks).map((s) => s.id)).toEqual([]);
  });

  it("a fixed start page reads as fixed by the organisation, with where the person sees it", () => {
    const [start] = sentencesFor("dashboard", { startPage: "dashboard" });
    expect(start).toMatchObject({ id: "dashboard.startPage", text: "Mini opens on the Dashboard for everyone.", locks: true, isDefault: false, enforcer: "app" });
    expect(start.forYou).toContain("Settings › General");
    expect(start.enforcement).toBe("Enforced by the app on members' devices.");
  });

  it("agent modes, domains and high-risk rules read as what the agent may and may not do", () => {
    const s = sentencesFor("agent", {
      allowFull: false, domains: ["*.acme.com", "github.com"],
      highRisk: [{ action: "terminal.run git push", appliesTo: "Everyone", decision: "admin", routeTo: "admins", slaMinutes: 60 }, { action: "files.delete", appliesTo: "Guests", decision: "blocked" }],
    });
    const text = (id: string) => s.find((x) => x.id === id)?.text;
    expect(text("agent.allowFull")).toBe("You can't let the agent make changes without asking.");
    expect(text("agent.domains")).toBe("The agent may act only on *.acme.com and github.com.");
    expect(text("agent.highRisk:terminal.run git push")).toBe("When an agent wants to “terminal.run git push”, an admin must approve it first.");
    expect(s.find((x) => x.id === "agent.highRisk:terminal.run git push")?.forYou).toContain("within 1 hour");
    expect(text("agent.highRisk:files.delete")).toBe("Agents may never “files.delete” (for Guests).");
    expect(s.some((x) => x.id === "agent.highRisk")).toBe(false);
  });

  it("names the sites Mini can't read, which allow nothing", () => {
    const said = (domains: unknown[]) => sentencesFor("agent", { domains }).find((x) => x.id === "agent.domains");
    expect(said(["https://shop.example/", "docs.example:8443"])?.text).toBe("The agent may act only on https://shop.example/. Mini can't read “docs.example:8443”, so it allows nothing.");
    expect(said(["not a site", 3])).toMatchObject({ text: "The agent may act on no site. Mini can't read “not a site” and “3”, so they allow nothing.", forYou: "You can still open any site yourself.", locks: true });
    expect(said(["", " "])).toMatchObject({ text: "The agent may act on any site you let it.", isDefault: true });
    expect(unreadSites(Array.from({ length: 7 }, (_, i) => `a ${i}`))).toBe("Mini can't read “a 0”, “a 1”, “a 2”, “a 3”, “a 4” and 2 more, so they allow nothing.");
  });

  it("text from web pages reads as who decides, and member is Mini's default", () => {
    const stain = (v: unknown) => sentencesFor("agent", { stain: v }).find((x) => x.id === "agent.stain");
    expect(stain(undefined)).toMatchObject({ text: "When the agent wants to send text it took from a web page, you decide each time.", isDefault: true, locks: false, enforcer: "host" });
    expect(stain("admin")).toMatchObject({ text: "When the agent wants to send text it took from a web page, an approver must approve it first.", locks: true });
    expect(stain("blocked")).toMatchObject({ text: "The agent can't send text it took from a web page.", locks: true });
    expect(stain("sometimes")?.isDefault).toBe(true);
  });

  it("text from web pages names who approves and how fast", () => {
    const stain = (v: unknown) => sentencesFor("agent", { stain: v }).find((x) => x.id === "agent.stain");
    expect(stain("admin")?.forYou).toBe("The agent waits; the request goes to approvers, who may allow it once and aim to answer within 30 minutes.");
    expect(stain({ decision: "admin" })).toMatchObject({ text: "When the agent wants to send text it took from a web page, an approver must approve it first.", isDefault: false });
    const admins = stain({ decision: "admin", routeTo: "admins", slaMinutes: 120 });
    expect(admins).toMatchObject({ text: "When the agent wants to send text it took from a web page, an admin must approve it first.", forYou: "The agent waits; the request goes to admins, who may allow it once and aim to answer within 2 hours.", locks: true });
    expect(stain({ decision: "member", routeTo: "admins" })?.isDefault).toBe(true);
    expect(stain({ routeTo: "admins" })?.isDefault).toBe(true);
    // A stored SLA this Mac does not keep reads as the wait it really gives (10 minutes to 24 hours).
    expect(stain({ decision: "admin", slaMinutes: 5 })?.forYou).toContain("aim to answer within 10 minutes.");
    expect(stain({ decision: "admin", slaMinutes: 10_080 })?.forYou).toContain("aim to answer within 1 day.");
    expect(stain({ decision: " Admin ", routeTo: "elsewhere", slaMinutes: -4 })?.forYou).toContain("goes to approvers, who may allow it once and aim to answer within 30 minutes.");
    expect(stain({ decision: "blocked", routeTo: "admins", slaMinutes: 15 })?.text).toBe("The agent can't send text it took from a web page.");
    // A draft whose SLA field is emptied or half typed holds no number: the sentence says the host's fallback, never "NaN minutes".
    const typed = (slaMinutes: unknown) => sentencesFromValues("agent", { ...defaultValues("agent"), stain: { decision: "admin", routeTo: "approvers", slaMinutes }, highRisk: [{ action: "files.delete", appliesTo: "Everyone", decision: "admin", routeTo: "approvers", slaMinutes }] } as never);
    for (const bad of [Number.NaN, 10.5, null, undefined]) {
      const lines = typed(bad).filter((x) => x.id.startsWith("agent.stain") || x.id.startsWith("agent.highRisk"));
      expect(lines).toHaveLength(2);
      for (const l of lines) { expect(l.forYou).not.toContain("NaN"); expect(l.forYou).toContain("aim to answer within 30 minutes."); }
    }
  });

  it("an empty rule list says your own settings decide", () => {
    expect(sentencesFor("agent", {}).find((x) => x.id === "agent.highRisk")?.text).toContain("your own settings decide");
  });

  it("caps and holds read in days, sizes in units, providers by name", () => {
    expect(sentencesFor("data", { "retention.history.maxDays": 30 }).find((x) => x.key === "retention.history.maxDays")?.text).toBe("Browsing history is kept at most 30 days.");
    expect(sentencesFor("data", { "retention.audit.minDays": 1 }).find((x) => x.key === "retention.audit.minDays")?.text).toBe("Nothing in the activity log on your device is deleted before 1 day, even if you ask.");
    expect(sentencesFor("data", { snapshotPayloadLimitBytes: 5 * 1024 ** 3 }).find((x) => x.key === "snapshotPayloadLimitBytes")?.text).toBe("Shared snapshots may hold up to 5 GB in all.");
    expect(sentencesFor("models", { allowedProviders: ["anthropic", "ollama"] })[0].text).toBe("In organisation workspaces you may use only Anthropic and Ollama (local).");
  });

  it("a malformed stored value reads as Mini's default rather than as nonsense", () => {
    const [start] = sentencesFor("dashboard", { startPage: 42 });
    expect(start).toMatchObject({ text: "You choose where Mini opens.", isDefault: true, locks: false });
  });
});

describe("the person's reading of the published policy", () => {
  const published = {
    dashboard: { version: 3, publishedAt: 1_700_000_000_000, publishedBy: { id: "u1", name: "Priya Nair" }, json: { startPage: "dashboard" } },
    agent: { version: 1, json: { allowFull: false } },
    browser: { version: 2, json: {} },
  };

  it("lists only what the organisation set away from Mini's defaults, in the order of the policy areas", () => {
    const r = readPublished(published);
    expect(r.map((x) => x.area)).toEqual(["agent", "dashboard"]);
    expect(r[1]).toMatchObject({ label: "Dashboard", version: 3, publishedBy: "Priya Nair" });
    expect(r[1].sentences.map((s) => s.id)).toEqual(["dashboard.startPage"]);
  });

  it("with defaults on, every area reads, and an unpublished one says so", () => {
    const r = readPublished(published, true);
    expect(r.map((x) => x.area)).toEqual(AREAS.map((a) => a.id));
    expect(sourceLine(r.find((x) => x.area === "models")!, "Acme")).toBe("Mini's default · nothing published for models");
    expect(sourceLine(r.find((x) => x.area === "dashboard")!, "Acme")).toBe("Acme · Dashboard policy v3");
  });

  it("nothing published reads as nothing set", () => {
    expect(readPublished({})).toEqual([]);
  });
});

describe("the admin's draft, against the version in force", () => {
  it("marks taking a choice away as tighter and giving one back as looser", () => {
    expect(direction("agent", "allowFull", true, false)).toBe("tighter");
    expect(direction("agent", "allowFull", false, true)).toBe("looser");
    expect(direction("browser", "httpsOnly", false, true)).toBe("tighter");
    expect(direction("dashboard", "startPage", "person", "dashboard")).toBe("tighter");
    expect(direction("dashboard", "startPage", "dashboard", "person")).toBe("looser");
    expect(direction("dashboard", "startPage", "dashboard", "newtab")).toBe("changed");
    expect(direction("browser", "downloads", "ask", "allow")).toBe("looser");
    expect(direction("models", "maxTokensPerRun", 0, 5000)).toBe("tighter");
    expect(direction("models", "maxTokensPerRun", 5000, 0)).toBe("looser");
    expect(direction("agent", "domains", [], ["a.com"])).toBe("tighter");
    expect(direction("agent", "domains", ["a.com"], [])).toBe("looser");
    expect(direction("agent", "domains", ["a.com"], ["a.com", "b.com"])).toBe("looser");
    expect(direction("browser", "blockedDomains", ["a.com"], [])).toBe("looser");
    expect(direction("models", "allowedProviders", ["anthropic", "openai"], ["anthropic"])).toBe("tighter");
    expect(direction("devices", "minVersion", "1.2.0", "1.10.0")).toBe("tighter");
    expect(direction("devices", "minVersion", "1.2.0", "")).toBe("looser");
  });

  it("updates line by line as the form changes, and only the lines that changed are marked", () => {
    const publishedJson = { allowFull: false };
    const values = jsonToForm("agent", publishedJson).values;
    expect(tally(readDraft("agent", publishedJson, values))).toEqual({ tighter: 0, looser: 0, changed: 0 });

    const edited = { ...values, allowFull: true, allowRead: false };
    const diff = readDraft("agent", publishedJson, edited);
    const full = diff.find((d) => d.sentence.id === "agent.allowFull")!;
    expect(full).toMatchObject({ change: "looser", was: "You can't let the agent make changes without asking." });
    expect(full.sentence.text).toBe("You may let the agent make changes in Mini without asking. It still asks before anything leaves Mini or is deleted.");
    expect(diff.find((d) => d.sentence.id === "agent.allowRead")?.change).toBe("tighter");
    expect(tally(diff)).toEqual({ tighter: 1, looser: 1, changed: 0 });
  });

  it("text from web pages tightens from member to admin to blocked", () => {
    const base = defaultValues("agent");
    const change = (before: string, after: string) => readDraft("agent", { stain: before }, { ...base, stain: after }).find((d) => d.sentence.id === "agent.stain")?.change;
    expect(change("member", "admin")).toBe("tighter");
    expect(change("admin", "blocked")).toBe("tighter");
    expect(change("blocked", "member")).toBe("looser");
  });

  it("text from web pages: the plain admin word and the default object read the same; a route or SLA change is described", () => {
    const base = defaultValues("agent");
    const line = (before: unknown, after: unknown) => readDraft("agent", { stain: before }, { ...base, stain: after as never }).find((d) => d.sentence.id === "agent.stain");
    expect(line("admin", { decision: "admin", routeTo: "approvers", slaMinutes: 30 })?.change).toBeUndefined();
    expect(line({ decision: "admin" }, "admin")?.change).toBeUndefined();
    const route = line("admin", { decision: "admin", routeTo: "admins", slaMinutes: 30 });
    expect(route).toMatchObject({ change: "changed", was: "When the agent wants to send text it took from a web page, an approver must approve it first." });
    expect(route?.sentence.text).toContain("an admin must approve it first");
    const sla = line("admin", { decision: "admin", routeTo: "approvers", slaMinutes: 15 });
    expect(sla).toMatchObject({ change: "changed", was: "The agent waits; the request goes to approvers, who may allow it once and aim to answer within 30 minutes." });
    expect(sla?.sentence.forYou).toContain("within 15 minutes");
    expect(line({ decision: "admin", routeTo: "admins", slaMinutes: 15 }, "blocked")?.change).toBe("tighter");
    expect(line({ decision: "admin", routeTo: "admins", slaMinutes: 15 }, "member")?.change).toBe("looser");
  });

  it("a removed rule stays visible as a looser line instead of quietly disappearing", () => {
    const rule = { action: "terminal.run git push", appliesTo: "Everyone", decision: "blocked", routeTo: "approvers", slaMinutes: 30 };
    const diff = readDraft("agent", { highRisk: [rule] }, { ...defaultValues("agent"), highRisk: [] });
    const gone = diff.find((d) => d.sentence.text.startsWith("Removed:"))!;
    expect(gone.change).toBe("looser");
    expect(gone.sentence.text).toContain("terminal.run git push");
  });

  it("a new rule that needs approval is tighter; a rule moving from blocked to approval is looser", () => {
    const base = defaultValues("agent");
    const rule = { action: "net.post", appliesTo: "Everyone", decision: "admin" as const, routeTo: "approvers" as const, slaMinutes: 30 };
    expect(readDraft("agent", {}, { ...base, highRisk: [rule] }).find((d) => d.sentence.id === "agent.highRisk:net.post")?.change).toBe("tighter");
    expect(readDraft("agent", { highRisk: [{ ...rule, decision: "blocked" }] }, { ...base, highRisk: [rule] }).find((d) => d.sentence.id === "agent.highRisk:net.post")?.change).toBe("looser");
  });
});

describe("the Labs switch", () => {
  it("is on only for a stored true", () => {
    expect(policyReadOn({ labsPolicyRead: true })).toBe(true);
    expect(policyReadOn({ labsPolicyRead: "yes" })).toBe(false);
    expect(policyReadOn({})).toBe(false);
    expect(policyReadOn(undefined)).toBe(false);
  });

  it("is declared in the Portal manifest, off by default", () => {
    const m = JSON.parse(readFileSync(join(__dirname, "../manifest.json"), "utf8"));
    expect(m.settings).toContainEqual(expect.objectContaining({ key: "labsPolicyRead", type: "boolean", default: false }));
  });
});
