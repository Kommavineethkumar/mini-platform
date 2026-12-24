// @vitest-environment happy-dom
// A widget Mini could not read again keeps what it said before (docs/CONTRACT.md § 3.7). The tile says so: without that line a person
// whose team's server is out of reach reads "Nothing is waiting for your approval" as if it were of now.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { HostWidget } from "../src/client";
import { button, decl, labHost, mountLab, press, settle } from "./labKit";

const root = document.createElement("div");
beforeEach(() => { document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });

const LIST = { kind: "list", title: "Approvals", items: [{ title: "Send the newsletter" }] };
async function open(first: HostWidget) {
  const reads: boolean[] = [];
  let answer = first;
  const h = labHost([decl("dev.mini.portal", "approvals", { title: "Waiting for approval", action: "a" })], { async widgetRead(_a, _w, _i, force) { reads.push(!!force); return answer; } });
  await mountLab(root, { host: h, items: [{ id: "a", ref: { t: "app", app: "dev.mini.portal", widget: "approvals" }, size: "m" }] });
  return { reads, now: (w: HostWidget) => { answer = w; } };
}
const old = (error: string): HostWidget => ({ status: "error", data: LIST, error, updatedAt: Date.now() - 14 * 60_000 }) as HostWidget;

it("says that it is what was said before, why in plain words, and tries again on a press", async () => {
  const t = await open(old("Could not reach the portal: io: Connection refused (os error 111)"));
  expect(root.textContent).toContain("Send the newsletter");
  expect(root.textContent).toMatch(/Could not reach the portal\. Last updated 14 min ago\./);
  expect(root.textContent).not.toContain("os error");
  t.now({ status: "ok", data: LIST, updatedAt: Date.now() } as HostWidget);
  await press("Retry");
  await act(settle);
  expect([t.reads.at(-1), button("Retry"), root.textContent?.includes("Last updated")]).toEqual([true, undefined, false]);
});
it("says signed out for a session that ended, and nothing of a program's own message", async () => {
  await open(old("Sign in again: your session is missing or expired."));
  expect(root.textContent).toContain("You are signed out. Last updated 14 min ago.");
  render(null, root);
  await open(old("Cannot read properties of undefined (reading 'rows')"));
  expect(root.textContent).toContain("Couldn't refresh. Last updated 14 min ago.");
});
it("one that never had anything to show says why without what the network library said", async () => {
  await open({ status: "error", data: null, error: "Could not reach the portal: io: Connection refused (os error 111)" } as HostWidget);
  expect(root.textContent).toContain("Could not reach the portal. Check your connection, then try again.");
  expect(root.textContent).not.toContain("os error");
});
