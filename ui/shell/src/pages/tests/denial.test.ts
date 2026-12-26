// Pre-mended, STA-07: reading a refusal (a rule, a declined request, an expired one) and saying it in three parts.
// STA-08: an organisation's policy key, the agent's Read mode and your own Privacy and data choice keep their own words.
import { describe, expect, it } from "vitest";
import type { Rule } from "@mini/types";
import { HostError } from "../../api/client";
import { denialTarget, denialWords, keepsToRead, ledgerParams, policyArea, readDenial, ruleFor, setOnWords } from "../common/denial";

const host = (code: string, message = "", detail?: unknown) => new HostError(403, { code, message, ...(detail !== undefined ? { detail } : {}) } as never);
const NOW = Date.UTC(2026, 11, 9, 12);
const OCT3 = Date.UTC(2026, 9, 3, 12);
const rule = (p: Partial<Rule> = {}): Rule => ({ id: "r1", actorKind: "agent", actionPattern: "notes.delete.v1", where: "*", decision: "deny", source: "local", createdAt: OCT3, ...p });
const day = (at: number, now: number) => setOnWords(at, now, "en-US");

describe("readDenial", () => {
  it("reads a rule's refusal from the host, with the rule's id and the blocked action", () => {
    expect(readDenial(host("denied_by_rule", "A rule blocks notes.delete.v1.", { rule: "r1" }))).toEqual({ kind: "rule", ruleId: "r1", action: "notes.delete.v1" });
    expect(readDenial(host("denied_by_rule", "Your organisation's policy blocks mail.send.v1.", { rule: "o1" }))).toEqual({ kind: "rule", ruleId: "o1", action: "mail.send.v1", org: true });
  });

  it("reads the same refusal from an activity event's error and from the shell's own sentence", () => {
    expect(readDenial({ code: "denied_by_rule", message: "A rule blocks cap:vault.fill.", detail: { rule: "r9" } })).toMatchObject({ kind: "rule", ruleId: "r9" });
    expect(readDenial("A rule blocks notes.delete.v1.")).toEqual({ kind: "rule", action: "notes.delete.v1" });
    expect(readDenial("The request was declined.")).toEqual({ kind: "declined" });
    expect(readDenial("The request expired before anyone answered it.")).toEqual({ kind: "expired" });
    expect(readDenial("That request expired. Ask again.")).toEqual({ kind: "expired" });
  });

  it("reads a declined request with the note left, and an expired one", () => {
    expect(readDenial(host("request_denied", "The person denied it: not now"))).toEqual({ kind: "declined", note: "not now" });
    expect(readDenial(host("request_denied", "The person denied it."))).toEqual({ kind: "declined" });
    expect(readDenial(host("request_expired", "The request expired before anyone answered."))).toEqual({ kind: "expired" });
  });

  it("STA-08: an organisation's policy key, your own Privacy and data choice and the agent's mode are not ledger rules", () => {
    // agent.highRisk carries the policy's own rule id: it is still the policy, never a ledger line.
    expect(readDenial(host("denied_by_rule", "Your organisation's policy blocks x.v1.", { policy: "agent.highRisk", rule: "hr" })))
      .toEqual({ kind: "policy", policy: "agent.highRisk", said: "Your organisation's policy blocks x.v1.", action: "x.v1" });
    expect(readDenial(host("denied_by_rule", "Your organisation doesn't allow openai models here.", { policy: "models.allowedProviders" })))
      .toEqual({ kind: "policy", policy: "models.allowedProviders", said: "Your organisation doesn't allow openai models here." });
    expect(readDenial({ code: "denied_by_rule", message: "Your organisation has turned app updates off." })).toEqual({ kind: "policy", said: "Your organisation has turned app updates off." });
    expect(readDenial(host("denied_by_rule", "Agents are in read-only mode, so notes.delete.v1 was not run."))).toEqual({ kind: "mode", action: "notes.delete.v1" });
    expect(readDenial("Agents are in read-only mode, so notes.delete.v1 was not run.")).toEqual({ kind: "mode", action: "notes.delete.v1" });
    expect(readDenial(host("denied_by_rule", "Mini does not hand your private content to the CLI (Settings › Privacy and security › Privacy and data).", { policy: "privacy.release.cli", via: "cli" })))
      .toMatchObject({ kind: "setting", policy: "privacy.release.cli", via: "cli" });
    expect(readDenial(host("denied_by_rule", "Mini does not hand your private content to this channel (Settings › Privacy and security › Privacy and data).", { via: "mcp" })))
      .toMatchObject({ kind: "setting", policy: "privacy.release.mcp", via: "mcp" });
  });

  it("leaves alone other words and other errors", () => {
    expect(readDenial(host("denied_by_rule", "Never let the agent send mail."))).toBeUndefined();
    expect(readDenial(host("denied_by_rule", "This runtime cannot enforce the configured token limit."))).toBeUndefined();
    expect(readDenial(host("forbidden", "Your organisation doesn't allow that.", { policy: "x.y" }))).toBeUndefined();
    expect(readDenial(host("forbidden", "A rule blocks x."))).toBeUndefined();
    expect(readDenial(new TypeError("Failed to fetch"))).toBeUndefined();
    expect(readDenial("Something went wrong. Try again.")).toBeUndefined();
    expect(readDenial(undefined)).toBeUndefined();
  });
});

