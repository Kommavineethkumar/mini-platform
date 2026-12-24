import { describe, expect, it } from "vitest";
import { SITES_MAX, findSites, withSites, type Site } from "../src/localSite";

const urls = (line: string) => findSites(line).map((s) => s.url);
const labels = (line: string) => findSites(line).map((s) => s.label);

describe("findSites", () => {
  it("reads what common dev servers print", () => {
    expect(urls("  ➜  Local:   http://localhost:5173/")).toEqual(["http://localhost:5173/"]);
    expect(urls("   - Local:        http://localhost:3000")).toEqual(["http://localhost:3000/"]);
    expect(urls("Starting development server at http://127.0.0.1:8000/")).toEqual(["http://127.0.0.1:8000/"]);
    expect(urls("Serving HTTP on :: port 8000 (http://[::]:8000/) ...")).toEqual(["http://localhost:8000/"]);
    expect(urls("INFO:     Uvicorn running on http://0.0.0.0:8000 (Press CTRL+C to quit)")).toEqual(["http://localhost:8000/"]);
    expect(urls("PHP 8.3 Development Server (http://localhost:8080) started")).toEqual(["http://localhost:8080/"]);
    expect(urls("Listening on https://api.shop.localhost:8443/v1.")).toEqual(["https://api.shop.localhost:8443/v1"]);
    expect(urls("[::1] http://[::1]:4321/docs/, http://LOCALHOST:4322")).toEqual(["http://[::1]:4321/docs/", "http://localhost:4322/"]);
  });

  it("shows only host and port, and opens the whole address", () => {
    const line = "    http://localhost:8888/tree?token=abc123";
    expect(labels(line)).toEqual(["localhost:8888"]);
    expect(urls(line)).toEqual(["http://localhost:8888/tree?token=abc123"]);
  });

  it("keeps a bracket the address opened and drops the sentence's own", () => {
    expect(urls("see (http://localhost:3000/a_(b)).")).toEqual(["http://localhost:3000/a_(b)"]);
    expect(urls("**http://localhost:3000/x**")).toEqual(["http://localhost:3000/x"]);
    expect(urls("[http://localhost:3000/x]")).toEqual(["http://localhost:3000/x"]);
  });

  it("takes nothing that is not on this computer, has no port, or has no scheme", () => {
    for (const s of [
      "http://localhost/", "localhost:3000", "http://192.168.1.20:5173/", "https://example.com:443/", "http://localhost:0/", "http://localhost:99999/",
      "http://localhost:3000@evil.example/", "http://localhost:3000.evil.example/", "http://localhost.evil.example:3000/", "http://user:pw@localhost:3000/",
      "http://notlocalhost:3000/", "ftp://localhost:21/", "http://localhost:123456/", "http://.localhost:3000/", "https://x.example/?u=http://", "xhttp://localhost:3000/",
    ]) expect(urls(s), s).toEqual([]);
  });

  it("is not slowed down by a very long line", () => {
    const from = performance.now();
    findSites(`${"http://localhost:".repeat(20_000)}${"a-".repeat(50_000)}`);
    findSites(`http://${"a.".repeat(50_000)}x:3`);
    expect(performance.now() - from).toBeLessThan(500);
  });
});

describe("withSites", () => {
  const site = (port: number, host = "localhost", rest = "/"): Site => ({ label: `${host}:${port}`, url: `http://${host}:${port}${rest}` });
  it("counts the names of one server once, and keeps the first", () => {
    const one = withSites([], [site(8888)]);
    expect(withSites(one, [site(8888, "127.0.0.1"), site(8888, "[::1]", "/lab")])).toBe(one);
    expect(withSites(one, [site(8888, "app.localhost")])).toHaveLength(2);
  });
  it("prefers the address that carries the way in", () => {
    const list = withSites([site(8888)], [site(8888, "127.0.0.1", "/tree?token=x")]);
    expect(list.map((s) => s.url)).toEqual(["http://127.0.0.1:8888/tree?token=x"]);
    expect(withSites(list, [site(8888, "localhost", "/tree?token=y")])).toBe(list);
  });
  it("keeps the first and the last few", () => {
    const list = withSites([], Array.from({ length: 9 }, (_, i) => site(3000 + i)));
    expect(list).toHaveLength(SITES_MAX);
    expect(list.map((s) => s.label)).toEqual([3000, 3005, 3006, 3007, 3008].map((p) => `localhost:${p}`));
  });
});
