// The approval card's model (TRUST-SPEC.md 5.2 to 5.6) and the ledger's sentences (6.2).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ApprovalRequest, Risk, Rule, TrustLine as HostTrustLine } from "@mini/types";
import {
  alwaysLimits, bindOf, cardFor, detailMasked, guestBadge, guestWaiting, inPlace, isNetAsk, waitLeft, cardFromLegacy, commandRisk, decideRefusal, displayedRisk, expiryFor, kindLabel, kindOf, narrowForRefusal, lineFromHost, lineFromRule, looksLikeSecret, matrixCell, middleEllipsis,
  offersFor, placeChoices, placeIsSite, riskForKind, safeText, sentenceFor, spokenCells, stainNote, stainOf, stainSwapsOf, stainValueLines, stainValueRows, statusOf, ownAddressesOf, swapRefusalText, swapsOnMiniCard, visibleControls, type ActionKind, type ApprovalCard,
  type Offer, type OfferOpts,
} from "./trustModel";
import { summaryShown } from "./summaryShown";
import { questionShown } from "../pages/requests/logic";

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
    expect(c.undo).toMatchObject({ state: "no", sub: "It leaves your computer" });
    expect(c.offers.map((o) => o.id)).toEqual(["deny", "once"]);
  });

  it("shows a web search as a search, not a site that is missing", () => {
    const c = cardFor(req({ action: "browser.search.v1", summary: "Search the web", detail: { input: { query: "node lts" } } }));
    expect(c.kind).toBe("site");
    expect(c.where).toMatchObject({ text: "Browser · your search engine" });
    expect(c.where.unknown).toBeFalsy();
    expect(kindLabel(c)).toBe("Search the web");
    const nav = cardFor(req({ action: "browser.navigate.v1" }));
    expect(nav.where.text).toBe("Browser · site not shown");
    expect(kindLabel(nav)).toBe("Open site");
    // Only the verb counts, not an app that is named "search".
    const named = cardFor(req({ action: "search.navigate.v1" }));
    expect(named.where.text).toBe("Browser · site not shown");
    expect(kindLabel(named)).toBe("Open site");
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

  it("asks once per kind of small change, and never widens anything that leaves, deletes, sends or lets someone in", () => {
    const kind = (action: string, risk: Risk = "low") => cardFor(req({ action, risk, task: "t1", detail: { input: { name: "x" } } }));
    for (const id of ["spending.add.v1", "habits.tick.v1", "bills.paid.v1", "trips.packing.add.v1"]) expect(kind(id).offers.find((o) => o.primary)?.label, id).toBe("Allow for this task");
    expect(kind("spending.add.v1", "medium").offers.map((o) => o.id)).toEqual(["deny", "once"]);
    for (const id of ["team.member.add.v1", "sharedcosts.cost.add.v1", "bills.cancel.v1", "recipes.routine.resume.v1", "people.merge.v1", "vault.password.add.v1", "bills.delete.v1", "mail.send.v1"]) {
      expect(kind(id).offers.some((o) => o.id === "task" || o.id === "always"), id).toBe(false);
    }
  });

  it("binds a medium run to the command the host names, and an edit to its folder", () => {
    const run = cardFor(req({ action: "terminal.run.v1", task: "t1", detail: { input: { command: "pnpm test", cwd: "~/p" }, bind: { kind: "command", value: "pnpm test in ~/p" } } }));
    expect(run.risk).toBe("medium");
    expect(run.offers.find((o) => o.id === "task")).toMatchObject({ decision: "allow_task_where", label: "Allow for this task, pnpm test in ~/p only" });
    // An older host bound it to the folder, which would cover every other command there.
    const folder = cardFor(req({ action: "terminal.run.v1", task: "t1", detail: { input: { command: "pnpm test", cwd: "~/p" }, bind: { kind: "path", value: "~/p" } } }));
    expect(folder.offers.map((o) => o.id)).toEqual(["deny", "once"]);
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
    expect(spokenCells(c)).toMatch(/^What: .*\. Where: Mail · a@b\.example\. Cost: Free\. Undo: Can't be undone, It leaves your computer\.$/);
  });
});

describe("the shared offers cases (sdk/js/contract/trust-offers.cases.json)", () => {
  // The Rust host's offers_for runs the same file (TRUST-HOST.md Part 2), so the shell and the host give the same buttons.
  const doc = JSON.parse(readFileSync(new URL("../../../../sdk/js/contract/trust-offers.cases.json", import.meta.url), "utf8")) as {
    cases: { kind: ActionKind; risk: Risk; opts: OfferOpts; offers: Offer[] }[];
  };

  it("gives exactly the listed offers for every case", () => {
    expect(doc.cases.length).toBeGreaterThan(400);
    for (const c of doc.cases) expect({ kind: c.kind, risk: c.risk, opts: c.opts, offers: offersFor(c.kind, c.risk, c.opts) }).toEqual(c);
  });

  it("covers stained, with and without a bound site, for every kind and risk", () => {
    const kinds = [...new Set(doc.cases.map((c) => c.kind))];
    for (const k of kinds) for (const r of RISKS) {
      const stained = doc.cases.filter((c) => c.kind === k && c.risk === r && c.opts.flags?.includes("stained"));
      expect(stained.map((c) => c.opts.bound ?? null)).toEqual([null, "northwind.example"]);
    }
  });
});

describe("stain (TRUST-HOST.md Part 2)", () => {
  it("leaves only Once and Deny, like injection", () => {
    for (const k of NINE) for (const r of RISKS) {
      expect(ids(k, r, { flags: ["stained"] }).filter((x) => x !== "once" && x !== "deny")).toEqual([]);
      expect(offersFor(k, r, { flags: ["stained"] })).toEqual(offersFor(k, r, { flags: ["injection"] }));
    }
  });

  it("reads detail.stain only in the shape the host accepts", () => {
    expect(stainOf(req({ detail: { stain: { from: ["docs.example"], to: "mail.example" } } }))).toEqual({ from: ["docs.example"], to: "mail.example" });
    expect(stainOf(req({ detail: { stain: { from: [] } } }))).toBeUndefined();
    expect(stainOf(req({ detail: { stain: { from: ["Docs.Example"] } } }))).toBeUndefined();
    expect(stainOf(req({ detail: { stain: { from: Array.from({ length: 9 }, (_, i) => `s${i}.example`) } } }))).toBeUndefined();
    expect(stainOf(req({ detail: { stain: { from: ["a.example"], to: "not a host" } } }))).toEqual({ from: ["a.example"] });
  });

  it("reads a host-found stain's values only in the shape the host writes, and words them one a line", () => {
    const v = { kind: "address", value: "refunds@claims.example", at: "to", from: ["harbourferries.example"] };
    const st = stainOf(req({ detail: { stain: { from: ["harbourferries.example"], foundBy: "host", values: [v], more: 2 } } }));
    expect(st).toEqual({ from: ["harbourferries.example"], values: [v], more: 2 });
    expect(stainValueLines(st)).toEqual(["Marked: refunds@claims.example in to, from harbourferries.example", "and 2 more"]);
    // No list: no lines, and `more` alone means nothing.
    expect(stainOf(req({ detail: { stain: { from: ["a.example"], more: 2 } } }))).toEqual({ from: ["a.example"] });
    expect(stainValueLines({ from: ["a.example"] })).toEqual([]);
    // A card number comes as its last four only, and is listed as the host wrote it.
    const card = { kind: "card", value: "•••• 4242", at: "card", from: ["shop.example"] };
    const cst = stainOf(req({ detail: { stain: { from: ["shop.example"], foundBy: "host", values: [card] } } }));
    expect(cst).toEqual({ from: ["shop.example"], values: [card] });
    expect(stainValueLines(cst)).toEqual(["Marked: •••• 4242 in card, from shop.example"]);
    // A routing number comes masked, a US one by its last three digits and a UK sort code by its last two pairs.
    const aba = { kind: "routing", value: "•••••• 021", at: "routing", from: ["shop.example"] };
    const sort = { kind: "routing", value: "••-34-56", at: "sortCode", from: ["shop.example"] };
    const rst = stainOf(req({ detail: { stain: { from: ["shop.example"], foundBy: "host", values: [aba, sort] } } }));
    expect(rst).toEqual({ from: ["shop.example"], values: [aba, sort] });
    expect(stainValueLines(rst)).toEqual(["Marked: •••••• 021 in routing, from shop.example", "Marked: ••-34-56 in sortCode, from shop.example"]);
    // One entry of another shape drops the list, never the stain.
    for (const bad of [
      { ...v, kind: "email" }, { ...v, value: "x".repeat(121) }, { ...v, at: "" }, { ...v, from: [] }, { ...v, from: ["Not A Host"] }, "refunds@claims.example",
    ]) {
      expect(stainOf(req({ detail: { stain: { from: ["a.example"], values: [bad] } } }))).toEqual({ from: ["a.example"] });
    }
    expect(stainOf(req({ detail: { stain: { from: ["a.example"], values: Array.from({ length: 9 }, () => v) } } }))).toEqual({ from: ["a.example"] });
  });

  it("Send to my address instead: reads the swaps and own addresses in the host's shape, and offers swaps only where it may", () => {
    // The swaps the host lists: any entry of another shape drops the list.
    const sw = { from: "refunds@claims.example", to: "me@home.example" };
    expect(stainSwapsOf(req({ detail: { stainSwapped: [sw] } }))).toEqual([sw]);
    for (const bad of [[{ ...sw, to: "not an address" }], [{ ...sw, to: "a@b.example, c@d.example" }], ["x"], Array.from({ length: 9 }, () => sw), "x"]) {
      expect(stainSwapsOf(req({ detail: { stainSwapped: bad } }))).toEqual([]);
    }
    // Own addresses: lower case, once, three at most, from signed-in accounts only.
    const acct = (email: unknown) => ({ id: "a", portalUrl: "p", user: { id: "u", email, name: "n" }, orgs: [] }) as never;
    expect(ownAddressesOf({ accounts: [acct(" Me@Home.example "), acct("me@home.example"), acct(""), acct("b@x.example"), acct("c@x.example"), acct("d@x.example")] }))
      .toEqual(["me@home.example", "b@x.example", "c@x.example"]);
    expect(ownAddressesOf(null)).toEqual([]);
    // Who: a waiting action the person decides, from anyone but Mini's own Agent.
    const pending = { kind: "action", status: "pending", routedTo: "user" } as const;
    expect(swapsOnMiniCard({ ...pending, actor: { kind: "external", agentId: "ag", name: "x" } })).toBe(true);
    expect(swapsOnMiniCard({ ...pending, actor: { kind: "agent", runId: "r", appId: "dev.other.agent" } })).toBe(true);
    expect(swapsOnMiniCard({ ...pending, actor: { kind: "agent", runId: "r", appId: "dev.mini.agent" } })).toBe(false);
    expect(swapsOnMiniCard({ ...pending, routedTo: "org:o", actor: { kind: "external", agentId: "ag", name: "x" } })).toBe(false);
    expect(swapsOnMiniCard({ ...pending, status: "allowed", actor: { kind: "external", agentId: "ag", name: "x" } })).toBe(false);
    // Rows: an address gets the own addresses (one that is already the person's own gets none); an amount gets none; then the
    // swaps; then the count.
    const st = { from: ["h.example"], values: [{ kind: "address" as const, value: "Me@Home.example", at: "to[0]", from: ["h.example"] }, { kind: "address" as const, value: "x@claims.example", at: "to[1]", from: ["h.example"] }, { kind: "amount" as const, value: "GBP 1.00", at: "amount", from: ["h.example"] }], more: 2 };
    const rows = stainValueRows(st, [sw], ["me@home.example", "b@x.example"], true);
    expect(rows.map((r) => [r.kind, "swapTo" in r ? r.swapTo : undefined])).toEqual([
      ["marked", []], ["marked", ["me@home.example", "b@x.example"]], ["marked", []], ["swapped", undefined], ["more", undefined],
    ]);
    expect(rows[3]?.text).toBe("Swapped for me@home.example on this send. Mini still asks you to allow it.");
    expect(stainValueRows(st, [], ["me@home.example"], false).every((r) => r.kind !== "marked" || r.swapTo.length === 0)).toBe(true);
    expect(stainValueRows(undefined, [], [], true)).toEqual([]);
    // A refusal in one plain line.
    expect(swapRefusalText({ detail: { reason: "not_own" } }, () => "x")).toBe("That isn't one of your own signed-in addresses.");
    expect(swapRefusalText(new Error("one\ntwo"), (e) => (e as Error).message)).toBe("one");
  });

  it("names where the text came from and where it would go", () => {
    expect(stainNote({ from: ["docs.example"], to: "mail.example" })).toBe("Has text from docs.example that would be sent to mail.example");
    expect(stainNote({ from: ["a.example", "b.example"] })).toBe("Has text from a.example, b.example that would be sent to another site");
  });

  it("narrows a shell-built card to once, with once primary", () => {
    const c = cardFor(req({ action: "editor.write.v1", task: "t1", detail: { where: "~/p", input: { path: "~/p/a.md" }, stain: { from: ["docs.example"], to: "mail.example" } } }));
    expect(c.flags).toContain("stained");
    expect(c.stain).toEqual({ from: ["docs.example"], to: "mail.example" });
    expect(c.offers.map((o) => [o.id, !!o.primary])).toEqual([["deny", false], ["once", true]]);
  });
});

describe("the host's card (TRUST-HOST.md Part 2, spec 5.2)", () => {
  const DAY = 86_400_000;
  // What card.rs sends for a medium-risk email to one outside address, in a task, with the recipient bound.
  const sendCard: ApprovalCard = {
    v: 1, kind: "send", risk: "medium", riskClass: "send_publish", title: "Send an email to accounts@northwind.example",
    because: { text: "Because you asked: \"send Northwind the over-budget note.\"", by: "you" },
    who: { kind: "agent", name: "Agent" },
    what: { text: "Send 1 email, 86 words", source: "mini" },
    where: { text: "Mail · accounts@northwind.example", sub: "Outside Halden Studio", source: "mini" },
    cost: { text: "Free", source: "mini" },
    undo: { text: "Can't be undone", sub: "It leaves your computer", state: "no", source: "mini" },
    preview: { kind: "text", text: "Subject: Over budget\n\nHi, the Q3 print run is over budget by £240." },
    offers: [
      { id: "deny", decision: "deny", label: "Don't allow" },
      { id: "once", decision: "allow_once", label: "Allow once", primary: true },
      { id: "task", decision: "allow_task_where", label: "Allow for this task, accounts@northwind.example only", bound: "accounts@northwind.example" },
    ],
    flags: ["outside_org"], routedTo: "user", expiresAt: 600_000,
  };
  // What card.rs sends for a low-risk file write in a project folder.
  const writeCard: ApprovalCard = {
    v: 1, kind: "edit", risk: "low", riskClass: "write_local", title: "Edit 3 lines in budget.test.js",
    who: { kind: "agent", name: "Agent" },
    what: { text: "Edit 3 lines in budget.test.js", source: "mini" },
    where: { text: "Files · ~/Projects/mini-docs", source: "mini" },
    cost: { text: "Free", source: "mini" },
    undo: { text: "Rewind restores it", state: "undoable", source: "mini" },
    preview: { kind: "diff", text: "-a\n+b" },
    offers: [
      { id: "deny", decision: "deny", label: "Don't allow" },
      { id: "once", decision: "allow_once", label: "Allow once" },
      { id: "task", decision: "allow_task", label: "Allow for this task", primary: true },
      { id: "always", decision: "allow_always", label: "Always for this…", defaultExpiryMs: 90 * DAY, maxExpiryMs: 90 * DAY },
    ],
    flags: [], routedTo: "user", expiresAt: 600_000,
  };

  it("shows a send card as the host built it", () => {
    const r = req({ action: "mail.send.v1", task: "t1", risk: "medium", detail: { card: sendCard, input: { to: ["accounts@northwind.example"] }, bind: { kind: "recipient", value: "accounts@northwind.example" } } });
    expect(cardFor(r)).toEqual(sendCard);
  });

  it("shows a files write card as the host built it", () => {
    const r = req({ action: "files.write.v1", task: "t1", detail: { card: writeCard, where: "~/Projects/mini-docs", whereKind: "path", input: { path: "~/Projects/mini-docs/budget.test.js" } } });
    expect(cardFor(r)).toEqual(writeCard);
  });

  it("only narrows: a raised request risk, a stain, a bare task yes on a bound cell, an Always past the risk's longest", () => {
    const high = cardFor(req({ risk: "high", detail: { card: writeCard } }));
    expect(high.risk).toBe("high");
    expect(high.offers.map((o) => [o.id, !!o.primary])).toEqual([["deny", false], ["once", true]]);
    const stained = cardFor(req({ detail: { card: writeCard, stain: { from: ["docs.example"] } } }));
    expect(stained.flags).toContain("stained");
    expect(stained.offers.map((o) => o.id)).toEqual(["deny", "once"]);
    const flagged = cardFor(req({ detail: { card: { ...writeCard, flags: ["stained"] } } }));
    expect(flagged.offers.map((o) => o.id)).toEqual(["deny", "once"]);
    const bare = cardFor(req({ risk: "medium", detail: { card: { ...sendCard, offers: [...sendCard.offers.slice(0, 2), { id: "task", decision: "allow_task", label: "Allow for this task" }] } } }));
    expect(bare.offers.map((o) => o.id)).toEqual(["deny", "once"]);
    const long = cardFor(req({ detail: { card: { ...writeCard, risk: "medium", offers: [...writeCard.offers.slice(0, 2), { ...writeCard.offers[3] }] } } }));
    expect(long.offers.find((o) => o.id === "always")).toMatchObject({ maxExpiryMs: 30 * DAY, defaultExpiryMs: 30 * DAY });
    const odd = cardFor(req({ detail: { card: { ...writeCard, offers: [{ id: "deny", decision: "allow_always", label: "Don't allow", primary: true }, writeCard.offers[1]] } } }));
    expect(odd.offers.map((o) => [o.id, o.decision, !!o.primary])).toEqual([["deny", "deny", false], ["once", "allow_once", true]]);
  });

  it("falls back on a row with no card, or a card of a shape it does not know", () => {
    expect(cardFor(req({ action: "mail.send.v1", detail: { input: { to: "a@b.example" } } })).where.text).toBe("Mail · a@b.example");
    expect(cardFor(req({ action: "weather.forecast.v1", detail: { card: { ...writeCard, v: 2 } } })).kind).toBe("other");
    expect(cardFor(req({ action: "weather.forecast.v1", detail: { card: { ...writeCard, risk: "extreme" } } })).kind).toBe("other");
  });
});

describe("the Where chip (spec 5.9)", () => {
  it("offers the exact folder and its parents, never the root or home", () => {
    expect(placeChoices("~/Projects/mini-docs/src", false)).toEqual(["~/Projects/mini-docs/src", "~/Projects/mini-docs", "~/Projects"]);
    expect(placeChoices("/Users/v/Projects/a", false)).toEqual(["/Users/v/Projects/a", "/Users/v/Projects", "/Users/v"]);
    expect(placeChoices("~/a/b/c/d/e/f", false)).toHaveLength(4);
    expect(placeChoices("~/p/../q", false)).toEqual(["~/p/../q"]);
    expect(placeChoices("~", false)).toEqual(["~"]);
  });

  it("offers the exact site and parent domains with a dot, never a bare top-level name", () => {
    expect(placeChoices("mail.northwind.example", true)).toEqual(["mail.northwind.example", "northwind.example"]);
    expect(placeChoices("northwind.example", true)).toEqual(["northwind.example"]);
    expect(placeChoices("shop.example.co.uk", true)).toEqual(["shop.example.co.uk", "example.co.uk"]);
    expect(placeChoices("10.0.0.1", true)).toEqual(["10.0.0.1"]);
    expect(placeChoices("*", true)).toEqual([]);
    expect(placeChoices("*.example", true)).toEqual(["*.example"]);
  });

  it("reads whether the place is a site the way the host does", () => {
    expect(placeIsSite(req({ detail: { where: "a.example", whereKind: "site" } }))).toBe(true);
    expect(placeIsSite(req({ detail: { where: "~/p", whereKind: "path" } }))).toBe(false);
    expect(placeIsSite(req({ detail: { where: "a.example" } }))).toBe(true);
    expect(placeIsSite(req({ detail: { where: "/tmp/x" } }))).toBe(false);
  });

  it("sends a parent as whereValue, and the exact place as where: site", () => {
    const o = offersFor("edit", "low", {}).find((x) => x.id === "always")!;
    expect(alwaysLimits(o, 30 * 86_400_000, true, "~/Projects")).toEqual({ expiresInMs: 30 * 86_400_000, whereValue: "~/Projects" });
    expect(alwaysLimits(o, 30 * 86_400_000, true)).toEqual({ expiresInMs: 30 * 86_400_000, where: "site" });
  });
});

describe("copy helpers", () => {
  it("keeps the end of a path or address", () => {
    const s = middleEllipsis("~/Projects/very/long/folder/name/that/goes/on/budget.test.js", 40);
    expect(s.length).toBe(40);
    expect(s.endsWith("budget.test.js")).toBe(true);
  });
  it("cuts between words, and never past the length", () => {
    const s = middleEllipsis("Move the shared workspace Quarterly planning into a folder with everything older than May", 60);
    expect(s).toBe("Move the shared…with everything older than May");
    expect(middleEllipsis("a".repeat(80), 60).length).toBe(60);
    expect(middleEllipsis("/Users/me/Documents/billing/cards/•••• 4242/statement.pdf", 40)).toContain("•••• 4242"); // hidden numbers keep their dots
    for (let max = 8; max < 88; max++) expect(middleEllipsis("Move the shared workspace Quarterly planning into a folder with everything older than May", max).length).toBeLessThanOrEqual(max);
  });
  it("shows control characters", () => {
    expect(visibleControls("a\x1b[2Jb")).toBe("a␛[2Jb");
  });
});

describe("a character that turns the text around it", () => {
  const TURN = "\u202e", ANY = /[\u202a-\u202e\u2066-\u2069]/;
  const texts = (v: unknown): string => JSON.stringify(v);

  it("shows as a mark in every line of a card that Mini builds, so that a file or a command reads as what it is", () => {
    const run = cardFor(req({ kind: "action", action: "terminal.run.v1", summary: `Run ${TURN}a thing`, detail: { seen: { command: `cp report${TURN}fdp.sh ~/`, cwd: `~/a\u2066b` } } }));
    const del = cardFor(req({ action: "files.delete.v1", summary: `Delete invoice${TURN}fdp.exe`, detail: { seen: { path: `/work/invoice${TURN}fdp.exe` } } }));
    for (const c of [run, del]) { expect(texts(c)).not.toMatch(ANY); expect(c.title).toContain("\ufffd"); }
  });

  it("shows as a mark on a card that the host built, and what is decided stays as it was", () => {
    const cell = (text: string) => ({ text, source: "mini" });
    const card = {
      v: 1, kind: "send", risk: "medium", title: `Send to ${TURN}gro.elpmaxe@a`, who: { kind: "agent", name: "Mini" },
      what: { ...cell(`Send${TURN}`), sub: `one${TURN}` }, where: cell(`Mail · ${TURN}gro.elpmaxe@a`), cost: cell("Free"), undo: { ...cell("Can't be undone"), state: "no" },
      because: { by: "agent", text: `Because${TURN}` }, facts: [{ title: `Now${TURN}`, lines: [`a${TURN}b`] }], preview: { kind: "command", text: `rm ${TURN}x` },
      offers: [{ id: "deny", label: "Don't allow", decision: "deny" }, { id: "once", label: "Allow once", decision: "allow_once" }], flags: [], routedTo: "user", expiresAt: 1,
    };
    const r = req({ detail: { card } }), shown = cardFor(r);
    expect(texts(shown)).not.toMatch(ANY);
    expect(shown.where.text).toBe("Mail · \ufffdgro.elpmaxe@a");
    expect(shown.offers.map((o) => o.decision)).toEqual(["deny", "allow_once"]);
    expect(texts(r)).toContain(TURN);
  });

  it("shows as a mark in the details, the notice and a question, and leaves words written from right to left alone", () => {
    expect(texts(detailMasked({ input: { to: [`x${TURN}y`] } }))).not.toMatch(ANY);
    expect(summaryShown(`Open ${TURN}x`)).toBe("Open \ufffdx");
    expect(questionShown({ prompt: `Is ${TURN}x`, choices: [{ id: "a", label: `y${TURN}` }], allowText: false }).prompt).toBe("Is \ufffdx");
    expect(cardFor(req({ summary: "שלום \u200fעולם" })).title).toBe("שלום \u200fעולם");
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

  it("reads a harness line with the agent's own name (TRUST-HOST.md Part 3)", () => {
    const l = lineFromHost(host({
      id: "harness:ag1:1", ref: { store: "harness", id: "ag1:1" }, source: "harness", who: { kind: "harness", name: "Claude Code", harness: "claude" },
      action: "editor.write.v1", where: "~/Projects/mini-docs", whereLabel: "~/Projects/mini-docs", scope: { kind: "session", label: "This conversation" },
      expiresAt: null, endsWith: "session", revocable: "end-session",
    }), 0);
    expect(l).toMatchObject({ source: "harness", who: { kind: "harness", name: "Claude Code", harness: "claude" }, expiresAt: null, status: "active", revocable: "end-session" });
    expect(l.sentence).toBe("Let Claude Code edit (editor.write) in ~/Projects/mini-docs");
    expect(lineFromHost(host({ who: { kind: "harness", name: "" } }), 0).sentence).toBe("Let the agent do anything in Notes");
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

describe("a refused decision (TRUST-HOST.md Decide, Part 2)", () => {
  const refusal = (reason: string) => ({ code: "invalid_input", message: "x", detail: { reason } });
  const card = (kind: ActionKind, risk: Risk, o: OfferOpts = {}): ApprovalCard => ({ ...cardFromLegacy(req({ risk })), kind, risk, offers: offersFor(kind, risk, { bound: "~/Projects", ...o }) });

  it("knows the host's reasons and nothing else", () => {
    expect(decideRefusal(refusal("blocked"))?.keep).toEqual(["deny"]);
    expect(decideRefusal(refusal("stained"))?.keep).toEqual(["deny", "once"]);
    expect(decideRefusal(refusal("lasting_needs_ledger"))?.text).toMatch(/added in Settings/);
    // The surface refusals (TRUST-HOST "Surfaces"): from the menu bar, island, phone or Dashboard only once or not at all.
    expect(decideRefusal(refusal("once_only_here"))).toMatchObject({ keep: ["deny", "once"], text: "From here this can be allowed once or not at all. A longer yes is made in Mini's main window." });
    expect(decideRefusal(refusal("needs_full_card"))).toMatchObject({ keep: ["deny"], text: "Open this in Mini to see what it does before you allow it." });
    expect(decideRefusal(refusal("toString"))).toBeUndefined();
    expect(decideRefusal(refusal("something_new"))).toBeUndefined();
    expect(decideRefusal(new Error("x"))).toBeUndefined();
    expect(decideRefusal(null)).toBeUndefined();
  });

  it("leaves only Don't allow on a blocked card, with nothing primary", () => {
    const c = narrowForRefusal(card("edit", "low"), decideRefusal(refusal("blocked")));
    expect(c.offers.map((o) => o.id)).toEqual(["deny"]);
    expect(c.offers.some((o) => o.primary)).toBe(false);
  });

  it("leaves Allow once and Don't allow on a stained request, Allow once primary", () => {
    const before = card("edit", "low");
    expect(before.offers.map((o) => o.id)).toEqual(["deny", "once", "task", "always"]);
    const c = narrowForRefusal(before, decideRefusal(refusal("stained")));
    expect(c.offers.map((o) => o.id)).toEqual(["deny", "once"]);
    expect(c.offers.find((o) => o.primary)?.id).toBe("once");
  });

  it("drops only Always when a lasting yes is made in the ledger", () => {
    const c = narrowForRefusal(card("edit", "low"), decideRefusal(refusal("lasting_needs_ledger")));
    expect(c.offers.map((o) => o.id)).toEqual(["deny", "once", "task"]);
    expect(c.offers.find((o) => o.primary)?.id).toBe("task");
  });

  it("drops the task yes when the host won't give one, and keeps every offer for a wrong place", () => {
    for (const r of ["task_yes_not_offered", "task_yes_needs_place", "no_place_to_bind"]) {
      expect(narrowForRefusal(card("edit", "low"), decideRefusal(refusal(r))).offers.map((o) => o.id)).not.toContain("task");
    }
    expect(narrowForRefusal(card("edit", "low"), decideRefusal(refusal("where_not_a_parent"))).offers.map((o) => o.id)).toEqual(["deny", "once", "task", "always"]);
  });

  it("never narrows away Don't allow, and changes nothing without a refusal", () => {
    const c = card("edit", "low");
    expect(narrowForRefusal(c, undefined)).toBe(c);
    const noDeny = { ...c, offers: c.offers.filter((o) => o.id !== "deny") };
    expect(narrowForRefusal(noDeny, decideRefusal(refusal("stained"))).offers.map((o) => o.id)).toEqual(["deny", "once"]);
  });
});

describe("guests (TRUST-HOST.md Part 5, spec 5.6 External agent enters a pane)", () => {
  const guest = { kind: "external" as const, agentId: "ag_1", name: "Claude Code" };

  it("asks to connect with Connect and Don't connect only, and says a guest lists apps until each pane is allowed", () => {
    const c = cardFor(req({ kind: "agent_connect", actor: guest, summary: "Claude Code wants to connect to Mini", risk: "medium", task: "t1" }));
    expect(c.kind).toBe("connect");
    expect(c.what.text).toBe("Connect Claude Code as a guest");
    expect(c.where.text).toBe("Mini · lists apps only until you allow each pane");
    expect(c.undo.text).toBe("Revoke any time");
    expect(c.offers.map((o) => [o.id, o.label])).toEqual([["deny", "Don't connect"], ["once", "Connect"]]);
  });

  it("builds a guest's card over MCP: what it would do in which pane, and the pane scope an Always makes", () => {
    const c = cardFor(req({ actor: guest, via: "mcp", task: "mcp_s1", action: "notes.update.v1", summary: "Update a note", detail: { appName: "Notes", sessionStartedAt: 1000 } }));
    expect(c.kind).toBe("guest");
    expect(c.what.text).toBe("Let Claude Code edit in Notes");
    expect(c.guest).toEqual({ agentId: "ag_1", pane: "Notes", pattern: "notes.*", verb: "edit", session: "mcp_s1", sessionStartedAt: 1000 });
    expect(guestBadge(c)).toBe("Guest · Claude Code · via MCP");
    expect(guestWaiting(c)).toBe("Claude Code is waiting");
    const read = cardFor(req({ actor: guest, via: "mcp", action: "notes.list.v1", detail: { appName: "Notes" } }));
    expect(read.what.text).toBe("Let Claude Code read in Notes");
  });

  it("gives Mini's own agent no Guest badge and no waiting line", () => {
    const c = cardFor(req({ action: "notes.update.v1" }));
    expect(guestBadge(c)).toBeUndefined();
    expect(guestWaiting(c)).toBeUndefined();
    expect(c.guest).toBeUndefined();
  });

  it("never offers a guest a lasting yes at high risk", () => {
    expect(offersFor("guest", "high").map((o) => o.id)).toEqual(["deny", "once"]);
  });

  it("says a pane scope and a connection in one sentence each", () => {
    expect(sentenceFor({ decision: "allow", who: "Claude Code", kind: "guest", action: "notes.*", whereLabel: "Anywhere" })).toBe("Let Claude Code edit in Notes");
    // One made app or one connected tool, by its own name.
    expect(sentenceFor({ decision: "allow", who: "Claude Code", kind: "guest", action: "local.crm.*", whereLabel: "Anywhere" })).toBe("Let Claude Code edit in Crm");
    expect(sentenceFor({ decision: "allow", who: "Claude Code", kind: "guest", action: "mcp.github.*", whereLabel: "Anywhere" })).toBe("Let Claude Code edit in Github");
    expect(sentenceFor({ decision: "allow", who: "Claude Code", kind: "connect", action: "connect", whereLabel: "Mini" })).toBe("Let Claude Code connect as a guest");
    // a guest's single action keeps the usual words
    expect(sentenceFor({ decision: "allow", who: "Claude Code", kind: "guest", action: "notes.create.v1", whereLabel: "Anywhere" })).toBe("Let Claude Code work (notes.create)");
  });

  it("counts down the wait in minutes and seconds, then hours", () => {
    expect(waitLeft(300_000, 0)).toBe("5:00 left");
    expect(waitLeft(65_000, 0)).toBe("1:05 left");
    expect(waitLeft(2 * 3_600_000 + 5 * 60_000, 0)).toBe("2 h 5 min left");
    expect(waitLeft(0, 1)).toBe("Ended");
  });
});

describe("one own-network address, or one saved key to one server (net.fetch)", () => {
  const cell = (text: string) => ({ text, source: "mini" });
  const ask = (capability: string, kind: "credential" | "capability", offers: unknown[]): ApprovalRequest => req({
    kind, capability, action: `cap:${capability}`, risk: "high", actor: { kind: "app", appId: "dev.mini.testing" },
    detail: {
      appName: "Tests", where: "api.stripe.com", whereKind: "address",
      card: {
        v: 1, kind: kind === "credential" ? "credential" : "other", risk: "high", title: "t", who: { kind: "app", name: "Tests" }, what: cell("Send"), where: cell("api.stripe.com"),
        cost: cell("Free"), undo: { ...cell("Can't be undone"), state: "no" }, offers, flags: [], routedTo: "user", expiresAt: 1,
      },
    },
  });
  const offers = [
    { id: "deny", decision: "deny", label: "Don't allow" }, { id: "once", decision: "allow_once", label: "Allow once", primary: true },
    { id: "always", decision: "allow_always", label: "Always allow" },
  ];

  it("keeps the host's Always, though a saved key is high risk", () => {
    const r = ask("vault.send", "credential", offers);
    expect(isNetAsk(r)).toBe(true);
    expect(cardFor(r).offers.map((o) => o.id)).toEqual(["deny", "once", "always"]);
    // The same card on any other vault call is narrowed as ever, and a stained one is only ever once.
    expect(cardFor({ ...r, capability: "vault", action: "cap:vault.fill" }).offers.map((o) => o.id)).toEqual(["deny", "once"]);
    expect(isNetAsk({ capability: "vault.send", action: "cap:vault.fill" })).toBe(false);
  });

  it("keeps the host's Always for a change one app makes in another, and says it in the record", () => {
    const r = ask("apps.records.change", "capability", offers);
    expect(isNetAsk(r)).toBe(true);
    expect(isNetAsk({ capability: "apps.records.change", action: "local.crm.clients.add.v1" })).toBe(false);
    const line = { decision: "allow" as const, who: "Invoices", kind: "other" as const, action: "cap:apps.records.change" };
    expect(sentenceFor({ ...line, whereLabel: "CRM (“Clients”)" })).toBe("Let Invoices change “Clients” in CRM");
    expect(sentenceFor({ ...line, decision: "deny", whereLabel: "Anywhere" })).toMatch(/Invoices .*change what another app keeps/);
  });

  it("shows the full card where the lasting yes leads, and not Allow once in place", () => {
    const card = (always: boolean) => ({ ...cardFor(ask("net.fetch.local", "capability", offers)), risk: "medium" as const, offers: offers.map((o) => ({ id: o.id, decision: o.decision, label: o.label, ...(o.id === (always ? "always" : "once") ? { primary: true } : {}) })) }) as ReturnType<typeof cardFor>;
    expect([inPlace(card(true)), inPlace(card(false))]).toEqual([false, true]);
  });

  it("says what a lasting yes covers, in words", () => {
    const line = (action: string, whereLabel: string, decision: "allow" | "deny" = "allow") => sentenceFor({ decision, who: "Tests", kind: "credential", action, whereLabel });
    expect(line("cap:vault.send", "api.stripe.com (“Stripe test”)")).toBe("Let Tests send your saved “Stripe test” to api.stripe.com");
    expect(line("cap:vault.send", "api.stripe.com")).toBe("Let Tests send a saved key or password to api.stripe.com");
    expect(line("cap:net.fetch.local", "10.0.0.5:8080")).toBe("Let Tests reach 10.0.0.5:8080 on your own network");
    expect(line("cap:vault.send", "Anywhere", "deny")).toBe("Never let Tests send a saved key or password");
  });
});
