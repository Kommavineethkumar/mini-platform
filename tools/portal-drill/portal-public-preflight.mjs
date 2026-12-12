import { pathToFileURL } from "node:url";

const BODY_LIMIT = 128 * 1024;
const REQUEST_TIMEOUT_MS = 5_000;

const routes = [
  {
    path: "/portal/v1/health", mime: /^application\/json$/i,
    matches(body) {
      const value = JSON.parse(body);
      return value?.ok === true && value.service === "mini-portal" && value.api === "v1"
        && typeof value.version === "string" && value.version.length > 0;
    },
  },
  {
    path: "/invite/assets/app.js", mime: /^(?:text|application)\/javascript$/i,
    matches: body => body.includes("invites/accept") && body.includes("inviteToken"),
  },
  {
    path: "/review/app.css", mime: /^text\/css$/i,
    matches: body => body.includes("--accent-ink:") && body.includes("prefers-color-scheme"),
  },
];

function checkedOrigin(input) {
  const failure = () => new Error("Use one credential-free HTTPS origin, with no path, query or fragment.");
  // Validate the original spelling too: URL normalizes /a/.., backslashes and some whitespace.
  if (typeof input !== "string" || !/^https:\/\/[^/?#\\\s]+\/?$/i.test(input)) throw failure();
  let url;
  try { url = new URL(input); } catch { throw failure(); }
  if (url.protocol !== "https:" || url.username || url.password || input.includes("@")) throw failure();
  return url.origin;
}

async function readBody(body) {
  if (!body) return "";
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > BODY_LIMIT) return null;
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    // No response body is displayed, including HTML from a misconfigured proxy.
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function checkRoute(origin, route, fetchResponse) {
  const { path, mime, matches } = route;
  const result = reason => ({ path, reason });
  const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  try {
    const response = await fetchResponse(new URL(path, origin), {
      method: "GET", redirect: "manual", credentials: "omit", cache: "no-store", signal,
    });
    const wrong = response.status >= 300 && response.status < 400 ? "redirect refused"
      : response.status !== 200 ? `HTTP ${response.status}`
      : !mime.test(response.headers.get("content-type")?.split(";")[0].trim() ?? "") ? "unexpected content type"
      : null;
    if (wrong) {
      void response.body?.cancel().catch(() => {});
      return result(wrong);
    }
    const body = await readBody(response.body);
    if (body === null) return result("response too large");
    try { return result(matches(body) ? null : "unexpected response"); }
    catch { return result("unexpected response"); }
  } catch {
    return result(signal.aborted ? "timed out" : "HTTPS request failed");
  }
}

export async function checkPublicRoutes(input, fetchResponse = fetch) {
  const origin = checkedOrigin(input);
  return Promise.all(routes.map(route => checkRoute(origin, route, fetchResponse)));
}

async function main(args) {
  if (args.length !== 1) throw new Error("Usage: node tools/portal-drill/portal-public-preflight.mjs https://portal.example.com");
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0") throw new Error("Enable TLS verification before running the Portal preflight.");
  const results = await checkPublicRoutes(args[0]);
  for (const { path, reason } of results) console.log(`${path}: ${reason ?? "pass"}`);
  console.log("Invitation links, member enrollment and Mini app launch were not tested.");
  if (results.some(result => result.reason)) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 2;
  });
}
