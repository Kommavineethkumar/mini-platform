import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CAPABILITY_IDS as SHARED_IDS, capabilityInfo } from "@mini/types";
import { AUTO_GRANTED, CAPABILITY_IDS, COMMON, newCapability, review, toManifestCapability, usedCapabilities, writesFiles } from "../src/core/capabilities";

const root = (p: string) => new URL(`../../../${p}`, import.meta.url);
const text = (p: string) => readFileSync(root(p), "utf8");

describe("the capability list", () => {
  it("is the shared list, which is the host's (pinned in sdk/js/test/capabilityTable.test.ts)", () => {
    expect(CAPABILITY_IDS).toBe(SHARED_IDS);
  });
  it("grants the same ones without a prompt as the host", () => {
    const block = /pub const AUTO_GRANTED: &\[&str\] = &\[([\s\S]*?)\];/.exec(text("crates/mini-contract/src/lib.rs"))?.[1] ?? "";
    expect(AUTO_GRANTED).toEqual([...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]));
  });
  it("lists the common ones first and every common one exists", () => {
    for (const c of COMMON) expect(CAPABILITY_IDS as readonly string[]).toContain(c);
  });
});

describe("the install review preview", () => {
  it("uses the shared table's words for every capability, so it cannot drift from the shell", () => {
    for (const id of CAPABILITY_IDS) {
      const r = review({ id, hosts: ["a.example.com"], roots: ["/work"], mode: "rw" });
      expect(r, id).toEqual(capabilityInfo(id, { hosts: ["a.example.com"], roots: ["/work"], mode: "rw" }));
    }
    expect(review({ id: "host.fs", roots: ["a"], mode: "r" })).toEqual(capabilityInfo("host.fs", { roots: ["a"], mode: "r" }));
  });
  it("has its own words for the ids it used to leave generic", () => {
    expect(review({ id: "storage.person" })).toMatchObject({ title: "Your own data, across workspaces", sensitive: true });
    expect(review({ id: "shell.sidebar" })).toMatchObject({ title: "Sidebar", sentence: "Add entries to Mini's sidebar", sensitive: false });
    expect(review({ id: "host.service" })).toMatchObject({ title: "Helper program", sensitive: true });
    for (const id of CAPABILITY_IDS) expect(review({ id }).sentence, id).not.toContain("Not recognised");
  });
  it("shows an id it does not recognise as sensitive, never as ordinary", () => {
    for (const id of ["from.the.future", "", "host.fs.*"]) {
      expect(review({ id }), JSON.stringify(id)).toMatchObject({ id, title: id, sensitive: true });
      expect(review({ id }).sentence).toContain("Not recognised by this version of Mini, so it cannot say what this reaches");
    }
  });
  it("describes the network and files from the request, like the shell", () => {
    expect(review({ id: "net.fetch", hosts: ["a.com", "b.com"] }).sentence).toBe("Send and receive data with a.com, b.com");
    expect(review({ id: "net.fetch", hosts: ["a.com", "b.com", "c.com", "d.com", "e.com"] }).sentence).toBe("Send and receive data with a.com, b.com, c.com and 2 more");
    expect(review({ id: "net.fetch", hosts: [] })).toMatchObject({ sentence: "Asks for the network but names no websites, so it reaches nothing", sensitive: true });
    expect(review({ id: "net.fetch", hosts: ["*"] })).toMatchObject({ sentence: "Send and receive data with any website", sensitive: true });
    expect(review({ id: "host.fs", roots: ["${workspace}"], mode: "r" })).toMatchObject({ title: "Files (read)", sentence: "Read files in ${workspace}", sensitive: false });
    expect(review({ id: "host.fs", roots: ["${workspace}"], mode: "rw" })).toMatchObject({ title: "Files (read and change)", sentence: "Read and change files in ${workspace}", sensitive: true });
    expect(review({ id: "host.fs" }).sentence).toBe("Read files in folders you pick");
    expect(review({ id: "host.git", roots: ["${workspace}"], mode: "r" })).toMatchObject({ title: "Git (read)", sentence: "See (status, diffs, history) git repositories in ${workspace}", sensitive: false });
    expect(review({ id: "host.git", roots: ["${workspace}"], mode: "rw" })).toMatchObject({ title: "Git (read, change and push)", sentence: "See and change (stage, commit, worktrees) git repositories in ${workspace}, and push them to their remote", sensitive: true });
    expect(review({ id: "net.fetch", hosts: ["*.com"] })).toMatchObject({ sentence: "Send and receive data with a wide range of websites: *.com", sensitive: true });
    expect(review({ id: "storage.kv" }).sentence).toBe("Keep its own data on this computer");
  });
  it("marks the careful ones", () => {
    for (const id of ["host.pty", "host.process", "host.service", "storage.person", "vault", "portal.api", "activity.read", "browser.data", "device.microphone"]) expect(review({ id }).sensitive, id).toBe(true);
    for (const id of ["storage.kv", "notify", "schedule", "model", "shell.sidebar"]) expect(review({ id }).sensitive, id).toBe(false);
  });
});


describe("requests", () => {
  it("start with the constraint fields the capability needs", () => {
    expect(newCapability("host.fs")).toMatchObject({ roots: ["${workspace}"], mode: "r" });
    expect(newCapability("net.fetch").hosts).toEqual([]);
    expect(newCapability("storage.kv").reason).toBeTruthy();
  });
  it("go into the manifest with only what the host reads", () => {
    expect(toManifestCapability({ id: "storage.kv", reason: " Keep it. " })).toEqual({ id: "storage.kv", reason: "Keep it." });
    expect(toManifestCapability({ id: "net.fetch", hosts: ["a.com"], reason: "x", mode: "rw" })).toEqual({ id: "net.fetch", hosts: ["a.com"], reason: "x" });
    expect(toManifestCapability({ id: "host.fs", reason: "x" })).toEqual({ id: "host.fs", roots: ["${workspace}"], mode: "r", reason: "x" });
    expect(toManifestCapability({ id: "notify", reason: "" })).toEqual({ id: "notify" });
  });
});

describe("reading the code for what it uses", () => {
  it("finds worker and view capability use", () => {
    expect(usedCapabilities('await ctx.cap("storage.kv", "get", {})', 'mini.notify.toast("x"); mini.cap("schedule", "list")')).toEqual(["storage.kv", "notify", "schedule"]);
    expect(usedCapabilities("const x = 1")).toEqual([]);
    expect(usedCapabilities("await mini.fs.write('a','b'); await mini.net.fetch(u)")).toEqual(["host.fs", "net.fetch"]);
    expect(usedCapabilities("ctx.invoke('a.b.v1')")).toEqual(["actions.invoke"]);
  });
  it("tells reading from writing", () => {
    expect(writesFiles('ctx.cap("host.fs", "read", {})')).toBe(false);
    expect(writesFiles('ctx.cap("host.fs", "write", {})')).toBe(true);
    expect(writesFiles("mini.fs.remove('x')")).toBe(true);
    expect(writesFiles("mini.fs.read('x')")).toBe(false);
  });
});
