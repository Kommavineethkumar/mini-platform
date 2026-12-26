import { describe, expect, it } from "vitest";
import { requiresOf, requiresProblem } from "@mini/types/requires";
import { missingHere } from "@mini/types/missing";

const manifest = (requires?: unknown) => ({ capabilities: [{ id: "host.pty" }, { id: "storage.kv" }], ...(requires === undefined ? {} : { requires }) });

describe("requires", () => {
  it("is read as the declared capabilities it names, once each, and never from a malformed list", () => {
    expect(requiresOf(manifest(["host.pty", "host.pty", "host.webview", 3]))).toEqual(["host.pty"]);
    for (const bad of [undefined, "host.pty", null, {}]) expect(requiresOf(manifest(bad))).toEqual([]);
    expect(requiresOf(null)).toEqual([]);
  });

  it("the build check says what is wrong with it", () => {
    expect(requiresProblem(manifest())).toBeNull();
    expect(requiresProblem(manifest(["host.pty"]))).toBeNull();
    expect(requiresProblem(manifest("host.pty"))).toBe("requires must be a list of capability ids");
    expect(requiresProblem(manifest(["host.webview"]))).toContain("requires names host.webview, which is not one of this app's capabilities");
    expect(requiresProblem(manifest(["host.pty", "host.pty"]))).toBe("requires lists host.pty twice");
  });
});

describe("missingHere", () => {
  it("counts only what the host says it cannot do, with the reason in plain words", () => {
    const here = { "host.pty": { available: false, reason: "desktop_only" }, "host.webview": { available: false, reason: "headless" }, "host.process": { available: true } };
    expect(missingHere(["host.pty", "host.process", "model"], here)).toEqual([{ id: "host.pty", what: "a terminal", why: "That works only in Mini on a computer." }]);
    expect(missingHere(["host.webview"], here)[0]?.why).toBe("Mini is running without its own window here. Open it in the Mini desktop app.");
  });

  it("an unknown reason gets the general sentence, and a host too old to say makes nothing missing", () => {
    expect(missingHere(["host.desktop"], { "host.desktop": { available: false, reason: "not_registered" } })[0]?.why).toBe("Mini cannot do this on this computer yet.");
    expect(missingHere(["host.pty"], undefined)).toEqual([]);
  });
});
