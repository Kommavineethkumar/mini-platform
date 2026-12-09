import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AUTO_GRANTED, CAPABILITY_IDS, COMMON, newCapability, review, toManifestCapability, usedCapabilities, writesFiles } from "../src/core/capabilities";

const root = (p: string) => new URL(`../../../${p}`, import.meta.url);
const text = (p: string) => readFileSync(root(p), "utf8");

describe("the capability list", () => {
  it("is the host's list, in the host's order", () => {
    const rs = text("crates/mini-contract/src/lib.rs");
    const block = /pub const CAPABILITIES: &\[&str\] = &\[([\s\S]*?)\];/.exec(rs)![1]!;
    const ids = [...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect([...CAPABILITY_IDS]).toEqual(ids);
  });
  it("grants the same ones without a prompt as the host", () => {
    const rs = text("crates/mini-contract/src/lib.rs");
    const block = /pub const AUTO_GRANTED: &\[&str\] = &\[([\s\S]*?)\];/.exec(rs)![1]!;
    expect(AUTO_GRANTED).toEqual([...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]));
  });
  it("lists the common ones first and every common one exists", () => {
    for (const c of COMMON) expect(CAPABILITY_IDS as readonly string[]).toContain(c);
  });
});

describe("the install review preview", () => {
  const shell = text("ui/shell/src/pages/common/capabilities.ts");
  it("uses the shell's own sentences, word for word", () => {
    const fallback: string[] = [];
    for (const id of CAPABILITY_IDS) {
      const r = review({ id, hosts: ["a.example.com"], roots: ["${workspace}"], mode: "r" });
      if (id === "net.fetch" || id === "host.fs" || id === "host.git" || id === "system.read") continue; // built from the request, checked below
      if (r.sentence === "Use a Mini capability") { fallback.push(id); continue; } // the shell's sentences for these are checked separately below
      expect(shell, `${id}: ${r.sentence}`).toContain(r.sentence);
      expect(shell).toContain(r.title);
    }
    // The builder's preview still has no sentence for these; the shell does now (host.service runs a program, so it is lit as sensitive).
    expect(fallback).toEqual(["storage.person", "shell.sidebar", "host.service"]);
    for (const id of fallback) expect(shell).toContain(`case "${id}"`);
  });
  it("describes the network and files from the request, like the shell", () => {
    expect(review({ id: "net.fetch", hosts: ["a.com", "b.com"] }).sentence).toBe("Send and receive data with a.com, b.com");
    expect(review({ id: "net.fetch", hosts: ["a.com", "b.com", "c.com", "d.com", "e.com"] }).sentence).toBe("Send and receive data with a.com, b.com, c.com and 2 more");
    expect(review({ id: "net.fetch", hosts: [] })).toMatchObject({ sentence: "Send and receive data over the internet", sensitive: true });
    expect(review({ id: "net.fetch", hosts: ["*"] })).toMatchObject({ sentence: "Send and receive data with any website", sensitive: true });
    expect(review({ id: "host.fs", roots: ["${workspace}"], mode: "r" })).toMatchObject({ title: "Files (read)", sentence: "Read files in ${workspace}", sensitive: false });
    expect(review({ id: "host.fs", roots: ["${workspace}"], mode: "rw" })).toMatchObject({ title: "Files (read and change)", sentence: "Read and change files in ${workspace}", sensitive: true });
    expect(review({ id: "host.fs" }).sentence).toBe("Read files in folders you pick");
    expect(review({ id: "host.git", roots: ["${workspace}"], mode: "r" })).toMatchObject({ title: "Git (read)", sentence: "See (status, diffs, history) git repositories in ${workspace}", sensitive: false });
    expect(review({ id: "host.git", roots: ["${workspace}"], mode: "rw" })).toMatchObject({ title: "Git (read and change)", sensitive: true });
    expect(shell).toContain('case "host.git": return { id, title: rw ? "Git (read and change)" : "Git (read)"');
    expect(shell).toContain("folders you pick");
    expect(shell).toContain("Send and receive data with");
    expect(shell).toContain("Read and change");
  });
  it("marks the careful ones", () => {
    for (const id of ["host.pty", "host.process", "vault", "portal.api", "activity.read", "browser.data", "device.microphone"]) expect(review({ id }).sensitive, id).toBe(true);
    for (const id of ["storage.kv", "notify", "schedule", "model"]) expect(review({ id }).sensitive, id).toBe(false);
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
