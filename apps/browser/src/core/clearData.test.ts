// Clear cookies and site data (PAR10): a choice turns into the host's `data.clear` arguments, and every refusal into plain words.
import { describe, expect, it } from "vitest";
import { clearArgs, clearDone, clearStart, clearProblem, siteOrigins } from "./clearData";

describe("siteOrigins", () => {
  it("gives both the https and http origin of a site, the address's own scheme first", () => {
    expect(siteOrigins("example.com")).toEqual(["https://example.com", "http://example.com"]);
    expect(siteOrigins(" https://www.example.com/a/b?c#d ")).toEqual(["https://www.example.com", "http://www.example.com"]);
    expect(siteOrigins("http://intranet.test/")).toEqual(["http://intranet.test", "https://intranet.test"]);
    expect(siteOrigins("localhost")).toEqual(["https://localhost", "http://localhost"]);
  });

  it("keeps an address with a port to that one origin, and an IDN in its xn-- form", () => {
    expect(siteOrigins("http://localhost:3000/x")).toEqual(["http://localhost:3000"]);
    expect(siteOrigins("bücher.example")).toEqual(["https://xn--bcher-kva.example", "http://xn--bcher-kva.example"]);
  });

  it("refuses what is not a web site", () => {
    for (const bad of ["", "   ", "news", "two words.com", "file:///etc/hosts", "javascript:alert(1)", "about:blank", "mini://history", "https://user:pw@a.test"]) {
      expect(siteOrigins(bad), bad).toBeNull();
    }
  });
});

describe("clearArgs", () => {
  const now = new Date(2026, 11, 16, 15, 30).getTime();

  it("leaves out since for Everything and origins for every site", () => {
    expect(clearArgs({ store: "personal", kinds: ["cache", "cookies"], range: "all" }, now)).toEqual({ store: "personal", kinds: ["cookies", "cache"] });
  });

  it("starts the last hour an hour ago and today at local midnight", () => {
    expect(clearArgs({ store: "personal", kinds: ["cookies"], range: "hour" }, now).since).toBe(now - 3_600_000);
    expect(clearArgs({ store: "personal", kinds: ["cookies"], range: "today" }, now).since).toBe(new Date(2026, 11, 16).getTime());
  });

  it("names the sites, the store and the engine when given", () => {
    const a = clearArgs({ store: "project-acme", kinds: ["storage"], range: "all", origins: ["https://a.test"], engine: "dev.cr" }, now);
    expect(a).toEqual({ store: "project-acme", kinds: ["storage"], origins: ["https://a.test"], engine: "dev.cr" });
    expect(clearArgs({ store: "personal", kinds: ["storage"], range: "all", origins: [] }, now).origins).toBeUndefined();
  });
});

describe("words", () => {
  it("says what was cleared, for which site and from when", () => {
    expect(clearDone(["cache", "cookies"], "hour")).toBe("Cleared cookies and cached files from the last hour.");
    expect(clearDone(["storage", "cookies", "cache"], "all", "example.com")).toBe("Cleared cookies, cached files and site data for example.com.");
    expect(clearDone(["storage"], "today")).toBe("Cleared site data from today.");
  });

  it("says why nothing was cleared and what to choose instead", () => {
    const refused = (reason: string) => clearProblem({ code: "unsupported_role", detail: { code: "unsupported", reason } });
    expect(refused("since")).toContain("Choose Everything");
    expect(refused("cache_by_site")).toContain("only for all sites");
    expect(refused("storage_all_sites")).toContain("Name a site");
    expect(refused("unsupported")).toContain("can’t clear browsing data yet");
    for (const r of ["since", "cache_by_site", "storage_all_sites", "unsupported"]) expect(refused(r)).toContain("Nothing was cleared.");
    expect(clearProblem({ code: "forbidden" })).toContain("Only you");
    expect(clearProblem(new Error("socket closed"))).toBe("Couldn’t clear browsing data. Try again in a moment.");
    expect(clearProblem(undefined)).toBe("Couldn’t clear browsing data. Try again in a moment.");
  });
});

describe("clearStart", () => {
  it("starts a built-in engine at the last hour with everything ticked", () => {
    expect(clearStart("system")).toEqual({ range: "hour", kinds: ["cookies", "cache", "storage"] });
    expect(clearStart("cef")).toEqual({ range: "hour", kinds: ["cookies", "cache", "storage"] });
    expect(clearStart(undefined)).toEqual({ range: "hour", kinds: ["cookies", "cache", "storage"] });
  });
  it("starts an engine pack at Everything without site data, which it can clear for all sites", () => {
    expect(clearStart("dev.mini.engine.chromium")).toEqual({ range: "all", kinds: ["cookies", "cache"] });
  });
});
