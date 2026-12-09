// The approval card's model (TRUST-SPEC.md 5.2 to 5.6) and the ledger's sentences (6.2).
import { describe, expect, it } from "vitest";
import type { ApprovalRequest, Risk, Rule, TrustLine as HostTrustLine } from "@mini/types";
import {
  alwaysLimits, bindOf, cardFor, cardFromLegacy, commandRisk, displayedRisk, expiryFor, kindOf, lineFromHost, lineFromRule, looksLikeSecret, matrixCell, middleEllipsis,
  offersFor, riskForKind, safeText, sentenceFor, spokenCells, statusOf, visibleControls, type ActionKind,
} from "./trustModel";

const RISKS: Risk[] = ["low", "medium", "high"];
const NINE: ActionKind[] = ["send", "pay", "delete", "edit", "run", "site", "share", "install", "guest"];
const ids = (kind: ActionKind, risk: Risk, o = {}) => offersFor(kind, risk, { bound: "northwind.example", ...o }).map((x) => x.id);

const req = (o: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: "req_1", kind: "action", actor: { kind: "agent", runId: "run_1", appId: "dev.mini.agent" }, summary: "Do a thing", risk: "low",
  status: "pending", limits: {}, createdAt: 0, expiresAt: 600_000, routedTo: "user", detail: {}, ...o,
});

describe("the matrix (spec 5.4)", () => {
  it("equals the table in the spec, cell by cell", () => {
    const table: Record<string, [string, string, string]> = {
      send: ["-", "O T· D", "O D"], pay: ["-", "-", "O D"], delete: ["-", "O T· D", "O D"],
      edit: ["O T A D", "O T· A D", "O D"], run: ["O T A D", "O T· D", "O D"], site: ["O T· A D", "O T· D", "O D"],
      share: ["-", "O T· D", "O D"], install: ["-", "O D", "O D"], guest: ["O T A D", "O T· A D", "O D"],
    };
    for (const k of NINE) expect(RISKS.map((r) => matrixCell(k, r))).toEqual(table[k]);
    expect(RISKS.map((r) => matrixCell("credential", r))).toEqual(["O T· D", "O T· D", "O T· D"]);
    expect(RISKS.map((r) => matrixCell("update", r))).toEqual(["O D", "O D", "O D"]);
  });

  it("always has Once and Deny, with Deny first in tab order", () => {
    for (const k of NINE) for (const r of RISKS) {
      const o = ids(k, r);
      expect(o[0]).toBe("deny");
      expect(o).toContain("once");
    }
  });

  it("never offers a task or lasting yes at high risk, or for pay and install", () => {
    for (const k of NINE) {
      expect(ids(k, "high")).toEqual(["deny", "once"]);
      for (const r of RISKS) if (k === "pay" || k === "install") expect(ids(k, r)).toEqual(["deny", "once"]);
    }
  });

  it("never offers Always for send, pay, delete, share or install", () => {
    for (const k of ["send", "pay", "delete", "share", "install"] as ActionKind[]) for (const r of RISKS) expect(ids(k, r)).not.toContain("always");
  });

  it("injection leaves Once and Deny; blocked leaves Deny", () => {
    expect(ids("edit", "low", { flags: ["injection"] })).toEqual(["deny", "once"]);
    expect(ids("edit", "low", { blocked: true })).toEqual(["deny"]);
  });

  it("binds the task yes to the place, and has none without a place", () => {
    const site = offersFor("site", "medium", { bound: "northwind.example", boundIsSite: true });
    expect(site.find((o) => o.id === "task")).toMatchObject({ decision: "allow_task_site", label: "Allow northwind.example for this task", bound: "northwind.example" });
    const del = offersFor("delete", "medium", { bound: "~/Downloads/old" });
    expect(del.find((o) => o.id === "task")).toMatchObject({ decision: "allow_task_where", label: "Allow for this task, ~/Downloads/old only" });
    expect(offersFor("send", "medium", {}).map((o) => o.id)).toEqual(["deny", "once"]);
  });

  it("swaps the task label on a harness card and makes nothing lasting there", () => {
    const o = offersFor("edit", "low", { harness: true });
    expect(o.find((x) => x.id === "task")?.label).toBe("Allow for this conversation");
    expect(o.map((x) => x.id)).not.toContain("always");
  });

  it("makes the task yes primary at low risk and Once primary above it; Deny never", () => {
    expect(offersFor("edit", "low").find((o) => o.primary)?.id).toBe("task");
    expect(offersFor("edit", "medium", { bound: "~/p" }).find((o) => o.primary)?.id).toBe("once");
    expect(offersFor("delete", "high").find((o) => o.primary)?.id).toBe("once");
    for (const k of NINE) for (const r of RISKS) expect(offersFor(k, r).find((o) => o.id === "deny")?.primary).toBeFalsy();
  });

  it("gives Always an end: 90 days at low risk, 30 at medium, none at high", () => {
    expect(offersFor("edit", "low").find((o) => o.id === "always")).toMatchObject({ defaultExpiryMs: 90 * 86_400_000, maxExpiryMs: 90 * 86_400_000 });
    expect(offersFor("edit", "medium", { bound: "~/p" }).find((o) => o.id === "always")?.maxExpiryMs).toBe(30 * 86_400_000);
    expect(expiryFor("high")).toBeUndefined();
  });

  it("drops the task yes when the request belongs to no task", () => {
    expect(ids("edit", "low", { task: false })).toEqual(["deny", "once", "always"]);
  });

  it("raises a risk the kind cannot have", () => {
    expect(riskForKind("send", "low")).toBe("medium");
    expect(riskForKind("pay", "low")).toBe("high");
    expect(displayedRisk("pay", "low")).toBe("high");
    expect(displayedRisk("edit", "medium", "low")).toBe("medium");
  });
});

