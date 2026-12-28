// The one table of what each capability means to a person (sdk/types/capabilities.ts), shared by the shell and Builder.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CAPABILITY_IDS, CAPABILITY_REACH, actionApps, actionInApp, actionsInWords, capabilityInfo, capabilitySummary, constraintsOf, wideHost } from "@mini/types";

const rust = readFileSync(new URL("../../../crates/mini-contract/src/lib.rs", import.meta.url), "utf8");
const NOT_RECOGNISED = "Not recognised by this version of Mini, so it cannot say what this reaches";

describe("the capability list", () => {
  it("is the host's list, in the host's order", () => {
    const block = /pub const CAPABILITIES: &\[&str\] = &\[([\s\S]*?)\];/.exec(rust)?.[1] ?? "";
    expect([...CAPABILITY_IDS]).toEqual([...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]));
  });
  it("has no id twice", () => {
    expect(new Set(CAPABILITY_IDS).size).toBe(CAPABILITY_IDS.length);
  });
});

describe("a whole ending in net.fetch hosts", () => {
  it("is told apart from one site's subdomains, as the host does", () => {
    const { cases } = JSON.parse(readFileSync(new URL("../contract/host-range.cases.json", import.meta.url), "utf8")) as { cases: { host: string; wide: string | null }[] };
    for (const c of cases) expect(wideHost(c.host) ?? null, c.host).toBe(c.wide);
  });
  it("is marked sensitive and said in words, and never folded away", () => {
    expect(capabilityInfo("net.fetch", { hosts: ["*.com"] })).toMatchObject({ sentence: "Send and receive data with any website ending in .com", sensitive: true });
    expect(capabilityInfo("net.fetch", { hosts: ["a.com", "b.com", "c.com", "d.com", "*.co.uk"] }))
      .toMatchObject({ sentence: "Send and receive data with any website ending in .co.uk, a.com, b.com and 2 more", sensitive: true });
    expect(capabilityInfo("net.fetch", { hosts: ["*.com", "*"] }).sentence).toBe("Send and receive data with any website");
    expect(capabilityInfo("net.fetch", { hosts: ["*.example.com"] })).toMatchObject({ sentence: "Send and receive data with *.example.com", sensitive: false });
  });
});