describe("denialWords", () => {
  const d = { kind: "rule" as const, ruleId: "r1", action: "notes.delete.v1" };

  it("names your rule and the day you set it, and opens that line in the ledger", () => {
    const w = denialWords(d, { rule: rule(), now: NOW, day });
    expect(w.happened).toBe("The rule “Never let the agent delete (notes.delete)” (you set it on Oct 3) stopped it.");
    expect(w.safe).toBe("Nothing was done, so nothing changed.");
    expect(w.todo).toBe("Change the rule if you meant to allow it.");
    expect(w.open).toEqual({ label: "Open the rule", line: "rule:r1" });
    expect(w.again).toBeUndefined();
    expect(w.details).toBe("Blocked action: notes.delete.v1");
  });

  it("says the year for a rule set in another year", () => {
    expect(denialWords(d, { rule: rule({ createdAt: Date.UTC(2025, 2, 14, 12) }), now: NOW, day }).happened).toContain("(you set it on Mar 14, 2025)");
  });

  it("an organisation's rule names the organisation, says to ask it, and offers no way around", () => {
    const w = denialWords({ ...d, org: true }, { rule: rule({ source: "org:acme" }), now: NOW, orgNameOf: () => "Acme" });
    expect(w.happened).toBe("Acme’s rule “Never let the agent delete (notes.delete)” stopped it.");
    expect(w.todo).toBe("If you think it’s wrong, ask Acme.");
    expect(w.open).toEqual({ label: "See the rule", line: "rule:r1" });
    expect(denialWords({ ...d, org: true }, { rule: rule({ source: "org:acme" }), now: NOW }).happened).toMatch(/^Your organisation’s rule /);
  });

  it("before the rules are read it says only what the refusal says, and still opens the line", () => {
    const w = denialWords(d, { now: NOW });
    expect(w.happened).toBe("A rule you set stopped it.");
    expect(w.open).toEqual({ label: "Open the rule", line: "rule:r1" });
    const org = denialWords({ kind: "rule", org: true }, { now: NOW });
    expect(org.happened).toBe("A rule your organisation set stopped it.");
    expect(org.open).toEqual({ label: "Open agent access" });
  });

  it("a rule that is gone since says so, and only the caller's retry is offered", () => {
    const w = denialWords(d, { rule: null, now: NOW, canRetry: true });
    expect(w.happened).toBe("A rule stopped it, and that rule is no longer in Settings › Agent › Access.");
    expect(w.open).toBeUndefined();
    expect(w.again).toEqual({ label: "Try again" });
    expect(denialWords(d, { rule: null, now: NOW }).again).toBeUndefined();
  });

  it("a rule with another id is not named", () => {
    expect(denialWords(d, { rule: rule({ id: "other" }), now: NOW }).happened).toBe("A rule you set stopped it.");
  });

  it("a declined or expired request offers Ask again only where the caller can ask again", () => {
    expect(denialWords({ kind: "declined", note: "not now" }, { canRetry: true })).toMatchObject({ happened: "The request was declined, with the note “not now”.", again: { label: "Ask again" } });
    expect(denialWords({ kind: "declined" }, {})).toEqual({ kind: "declined", happened: "The request was declined.", safe: "Nothing was done, so nothing changed." });
    expect(denialWords({ kind: "expired" }, { canRetry: true })).toMatchObject({ happened: "Nobody answered the request in time, so it expired.", todo: "Ask again, then answer it when you are ready.", again: { label: "Ask again" } });
    expect(denialWords({ kind: "expired" }, {}).again).toBeUndefined();
  });

  it("never offers to allow anything: the only buttons open a page or ask again", () => {
    const all = [denialWords(d, { rule: rule() }), denialWords(d, { rule: null, canRetry: true }), denialWords(d), denialWords({ kind: "declined" }, { canRetry: true }), denialWords({ kind: "expired" }, { canRetry: true })];
    for (const w of all) for (const label of [w.open?.label, w.again?.label].filter(Boolean)) expect(label).toMatch(/^(Open the rule|See the rule|Open agent access|Try again|Ask again)$/);
  });
});