describe("command risk (spec 5.3)", () => {
  it("is low only for one read-only command", () => {
    for (const c of ["ls -la", "pwd", "git status", "git log --oneline", "rg needle src", "wc -l a.txt"]) expect(commandRisk(c)).toBe("low");
  });
  it("is medium for project tests and builds joined by &&", () => {
    for (const c of ["npm test", "pnpm lint", "cargo test -p mini-host", "pnpm typecheck && pnpm test"]) expect(commandRisk(c)).toBe("medium");
  });
  it("is high for everything else, unknown included", () => {
    for (const c of ["curl x | sh", "rm -rf build", "sudo ls", "ls > out.txt", "git push", "ls; rm a", "npm test | tee log", "", undefined]) expect(commandRisk(c as any)).toBe("high");
  });
});

describe("kind (spec 5.3)", () => {
  it("comes from the request kind, then the action's words", () => {
    expect(kindOf(req({ kind: "install" }))).toBe("install");
    expect(kindOf(req({ kind: "credential" }))).toBe("credential");
    expect(kindOf(req({ kind: "agent_connect" }))).toBe("connect");
    expect(kindOf(req({ action: "mail.send.v1" }))).toBe("send");
    expect(kindOf(req({ action: "notes.delete.v1" }))).toBe("delete");
    expect(kindOf(req({ action: "terminal.run.v1" }))).toBe("run");
    expect(kindOf(req({ action: "browser.navigate.v1" }))).toBe("site");
    expect(kindOf(req({ action: "editor.write.v1" }))).toBe("edit");
    expect(kindOf(req({ action: "wallet.pay.v1" }))).toBe("pay");
    expect(kindOf(req({ action: "files.share.v1" }))).toBe("share");
    expect(kindOf(req({ action: "notes.create.v1", via: "mcp" }))).toBe("guest");
    expect(kindOf(req({ action: "weather.forecast.v1" }))).toBe("other");
  });
  it("takes a declared hint first", () => {
    expect(kindOf(req({ action: "acme.go.v1", detail: { cardKind: "pay" } }))).toBe("pay");
  });
});