describe("capabilityInfo", () => {
  it("has its own words for every id the platform knows", () => {
    const seen = new Set<string>();
    for (const id of CAPABILITY_IDS) {
      const info = capabilityInfo(id);
      expect(info.id).toBe(id);
      expect(info.sentence, id).not.toContain(NOT_RECOGNISED);
      expect(info.title, id).not.toBe(id);
      expect(seen.has(`${info.title}|${info.sentence}`), `${id} repeats another id's words`).toBe(false);
      seen.add(`${info.title}|${info.sentence}`);
    }
  });
  it("lights the careful ones and not the ordinary ones", () => {
    for (const id of ["host.pty", "host.process", "host.service", "vault", "portal.api", "activity.read", "browser.data", "device.microphone", "collab.messages", "storage.person", "channels.send", "skills.write", "net.listen"]) {
      expect(capabilityInfo(id).sensitive, id).toBe(true);
    }
    for (const id of ["storage.kv", "storage.docs", "notify", "schedule", "model", "condense", "shell.sidebar", "shell.launcher", "shell.settings", "host.metrics", "channels.read"]) {
      expect(capabilityInfo(id).sensitive, id).toBe(false);
    }
  });
  it("reads host.service as sensitive, naming the programs when it has them", () => {
    expect(capabilityInfo("host.service")).toMatchObject({ title: "Helper program", sensitive: true });
    expect(capabilityInfo("host.service", { commands: ["a", "b"] }).sentence).toBe("Keep a helper program running on this computer while you use it: a, b");
  });
  it("names the only actions of other apps a narrowed actions.invoke may call, as the host's review does", () => {
    expect(capabilityInfo("actions.invoke").sentence).toBe("Use actions that other apps offer");
    expect(capabilityInfo("actions.invoke", { actions: ["*.kept.list.v1", "*.kept.about.v1"] } as never).sentence).toBe("Use only these actions of other apps: any app that has it (kept list, kept about)");
    const actions = ["spending.add.v1", "spending.linked.update.v1", "agent.ask.v1", "keepintouch.people.list.v1"];
    const actionNames = { "spending.add.v1": { app: "Spending", title: "Add an entry" }, "agent.ask.v1": { app: "Agent", title: "AI answers a question" }, "keepintouch.people.list.v1": { app: "Keep in touch", title: "List people" } };
    expect(capabilityInfo("actions.invoke", { actions, actionNames } as never).sentence)
      .toBe("Use only these actions of other apps: Spending (add an entry, linked update), Agent (AI answers a question) and Keep in touch (list people)");
    // Nobody can name them: still words, never an id.
    expect(actionsInWords(actions)).toBe("Spending (add, linked update), Agent (ask) and Keepintouch (people list)");
    expect(actionApps(actions, actionNames)).toBe("Spending, Agent and Keep in touch");
    expect(actionApps(["*.kept.list.v1", ...actions], actionNames)).toBe("Spending, Agent, Keep in touch and other apps");
    expect(["Add a client to Client book", "Bring many clients into Client book", "Change a client shared in Client book", "Open Client book"].map((title) => actionInApp({ app: "Client book", title })))
      .toEqual(["add a client", "bring many clients into it", "change a client shared there", "open Client book"]);
    expect(actionsInWords(["a.one.v1", "a.two.v1", "a.three.v1", "a.four.v1", "a.five.v1"])).toBe("A (one, two, three, four and 1 more)");
  });
  it("shows an id it does not recognise as sensitive, with the reason when there is one", () => {
    expect(capabilityInfo("future.thing")).toEqual({ id: "future.thing", title: "future.thing", sentence: NOT_RECOGNISED, sensitive: true });
    expect(capabilityInfo("future.thing", { reason: "to sync" }).sentence).toBe(`${NOT_RECOGNISED}. The app says: to sync`);
    for (const odd of ["", "storage.*", "host.fs.read", " host.fs", "HOST.FS", "__proto__", "toString"]) {
      const info = capabilityInfo(odd);
      expect(info, JSON.stringify(odd)).toMatchObject({ id: odd, sensitive: true });
      expect(info.sentence).toContain(NOT_RECOGNISED);
    }
  });
  it("describes the network and files from the request", () => {
    expect(capabilityInfo("net.fetch", { hosts: [] })).toMatchObject({ sentence: "Send and receive data over the internet", sensitive: true });
    expect(capabilityInfo("net.fetch", { hosts: ["*"], askLocal: true }).sentence).toBe("Send and receive data with any website and, if you say yes each time, addresses on your own network");
    expect(capabilityInfo("vault.send", { constraints: { itemId: "i", item: "Stripe test", origin: "https://api.stripe.com:443" } }).sentence).toBe("Send “Stripe test” to api.stripe.com. It is never shown to the app");
    expect(capabilityInfo("vault.send", { constraints: { origin: "http://10.0.0.5:8080" } }).sentence).toBe("Send a saved key or password to http://10.0.0.5:8080. It is never shown to the app");
    expect(capabilityInfo("net.fetch.local", { constraints: { at: "10.0.0.5:8080" } }).sentence).toBe("Reach 10.0.0.5:8080 on your own network");
    expect(capabilityInfo("net.fetch", { hosts: ["*"] })).toMatchObject({ sentence: "Send and receive data with any website", sensitive: true });
    expect(capabilityInfo("net.fetch", { hosts: ["a.com", "b.com", "c.com", "d.com", "e.com"] }).sentence).toBe("Send and receive data with a.com, b.com, c.com and 2 more");
    expect(capabilityInfo("host.fs", { roots: ["/work"], mode: "rw" })).toMatchObject({ title: "Files (read and change)", sensitive: true });
    expect(capabilityInfo("host.fs").sentence).toBe("Read files in folders you pick");
  });
  it("does not throw on odd constraints", () => {
    const odd: Record<string, unknown> = { hosts: "a.com", roots: null, commands: 7, fields: { cpu: 1 }, mode: 5, constraints: "x" };
    for (const id of [...CAPABILITY_IDS, "", "nope"]) expect(() => capabilityInfo(id, odd)).not.toThrow();
    expect(() => capabilityInfo("net.fetch", { hosts: ["a.com", "a.com"] })).not.toThrow();
  });
});

