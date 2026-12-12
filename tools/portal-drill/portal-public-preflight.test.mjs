import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPublicRoutes } from "./portal-public-preflight.mjs";

const origin = "https://portal.test:8443";
const [health, script, style] = ["/portal/v1/health", "/invite/assets/app.js", "/review/app.css"];
const paths = [health, script, style];
const good = {
  [health]: () => Response.json({ ok: true, service: "mini-portal", api: "v1", version: "fixture" }),
  [script]: () => new Response('const inviteToken = "fixture"; /* invites/accept */', {
    headers: { "content-type": "text/javascript; charset=utf-8" },
  }),
  [style]: () => new Response(':root { --accent-ink: white; } /* prefers-color-scheme */', {
    headers: { "content-type": "text/css; charset=UTF-8" },
  }),
};

test("uses only three known read-only paths on the exact HTTPS origin and port", async () => {
  const requested = [];
  const results = await checkPublicRoutes(`${origin}/`, (url, init) => {
    requested.push({ url: url.href, init });
    return good[url.pathname]();
  });
  assert.deepEqual(results, paths.map(path => ({ path, reason: null })));
  assert.deepEqual(requested.map(({ url }) => url), paths.map(path => origin + path));
  for (const { init } of requested) {
    const { signal, ...options } = init;
    assert.ok(signal instanceof AbortSignal);
    assert.deepEqual(options, { method: "GET", redirect: "manual", cache: "no-store", credentials: "omit" });
  }
});

test("refuses plain HTTP, credentials, arbitrary paths and normalized path tricks before any requests", async () => {
  const rejectNetwork = () => assert.fail("must not call fetch");
  for (const input of ["http://portal.test", "https://user:pass@portal.test", "https://@portal.test",
    `${origin}/invite/a`, `${origin}/team/..`, `${origin}?`, `${origin}#`, `${origin}\\`,
    ` ${origin}`, "portal.test", "https://portal.test:99999"]) {
    await assert.rejects(checkPublicRoutes(input, rejectNetwork), /credential-free HTTPS origin/);
  }
});

test("a healthy API does not hide a missing invite script or an HTML proxy fallback", async () => {
  const results = await checkPublicRoutes(origin, url => url.pathname === health ? good[health]()
    : url.pathname === script ? new Response("not found", { status: 404 })
    : new Response("<html>unrelated proxy page</html>", { headers: { "content-type": "text/html" } }));
  assert.deepEqual(results.map(value => value.reason), [null, "HTTP 404", "unexpected content type"]);
});

test("rejects a redirect and lookalike content without exposing the response or transport diagnostics", async () => {
  const results = await checkPublicRoutes(origin, url => {
    if (url.pathname === health) return Response.json({ ok: true });
    if (url.pathname === script) return Response.redirect("https://another.test/private?secret=fixture");
    throw new Error("TLS failure with private caller details");
  });
  assert.deepEqual(results.map(value => value.reason), ["unexpected response", "redirect refused", "HTTPS request failed"]);
});

test("rejects oversized content and JavaScript with the right MIME type but no Portal code", async () => {
  const results = await checkPublicRoutes(origin, url =>
    url.pathname === script ? new Response("const unrelated = true", { headers: { "content-type": "application/javascript" } })
    : url.pathname === style ? new Response("x".repeat(129 * 1024), { headers: { "content-type": "text/css" } })
    : good[health]());
  assert.deepEqual(results.map(value => value.reason), [null, "unexpected response", "response too large"]);
});