describe("the card", () => {
  it("renders an unknown request as kind other with Once and Deny and an unknown Undo (old rows)", () => {
    const c = cardFromLegacy(req({ summary: "Do a thing", task: "t1" }));
    expect(c.kind).toBe("other");
    expect(c.offers.map((o) => o.id)).toEqual(["deny", "once"]);
    expect(c.undo).toMatchObject({ state: "no", text: "Can't be undone", unknown: true });
    expect(c.cost.unknown).toBe(true);
    expect(cardFor(req({ action: "weather.forecast.v1" })).kind).toBe("other");
  });

  it("blocks pay without a stated amount", () => {
    const c = cardFor(req({ action: "wallet.pay.v1", detail: { input: { merchant: "x" } } }));
    expect(c.risk).toBe("high");
    expect(c.blocked).toMatch(/stated amount/);
    expect(c.offers.map((o) => o.id)).toEqual(["deny"]);
    const ok = cardFor(req({ action: "wallet.pay.v1", detail: { input: { amount: 12.5, currency: "GBP" } } }));
    expect(ok.cost.text).toBe("12.5 GBP");
    expect(ok.offers.map((o) => o.id)).toEqual(["deny", "once"]);
  });

  it("says when a send's recipient is not shown, and offers once only", () => {
    const c = cardFor(req({ action: "mail.send.v1", task: "t1", detail: { input: {} } }));
    expect(c.where).toMatchObject({ text: "Recipient not shown", unknown: true });
    expect(c.offers.map((o) => o.id)).toEqual(["deny", "once"]);
  });

  it("names a send's first recipient, and offers no task yes the host cannot bind to that place yet", () => {
    const c = cardFor(req({ action: "mail.send.v1", task: "t1", detail: { input: { to: ["accounts@northwind.example", "b@x.example"] } } }));
    expect(c.risk).toBe("medium");
    expect(c.where.text).toBe("Mail · accounts@northwind.example +1 others");
    expect(c.undo).toMatchObject({ state: "no", sub: "It leaves your Mac" });
    expect(c.offers.map((o) => o.id)).toEqual(["deny", "once"]);
  });

  it("binds a site's task yes to the site the host names", () => {
    const c = cardFor(req({ action: "browser.navigate.v1", task: "t1", detail: { where: "northwind.example", whereKind: "site" } }));
    expect(c.offers.find((o) => o.id === "task")).toMatchObject({ decision: "allow_task_site", label: "Allow northwind.example for this task" });
    const noTask = cardFor(req({ action: "browser.navigate.v1", detail: { where: "northwind.example", whereKind: "site" } }));
    expect(noTask.offers.map((o) => o.id)).toEqual(["deny", "once", "always"]);
  });

  it("reads detail.bind only when it has a known kind and a value", () => {
    expect(bindOf(req({ detail: { bind: { kind: "path", value: " ~/p " } } }))).toEqual({ kind: "path", value: "~/p" });
    expect(bindOf(req({ detail: { bind: { kind: "domain", value: "x" } } }))).toBeUndefined();
    expect(bindOf(req({ detail: { bind: { kind: "site", value: "" } } }))).toBeUndefined();
    expect(bindOf(req({ detail: {} }))).toBeUndefined();
  });

  it("binds a send's task yes to the one recipient the host names", () => {
    const c = cardFor(req({ action: "mail.send.v1", task: "t1", risk: "medium", detail: { input: { to: ["Accounts@Northwind.example"] }, bind: { kind: "recipient", value: "accounts@northwind.example" } } }));
    expect(c.offers.map((o) => o.id)).toEqual(["deny", "once", "task"]);
    expect(c.offers.find((o) => o.id === "task")).toMatchObject({ decision: "allow_task_where", label: "Allow for this task, accounts@northwind.example only", bound: "accounts@northwind.example" });
    expect(c.offers.find((o) => o.id === "once")?.primary).toBe(true);
    // An `email` input is a recipient too, as the host reads it.
    const email = cardFor(req({ action: "mail.send.v1", task: "t1", detail: { input: { email: "a@b.example" }, bind: { kind: "recipient", value: "a@b.example" } } }));
    expect(email.offers.map((o) => o.id)).toContain("task");
  });

  it("stays pessimistic when the bind is missing, contradicts what it sees, or there is no task", () => {
    const base = { action: "mail.send.v1", task: "t1" as string | undefined };
    const ids2 = (o: Partial<ApprovalRequest>) => cardFor(req({ ...base, ...o })).offers.map((x) => x.id);
    expect(ids2({ detail: { input: { to: ["a@b.example"] } } })).toEqual(["deny", "once"]);
    expect(ids2({ detail: { input: { to: ["a@b.example"] }, bind: { kind: "recipient", value: "c@d.example" } } })).toEqual(["deny", "once"]);
    expect(ids2({ detail: { input: { to: ["a@b.example", "c@d.example"] }, bind: { kind: "recipient", value: "a@b.example" } } })).toEqual(["deny", "once"]);
    expect(ids2({ detail: { input: {}, bind: { kind: "recipient", value: "a@b.example" } } })).toEqual(["deny", "once"]);
    expect(ids2({ detail: { input: { to: ["a@b.example"] }, bind: { kind: "path", value: "~/p" } } })).toEqual(["deny", "once"]);
    expect(ids2({ task: undefined, detail: { input: { to: ["a@b.example"] }, bind: { kind: "recipient", value: "a@b.example" } } })).toEqual(["deny", "once"]);
    // A credential fill is always high, and the host gives it no task yes, bind or not.
    expect(cardFor(req({ kind: "credential", task: "t1", detail: { host: "northwind.example", bind: { kind: "site", value: "northwind.example" } } })).offers.map((o) => o.id)).toEqual(["deny", "once"]);
  });

  it("binds a medium run or edit to the folder the host names", () => {
    const run = cardFor(req({ action: "terminal.run.v1", task: "t1", detail: { input: { command: "pnpm test", cwd: "~/p" }, bind: { kind: "path", value: "~/p" } } }));
    expect(run.risk).toBe("medium");
    expect(run.offers.find((o) => o.id === "task")).toMatchObject({ decision: "allow_task_where", label: "Allow for this task, ~/p only" });
    const noBind = cardFor(req({ action: "terminal.run.v1", task: "t1", detail: { input: { command: "pnpm test", cwd: "~/p" } } }));
    expect(noBind.offers.map((o) => o.id)).toEqual(["deny", "once"]);
    const edit = cardFor(req({ action: "editor.write.v1", task: "t1", risk: "medium", detail: { input: { path: "~/p/a.md" }, bind: { kind: "path", value: "~/p/a.md" } } }));
    expect(edit.offers.map((o) => o.id)).toEqual(["deny", "once", "task", "always"]);
    expect(edit.offers.find((o) => o.id === "task")?.decision).toBe("allow_task_where");
  });

  it("offers a bound task yes for one delete only when the host rated it medium and bound it", () => {
    const one = { action: "files.delete.v1", task: "t1", detail: { input: { path: "~/Downloads/old.zip" }, bind: { kind: "path", value: "~/Downloads/old.zip" } } };
    const c = cardFor(req({ ...one, risk: "medium" }));
    expect(c.risk).toBe("medium");
    expect(c.offers.find((o) => o.id === "task")).toMatchObject({ decision: "allow_task_where", label: "Allow for this task, ~/Downloads/old.zip only" });
    expect(cardFor(req({ ...one, risk: "high" })).offers.map((o) => o.id)).toEqual(["deny", "once"]);
    expect(cardFor(req({ ...one, risk: "medium", detail: { input: { path: "~/Downloads/old.zip" } } })).risk).toBe("high");
  });

  it("binds a share with a stated size, and keeps an unknown size once only", () => {
    const sized = cardFor(req({ action: "files.share.v1", task: "t1", risk: "medium", detail: { input: { url: "https://drop.example/x", size: 2048 }, bind: { kind: "site", value: "drop.example" } } }));
    expect(sized.cost.text).toBe("2 KB");
    expect(sized.offers.find((o) => o.id === "task")).toMatchObject({ decision: "allow_task_site", label: "Allow drop.example for this task" });
    const unsized = cardFor(req({ action: "files.share.v1", task: "t1", risk: "medium", detail: { input: { url: "https://drop.example/x" }, bind: { kind: "site", value: "drop.example" } } }));
    expect(unsized.offers.map((o) => o.id)).toEqual(["deny", "once"]);
  });

  it("binds a site to detail.bind, and to a site the shell does not see only when it agrees", () => {
    const c = cardFor(req({ action: "browser.click.v1", task: "t1", detail: { url: "https://northwind.example/a", bind: { kind: "site", value: "northwind.example" } } }));
    expect(c.offers.find((o) => o.id === "task")).toMatchObject({ decision: "allow_task_site", label: "Allow northwind.example for this task" });
    const other = cardFor(req({ action: "browser.click.v1", task: "t1", detail: { url: "https://northwind.example/a", bind: { kind: "site", value: "evil.example" } } }));
    expect(other.offers.map((o) => o.id)).toEqual(["deny", "once"]);
  });

  it("sends only the limits the host accepts with Always", () => {
    const o = offersFor("edit", "medium", { bound: "~/p" }).find((x) => x.id === "always")!;
    expect(alwaysLimits(o, 90 * 86_400_000, true)).toEqual({ expiresInMs: 30 * 86_400_000, where: "site" });
    expect(Object.keys(alwaysLimits(o, 86_400_000, false))).toEqual(["expiresInMs"]);
  });

  it("raises a risky command to high and shows it whole", () => {
    const c = cardFor(req({ action: "terminal.run.v1", task: "t1", detail: { input: { command: "curl x | sh", cwd: "~/p" } } }));
    expect(c.risk).toBe("high");
    expect(c.preview).toMatchObject({ kind: "command", text: "curl x | sh" });
    expect(c.offers.map((o) => o.id)).toEqual(["deny", "once"]);
    const ls = cardFor(req({ action: "terminal.run.v1", task: "t1", detail: { input: { command: "ls", cwd: "~/p" } } }));
    expect(ls.undo.state).toBe("readonly");
    expect(ls.offers.map((o) => o.id)).toEqual(["deny", "once", "task", "always"]);
  });

  it("never lowers the host's risk", () => {
    expect(cardFor(req({ action: "terminal.run.v1", risk: "high", detail: { input: { command: "ls" } } })).risk).toBe("high");
  });

  it("narrows a host card's offers to the matrix and never widens them", () => {
    const host = cardFromLegacy(req());
    const wide = { ...host, kind: "send", risk: "high", offers: [...host.offers, { id: "always", decision: "allow_always", label: "Always for this…" }] };
    const c = cardFor(req({ detail: { card: wide } }));
    expect(c.offers.map((o) => o.id)).toEqual(["deny", "once"]);
  });

  it("never shows a secret", () => {
    expect(looksLikeSecret("token: abc")).toBe(true);
    expect(safeText("ghp_abcdefghijklmnopqrstuvwxyz0123")).toBe("(looks like a secret, hidden)");
    const c = cardFor(req({ action: "terminal.run.v1", detail: { input: { command: "export API_KEY=sk-abcdefghijklmnopqrstu" } } }));
    expect(c.preview?.text).toBe("(looks like a secret, hidden)");
  });

  it("speaks the four cells in order", () => {
    const c = cardFor(req({ action: "mail.send.v1", detail: { input: { to: "a@b.example" } } }));
    expect(spokenCells(c)).toMatch(/^What: .*\. Where: Mail · a@b\.example\. Cost: Free\. Undo: Can't be undone, It leaves your Mac\.$/);
  });
});

describe("copy helpers", () => {
  it("keeps the end of a path or address", () => {
    const s = middleEllipsis("~/Projects/very/long/folder/name/that/goes/on/budget.test.js", 40);
    expect(s.length).toBe(40);
    expect(s.endsWith("budget.test.js")).toBe(true);
  });
  it("shows control characters", () => {
    expect(visibleControls("a\x1b[2Jb")).toBe("a␛[2Jb");
  });
});

describe("the ledger's lines (spec 6.2)", () => {
  const rule = (o: Partial<Rule> = {}): Rule => ({ id: "r1", actorKind: "agent", actionPattern: "notes.*", where: "*", decision: "allow", source: "local", createdAt: 1, ...o });

  it("builds one sentence per line", () => {
    expect(sentenceFor({ decision: "allow", who: "the agent", kind: "edit", action: "notes.*", whereLabel: "Anywhere" })).toBe("Let the agent do anything in Notes");
    expect(sentenceFor({ decision: "allow", who: "the agent", kind: "edit", action: "editor.write.v1", whereLabel: "~/Projects/mini-docs" })).toBe("Let the agent edit (editor.write) in ~/Projects/mini-docs");
    expect(sentenceFor({ decision: "deny", who: "external agents", kind: "send", action: "mail.send.v1", whereLabel: "Anywhere" })).toBe("Never let external agents send messages (mail.send)");
  });

  it("marks org lines locked and local lines strikable", () => {
    expect(lineFromRule(rule(), 0)).toMatchObject({ source: "you", revocable: "now", status: "active", expiresAt: null });
    const org = lineFromRule(rule({ source: "org:o1" }), 0, { orgNameOf: () => "Halden Studio" });
    expect(org).toMatchObject({ source: "org", revocable: "admin-only", locked: { orgName: "Halden Studio" } });
    expect(lineFromRule(rule({ actorKind: "external" }), 0).source).toBe("guest");
  });

  const host = (o: Partial<HostTrustLine> = {}): HostTrustLine => ({
    id: "rule:r1", ref: { store: "rule", id: "r1" }, source: "you", decision: "allow", who: { kind: "agent", name: "Agent" }, kind: "edit",
    action: "notes.*", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "low", givenAt: 1,
    expiresAt: 40 * 86_400_000, revocable: "now", status: "active", ...o,
  });

  it("reads the host's lines with their real ends", () => {
    const day = 86_400_000;
    const l = lineFromHost(host(), 0);
    expect(l).toMatchObject({ id: "rule:r1", fromHost: true, status: "active", expiresAt: 40 * day, sentence: "Let the agent do anything in Notes", risk: "low" });
    expect(lineFromHost(host({ expiresAt: 2 * day }), 0).status).toBe("expiring");
    expect(lineFromHost(host({ status: "revoked", revokedAt: 5 }), 10)).toMatchObject({ status: "revoked", revokedAt: 5 });
    const org = lineFromHost(host({ source: "org", locked: { orgId: "o1" }, revocable: "admin-only", expiresAt: null }), 0, () => "Halden Studio");
    expect(org).toMatchObject({ locked: { orgId: "o1", orgName: "Halden Studio" }, expiresAt: null });
    expect(lineFromHost(host({ who: { kind: "external", name: "Claude Code" } }), 0).sentence).toBe("Let Claude Code do anything in Notes");
    expect(lineFromHost(host({ kind: "bogus" as never }), 0).kind).toBe("other");
  });

  it("takes a rule's own end when the host sends one", () => {
    expect(lineFromRule(rule({ expiresAt: 50 }), 0).expiresAt).toBe(50);
  });

  it("turns amber three days before the end, and never renews", () => {
    const day = 86_400_000;
    expect(statusOf(null, 0)).toBe("active");
    expect(statusOf(10 * day, 0)).toBe("active");
    expect(statusOf(2 * day, 0)).toBe("expiring");
    expect(statusOf(1, 2)).toBe("expired");
    expect(statusOf(10 * day, 0, 5)).toBe("revoked");
  });
});