describe("helpers", () => {
  it("ruleFor finds the rule, null when the rules were read and it is gone, undefined when unknown", () => {
    const d = { kind: "rule" as const, ruleId: "r1" };
    expect(ruleFor(d, [rule()])?.id).toBe("r1");
    expect(ruleFor(d, [])).toBeNull();
    expect(ruleFor(d, undefined)).toBeUndefined();
    expect(ruleFor({ kind: "rule" }, [rule()])).toBeUndefined();
  });

  it("ledgerParams opens Agent and access at the ledger, at the line when there is one", () => {
    expect(ledgerParams("rule:r1")).toEqual({ section: "agent", row: "trust", line: "rule:r1" });
    expect(ledgerParams()).toEqual({ section: "agent", row: "trust" });
  });
});

describe("STA-08: blocked by an organisation's policy or the agent's mode", () => {
  const acme = (id: string) => (id === "o1" ? "Acme" : undefined);
  const SITES = "Your organisation's policy only lets the agent work on certain sites, and shop.example is not one of them.";
  const org = (agent: Record<string, unknown>, role = "member") => ({ org: "o1", role, policy: { agent } });

  it("keeps the organisation's own words, names whose policy and the area, and offers no way around", () => {
    const w = denialWords({ kind: "policy", policy: "agent.domains", said: SITES }, { orgId: "o1", orgNameOf: acme });
    expect(w.happened).toBe(`${SITES} This is Acme’s policy for Agent, sites the agent may work on.`);
    expect(w.safe).toBe("Nothing was done, so nothing changed.");
    expect(w.todo).toBe("If you think it’s wrong, ask Acme.");
    expect(w.open).toBeUndefined();
    expect(w.again).toBeUndefined();
    expect(w.details).toBe("Policy: agent.domains");
  });

  it("names the text-from-web-pages rule when the host refuses a stained send", () => {
    const said = "Your organisation's policy doesn't let the agent send text from a web page.";
    const w = denialWords({ kind: "policy", policy: "agent.stain", said }, { orgId: "o1", orgNameOf: acme });
    expect(w.happened).toBe(`${said} This is Acme’s policy for Agent, text from web pages.`);
    expect(w.todo).toBe("If you think it’s wrong, ask Acme.");
    expect(w.details).toBe("Policy: agent.stain");
  });

  it("puts an action id from the host into Details, never into the sentence", () => {
    const w = denialWords({ kind: "policy", policy: "agent.highRisk", said: "Your organisation's policy blocks notes.delete.v1.", action: "notes.delete.v1" }, { orgId: "o1", orgNameOf: acme });
    expect(w.happened).toBe("Acme’s policy for Agent, high-risk actions does not allow this.");
    expect(w.happened).not.toContain("notes.delete");
    expect(w.details).toBe("Policy: agent.highRisk · Blocked action: notes.delete.v1");
  });

  it("says your organisation when its name is not known, and works with no key", () => {
    const w = denialWords({ kind: "policy", said: "Your organisation has turned app updates off." });
    expect(w.happened).toBe("Your organisation has turned app updates off.");
    expect(w.todo).toBe("If you think it’s wrong, ask your organisation.");
    expect(denialWords({ kind: "policy" }).happened).toBe("Your organisation’s policy does not allow this.");
  });

  it("names the area for every key the host refuses with", () => {
    expect(policyArea("models.allowOwnKeys")).toBe("Models, your own keys");
    expect(policyArea("services.allowThirdParty")).toBe("Services, services from outside Mini");
    expect(policyArea("background.allow")).toBe("Background");
    expect(policyArea("dashboard.startPage")).toBe("Dashboard, start page");
    expect(policyArea("browser.downloads")).toBe("Browser");
    expect(policyArea("nothing.known")).toBeUndefined();
  });

  it("Read mode you chose opens your own mode setting, and only shows it", () => {
    const w = denialWords({ kind: "mode", action: "notes.delete.v1" }, { mode: "read", orgPolicy: { org: null, role: null, policy: {} } });
    expect(w.happened).toBe("The agent may only look, which you chose in Settings › Agent › Access, so the agent looked but did not do this.");
    expect(w.open).toEqual({ label: "See what it may do", to: { section: "agent", row: "agent-mode" } });
    expect(denialTarget(w.open)).toEqual({ section: "agent", row: "agent-mode" });
    expect(w.again).toBeUndefined();
  });

  it("a task that ran in Read says so with no button; an organisation that keeps the agent to Read is named", () => {
    const task = denialWords({ kind: "mode" }, { mode: "ask", orgPolicy: { org: null, role: null, policy: {} } });
    expect(task.happened).toBe("This task was set to only look, so the agent looked but did not do this.");
    expect(task.open).toBeUndefined();
    const kept = denialWords({ kind: "mode" }, { mode: "full", orgPolicy: org({ allowFull: false, allowAsk: false }), orgNameOf: acme });
    expect(kept.happened).toBe("Acme lets the agent only read here, so the agent looked but did not do this. This is Acme’s policy for Agent, modes.");
    expect(kept.todo).toBe("If you think it’s wrong, ask Acme.");
    expect(kept.open).toBeUndefined();
    // Until the policy is read, it claims neither.
    expect(denialWords({ kind: "mode" }, { mode: "ask" }).happened).toBe("The agent was set to only look, so the agent looked but did not do this.");
  });

  it("keepsToRead follows the host's limit_mode", () => {
    expect(keepsToRead(org({ allowFull: false }), "full")).toBe(false);
    expect(keepsToRead(org({ allowFull: false, allowAsk: false }), "full")).toBe(true);
    expect(keepsToRead(org({ allowAsk: false }), "ask")).toBe(true);
    expect(keepsToRead(org({ allowAsk: false }), "full")).toBe(false);
    expect(keepsToRead(org({ allowAsk: false, fullModeForGuests: false }, "guest"), "full")).toBe(true);
    expect(keepsToRead({ org: null, role: null, policy: { agent: { allowAsk: false } } }, "ask")).toBe(false);
  });

  it("your own Privacy and data choice opens that row", () => {
    const w = denialWords({ kind: "setting", policy: "privacy.release.cli", via: "cli" });
    expect(w.happened).toBe("You chose never to hand your private content to the command line, so Mini did not.");
    expect(w.safe).toBe("Nothing was handed over.");
    expect(denialTarget(w.open)).toEqual({ section: "privacy", row: "release-cli" });
  });
});