describe("constraintsOf", () => {
  it("drops the id and the reason", () => {
    expect(constraintsOf({ id: "net.fetch", reason: "r", hosts: ["a.com"] })).toEqual({ hosts: ["a.com"] });
  });
});

describe("capabilitySummary", () => {
  it("says what an app asks to use and only what it does not ask for", () => {
    expect(capabilitySummary([{ id: "host.fs", reason: "r", mode: "r" }, { id: "notify", reason: "r" }]))
      .toBe("Asks to use files (read), notifications. It does not ask for network access, a terminal or programs.");
  });
  it("does not rule out the network for an app that fetches, asks a model or runs a program", () => {
    expect(capabilitySummary([{ id: "net.fetch", reason: "r", hosts: ["a.com"] }])).toBe("Asks to use network. It does not ask for a terminal or programs.");
    expect(capabilitySummary([{ id: "model", reason: "r" }])).not.toMatch(/does not ask for .*network access/i);
    const pty = capabilitySummary([{ id: "host.pty", reason: "r" }]);
    expect(pty).not.toMatch(/does not ask for .*a terminal/i);
    expect(pty).not.toMatch(/does not ask for .*network access/i);
  });
  it("does not say 'no programs' for anything that can lead to one", () => {
    const programs = (r: object) => capabilitySummary([r as { id: string }]);
    for (const id of ["host.pty", "host.process", "host.service", "host.git", "actions.invoke"]) {
      expect(programs({ id, reason: "r" }), id).not.toMatch(/does not ask for .*a terminal/i);
    }
    expect(programs({ id: "host.fs", reason: "r", mode: "rw" })).not.toMatch(/does not ask for .*a terminal/i);
    expect(programs({ id: "host.fs", reason: "r", mode: "r" })).toMatch(/does not ask for .*a terminal or programs/i);
    expect(programs({ id: "storage.kv", reason: "r" })).toMatch(/does not ask for .*a terminal or programs/i);
  });
  it("does not rule out the network for git that may fetch and push", () => {
    expect(capabilitySummary([{ id: "host.git", reason: "r", mode: "rw" }])).toBe("Asks to use git (read and change).");
    expect(capabilitySummary([{ id: "host.git", reason: "r", mode: "r" }])).toBe("Asks to use git (read). It does not ask for network access.");
  });
  it("classifies every id the platform knows, and reads as a sentence", () => {
    expect(Object.keys(CAPABILITY_REACH).sort()).toEqual([...CAPABILITY_IDS].sort());
    for (const id of CAPABILITY_IDS) expect(capabilitySummary([{ id, reason: "r" }]), id).toMatch(/^Asks to use [a-zA-Z]/);
    expect(capabilitySummary([{ id: "model", reason: "r" }])).toMatch(/^Asks to use AI models\./);
    expect(capabilitySummary([{ id: "storage.person", reason: "r" }])).toMatch(/^Asks to use your own data, across workspaces\./);
    // A title is never left capitalised in the middle of the sentence.
    for (const id of CAPABILITY_IDS) expect(capabilitySummary([{ id, reason: "r" }]), id).not.toMatch(/^Asks to use (Its|Your|This|Other|Run|Web|Team|Helper|Connected|Messages|Shorten|Speech|Activity|Browser)/);
  });
  it("makes no claim for an id this version does not know", () => {
    const s = capabilitySummary([{ id: "host.fs", reason: "r" }, { id: "future.thing", reason: "r" }]);
    expect(s).toBe("Asks to use files (read), future.thing.");
  });
  it("claims only what the app asked for, never an outright 'no network'", () => {
    for (const r of [[{ id: "storage.kv", reason: "r" }], [{ id: "host.fs", reason: "r", mode: "rw" }], [{ id: "notify", reason: "r" }]]) {
      const text = capabilitySummary(r);
      expect(text).not.toMatch(/(^|\. )No (network|terminal)/);
      expect(text).toMatch(/It does not ask for /);
    }
  });
  it("says so when it asks for nothing, and names each title once", () => {
    expect(capabilitySummary([])).toBe("It asks for no permissions.");
    expect(capabilitySummary([{ id: "storage.kv", reason: "a" }, { id: "storage.kv", reason: "b" }])).toBe("Asks to use its own storage. It does not ask for network access, a terminal or programs.");
  });
});
