// @vitest-environment happy-dom
// Optional composed test: the Rust harness starts a disposable loopback Portal and provides two synthetic sessions.
import { request as http } from "node:http";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { MyRequests } from "./sections/MyRequests";
import { SessionProvider, useBoot } from "./session";

const env = vi.hoisted(() => ({
  base: process.env.MINI_P198_BASE ?? "",
  org: process.env.MINI_P198_ORG ?? "",
  requester: process.env.MINI_P198_REQUESTER ?? "",
  second: process.env.MINI_P198_SECOND ?? "",
  calls: [] as { account: string; method: string; path: string }[],
}));
vi.mock("./host", async orig => {
  const real = await orig<typeof import("./host")>();
  const call = (account: string, method: string, path: string) => {
    env.calls.push({ account, method, path });
    const token = account === "requester" ? env.requester : env.second;
    const base = new URL(env.base);
    if (base.protocol !== "http:" || base.hostname !== "127.0.0.1" || !base.port || !token || method !== "GET") throw new Error("not a read-only loopback fixture");
    return new Promise<unknown>((resolve, reject) => {
      const req = http(new URL(base.pathname.replace(/\/$/, "") + path, base), { headers: { Authorization: `Bearer ${token}` } }, res => {
        let body = "";
        res.setEncoding("utf8"); res.on("data", chunk => { body += chunk; });
        res.on("end", () => { try { res.statusCode === 200 ? resolve(JSON.parse(body)) : reject({ status: res.statusCode, message: body }); } catch (e) { reject(e); } });
      });
      req.setTimeout(3000, () => req.destroy(new Error("fixture timeout")));
      req.on("error", reject); req.end();
    });
  };
  return {
    ...real,
    hostStatus: async () => ({ portals: [] }),
    mini: { on: () => () => {}, visible: true, ui: { island: () => {} },
      onActive: (cb: (a: boolean) => void) => { cb(true); return () => {}; }, activeInterval: () => () => {},
      portal: { request: call } },
  };
});
vi.mock("./portal", async orig => ({ ...(await orig<typeof import("./portal")>()), orgListings: async () => [], agentRequests: async () => [] }));
const root = document.createElement("div");
function Harness({ account }: { account: string }) {
  const { boot } = useBoot(account, env.org, { section: "requests", params: {} }, () => {});
  return boot.state === "ready" ? h(SessionProvider, { session: boot.session }, h(MyRequests, {})) : null;
}
afterEach(() => { act(() => render(null, root)); root.remove(); });
it.skipIf(!env.base)("renders only the signed-in requester's restart history, without writes", async () => {
  document.body.append(root);
  await act(async () => { render(h(Harness, { account: "requester" }), root); });
  await vi.waitFor(() => expect(root.textContent).toContain("Withdrawn"), { timeout: 5000 });
  const rows = [...root.querySelectorAll<HTMLLIElement>('[aria-label="My requests"] li')];
  const same = rows.filter(row => row.textContent?.includes("Access to Engineering"));
  expect(same).toHaveLength(2);
  expect(same.filter(row => row.textContent?.includes("Withdrawn"))).toHaveLength(1);
  expect(same.filter(row => row.textContent?.includes("Pending"))).toHaveLength(1);
  await act(async () => { render(null, root); });
  await act(async () => { render(h(Harness, { account: "second" }), root); });
  await vi.waitFor(() => expect(root.textContent).toContain("No workspace, app or device requests"), { timeout: 5000 });
  expect(root.textContent).not.toContain("Withdrawn");
  expect(env.calls.every(c => c.method === "GET")).toBe(true);
  expect(env.calls.some(c => c.path.includes("/withdraw"))).toBe(false);
});
