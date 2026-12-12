// The one table of what each capability means to a person (sdk/types/capabilities.ts), shared by the shell and Builder.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CAPABILITY_IDS, CAPABILITY_REACH, capabilityInfo, capabilitySummary, constraintsOf, isWideHostPattern } from "@mini/types";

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
    for (const id of ["host.pty", "host.process", "host.service", "vault", "portal.api", "activity.read", "browser.data", "device.microphone", "collab.messages", "storage.person", "channels.send", "skills.write"]) {
      expect(capabilityInfo(id).sensitive, id).toBe(true);
    }
    for (const id of ["storage.kv", "storage.docs", "notify", "schedule", "model", "condense", "shell.sidebar", "host.metrics", "channels.read"]) {
      expect(capabilityInfo(id).sensitive, id).toBe(false);
    }
  });
  it("reads host.service as sensitive, naming the programs when it has them", () => {
    expect(capabilityInfo("host.service")).toMatchObject({ title: "Helper program", sensitive: true });
    expect(capabilityInfo("host.service", { commands: ["a", "b"] }).sentence).toBe("Keep a helper program running on this computer while you use it: a, b");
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
    expect(capabilityInfo("net.fetch", { hosts: [] })).toMatchObject({ sentence: "Asks for the network but names no websites, so it reaches nothing", sensitive: true });
    expect(capabilityInfo("net.fetch", { hosts: ["*"] })).toMatchObject({ sentence: "Send and receive data with any website", sensitive: true });
    expect(capabilityInfo("net.fetch", { hosts: ["a.com", "b.com", "c.com", "d.com", "e.com"] }).sentence).toBe("Send and receive data with a.com, b.com, c.com and 2 more");
    expect(capabilityInfo("host.fs", { roots: ["/work"], mode: "rw" })).toMatchObject({ title: "Files (read and change)", sensitive: true });
    expect(capabilityInfo("host.fs").sentence).toBe("Read files in folders you pick");
  });
  it("says a network request with no websites reaches nothing, as the provider refuses every request then", () => {
    for (const c of [{}, { hosts: [] }, { hosts: null as unknown as string[] }]) {
      const info = capabilityInfo("net.fetch", c);
      expect(info.sentence).toBe("Asks for the network but names no websites, so it reaches nothing");
      expect(info.sentence).not.toMatch(/over the internet|any website/);
      expect(info.sensitive).toBe(true);
    }
  });
  it("lights a host list that is wide the way the provider reads it", () => {
    for (const h of ["*", " * ", "*.*", "*.com", " *.COM ", "*.com:443", "*.co.uk", "*.com.au", "*:443", "a*.com", "*.", "", "*.a.*", "*..com"]) expect(isWideHostPattern(h), JSON.stringify(h)).toBe(true);
    for (const h of ["a.com", "*.a.com", "*.example.co.uk", "api.example.com:8443", " *.Example.com ", "localhost", "[::1]:8080", "com"]) expect(isWideHostPattern(h), JSON.stringify(h)).toBe(false);
    expect(capabilityInfo("net.fetch", { hosts: [" * "] })).toMatchObject({ sentence: "Send and receive data with any website", sensitive: true });
    expect(capabilityInfo("net.fetch", { hosts: ["a.com", "*.com"] })).toMatchObject({ sentence: "Send and receive data with a wide range of websites: a.com, *.com", sensitive: true });
    expect(capabilityInfo("net.fetch", { hosts: ["*.co.uk"] }).sensitive).toBe(true);
    expect(capabilityInfo("net.fetch", { hosts: ["*.example.com"] })).toMatchObject({ sentence: "Send and receive data with *.example.com", sensitive: false });
  });
  it("says git with write access can push, and that read-only git cannot", () => {
    expect(capabilityInfo("host.git", { roots: ["/work"], mode: "rw" })).toEqual({ id: "host.git", title: "Git (read, change and push)", sentence: "See and change (stage, commit, worktrees) git repositories in /work, and push them to their remote", sensitive: true });
    expect(capabilityInfo("host.git", { roots: ["/work"], mode: "r" })).toEqual({ id: "host.git", title: "Git (read)", sentence: "See (status, diffs, history) git repositories in /work", sensitive: false });
  });
  it("says when an app may act as your agent, and when it may clear Mini's caches", () => {
    expect(capabilityInfo("actions.invoke")).toMatchObject({ title: "Other apps", sentence: "Use actions that other apps offer", sensitive: false });
    expect(capabilityInfo("actions.invoke", { as: "agent" })).toMatchObject({ title: "Act as your agent", sensitive: true });
    expect(capabilityInfo("actions.invoke", { as: "agent" }).sentence).toMatch(/^Can act as your agent/);
    expect(capabilityInfo("actions.invoke", { constraints: { as: "agent" } }).sensitive).toBe(true);
    expect(capabilityInfo("host.metrics")).toMatchObject({ sensitive: false });
    expect(capabilityInfo("host.metrics").sentence).not.toMatch(/clear/);
    expect(capabilityInfo("host.metrics", { manage: true })).toMatchObject({ sensitive: true });
    expect(capabilityInfo("host.metrics", { manage: true }).sentence).toMatch(/open the folders of its caches and clear the ones it can rebuild$/);
    expect(capabilityInfo("host.metrics", { manage: "yes" as unknown as boolean }).sensitive).toBe(false);
  });
  it("says 'this computer', never a kind of computer", () => {
    for (const id of CAPABILITY_IDS) {
      for (const c of [{}, { mode: "rw", roots: ["/w"], hosts: ["a.com"], commands: ["x"], fields: ["cpu", "procs"], apps: ["a.b"], as: "agent", manage: true }]) {
        const info = capabilityInfo(id, c);
        expect(`${info.title} ${info.sentence}`, id).not.toMatch(/\b(Mac|macOS|Windows|Linux|PC)\b/);
      }
    }
    expect(capabilityInfo("storage.kv").sentence).toBe("Keep its own data on this computer");
    expect(capabilityInfo("host.pty").sentence).toBe("Open terminal sessions on this computer");
    expect(capabilityInfo("host.process", { commands: ["git"] }).sentence).toBe("Run programs on this computer: git");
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
  it("does not rule out the network for git that can push, only for read-only git", () => {
    const rw = capabilitySummary([{ id: "host.git", reason: "r", mode: "rw", roots: ["/w"] }]);
    expect(rw).toBe("Asks to use git (read, change and push).");
    expect(rw).not.toMatch(/network access/);
    // The host's review lines carry the mode under `constraints`.
    expect(capabilitySummary([{ id: "host.git", reason: "r", constraints: { mode: "rw" } }])).not.toMatch(/network access/);
    expect(capabilitySummary([{ id: "host.fs", reason: "r", constraints: { mode: "rw" } }])).not.toMatch(/a terminal/);
    expect(capabilitySummary([{ id: "storage.kv", reason: "r" }, { id: "host.git", reason: "r", mode: "rw" }])).not.toMatch(/network access/);
    expect(capabilitySummary([{ id: "host.git", reason: "r", mode: "r" }])).toBe("Asks to use git (read). It does not ask for network access.");
  });
  it("treats opening other apps with work to do like using their actions", () => {
    expect(CAPABILITY_REACH["shell.views"]).toEqual(CAPABILITY_REACH["actions.invoke"]);
    expect(capabilitySummary([{ id: "shell.views", reason: "r" }])).toBe("Asks to use other apps.");
    expect(capabilitySummary([{ id: "storage.kv", reason: "r" }, { id: "shell.views", reason: "r" }])).not.toMatch(/does not ask for/);
  });
  it("does not say 'no programs' for anything that can lead to one", () => {
    const programs = (r: object) => capabilitySummary([r as { id: string }]);
    for (const id of ["host.pty", "host.process", "host.service", "host.git", "actions.invoke", "shell.views", "skills.write", "host.desktop"]) {
      expect(programs({ id, reason: "r" }), id).not.toMatch(/does not ask for .*a terminal/i);
    }
    expect(programs({ id: "host.fs", reason: "r", mode: "rw" })).not.toMatch(/does not ask for .*a terminal/i);
    expect(programs({ id: "host.fs", reason: "r", mode: "r" })).toMatch(/does not ask for .*a terminal or programs/i);
    expect(programs({ id: "storage.kv", reason: "r" })).toMatch(/does not ask for .*a terminal or programs/i);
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
