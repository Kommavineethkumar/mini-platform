// @vitest-environment happy-dom
// Opt-in: an actual disposable loopback Portal, real Catalog component and Portal API client, synthetic accounts.
import { request as http } from "node:http";
import { h, render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import * as api from "./portal";
import { TemplateEditor } from "./sections/Catalog";
import type { Template } from "./types";

const fixture = vi.hoisted(() => ({
  base: process.env.MINI_P342_BASE ?? "",
  org: process.env.MINI_P342_ORG ?? "",
  template: process.env.MINI_P342_TEMPLATE ?? "",
  first: process.env.MINI_P342_FIRST ?? "",
  second: process.env.MINI_P342_SECOND ?? "",
  calls: [] as { account: string; method: string; path: string; stamp?: number; status?: number }[],
}));
vi.mock("./session", () => ({ useSession: () => ({ org: { id: fixture.org, name: "Fixture team" } }) }));
vi.mock("./host", async orig => {
  const real = await orig<typeof import("./host")>();
  const call = (account: string, method: string, path: string, body?: Record<string, unknown>) => {
    const base = new URL(fixture.base);
    const token = account === "first" ? fixture.first : account === "second" ? fixture.second : "";
    const list = `/orgs/${encodeURIComponent(fixture.org)}/templates`;
    const write = `/templates/${encodeURIComponent(fixture.template)}/reviewed`;
    if (base.protocol !== "http:" || base.hostname !== "127.0.0.1" || !base.port || base.username || base.password ||
        base.pathname !== "/portal/v1" || !token ||
        !((method === "GET" && path === list) || (method === "PUT" && path === write))) throw new Error("Not an authorized loopback fixture route");
    const entry = { account, method, path, stamp: body?.expectedUpdatedAt as number | undefined, status: 0 };
    fixture.calls.push(entry);
    return new Promise<unknown>((resolve, reject) => {
      const req = http(new URL(base.pathname + path, base), {
        method, headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      }, res => {
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", chunk => { raw += chunk; });
        res.on("end", () => {
          try {
            entry.status = res.statusCode ?? 0;
            const parsed = JSON.parse(raw);
            if (entry.status >= 200 && entry.status < 300) resolve(parsed);
            else reject({ ...parsed.error, status: entry.status });
          } catch (error) { reject(error); }
        });
      });
      req.setTimeout(5000, () => req.destroy(new Error("fixture timeout")));
      req.on("error", reject);
      req.end(body ? JSON.stringify(body) : undefined);
    });
  };
  return { ...real, mini: { portal: { request: call } } };
});

const root = document.createElement("div");
afterEach(async () => { await act(() => render(null, root)); root.remove(); api.setAccount(""); });
function Harness() {
  const [template, setTemplate] = useState<Template>();
  const refresh = async () => {
    const templates = await api.templates(fixture.org);
    const exact = templates.find(t => t.id === fixture.template);
    if (!exact) throw new Error("Fixture template is missing");
    setTemplate(exact);
  };
  useEffect(() => { void refresh(); }, []);
  return template ? h(TemplateEditor, {
    target: "org", targetName: "Fixture",
    existing: template, catalog: [{ id: "dev.fixture.notes", name: "Notes" }, { id: "dev.fixture.archive", name: "Archive" }],
    onSaved: refresh,
  }) : null;
}
const button = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.getAttribute("aria-label") === label || b.textContent?.trim() === label)!;
const click = (label: string) => act(() => { expect(button(label)).toBeTruthy(); button(label).click(); });
const writes = () => fixture.calls.filter(call => call.method === "PUT");

it.skipIf(!fixture.base)("preserves a stale draft, refreshes read-only and submits the explicitly reviewed newer template", async () => {
  api.setAccount("second");
  document.body.append(root);
  await act(() => render(h(Harness, {}), root));
  await vi.waitFor(() => expect(button("Remove Archive")).toBeTruthy());
  await click("Remove Archive");
  const original = (await api.templates(fixture.org)).find(t => t.id === fixture.template)!;
  const originalStamp = original.updatedAt!;
  await api.putReviewedTemplate("first", original.id, originalStamp, {
    name: original.name, items: original.items.map(item => item.packageId === "dev.fixture.notes" ? { ...item, required: true } : item),
  });
  await click("Save template");
  await vi.waitFor(() => expect(button("Refresh current template")).toBeTruthy());
  expect(writes().map(({ account, stamp, status }) => [account, stamp, status])).toEqual([
    ["first", originalStamp, 200], ["second", originalStamp, 409],
  ]);
  expect(button("Remove Archive")).toBeUndefined();
  const reads = fixture.calls.length;
  await click("Refresh current template");
  await vi.waitFor(() => expect(button("Keep my draft against this revision")?.disabled).toBe(false));
  expect(fixture.calls.slice(reads).map(call => call.method)).toEqual(["GET"]);
  expect(root.querySelector('[aria-label="Current Portal template"]')?.textContent).toContain("dev.fixture.notes · Required");
  await click("Keep my draft against this revision");
  expect(writes()).toHaveLength(2);
  const required = [...root.querySelectorAll('[aria-label="Notes availability"] button')].find(b => b.textContent === "Required") as HTMLButtonElement;
  await act(() => { expect(required).toBeTruthy(); required.click(); });
  await click("Save template");
  await vi.waitFor(() => expect(writes().at(-1)?.status).toBe(200));
  expect(writes()).toHaveLength(3);
  expect(writes().at(-1)?.account).toBe("second");
  expect(writes().at(-1)?.stamp).toBeGreaterThan(originalStamp);
  expect(button("Remove Archive")).toBeUndefined();
});
