// @vitest-environment happy-dom
// Actual loopback Portal and rendered Catalog, with a disposable host storage fixture.
import { request as http } from "node:http";
import { h, render } from "preact";
import { useRef, useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import * as api from "./portal";
import { TemplateEditor } from "./sections/Catalog";
import type { Template } from "./types";

const fixture = vi.hoisted(() => ({
  base: process.env.MINI_P347_BASE ?? "", org: process.env.MINI_P347_ORG ?? "",
  engineering: process.env.MINI_P347_ENGINEERING ?? "", support: process.env.MINI_P347_SUPPORT ?? "",
  actor: process.env.MINI_P347_ACTOR ?? "", first: process.env.MINI_P347_FIRST ?? "", second: process.env.MINI_P347_SECOND ?? "",
  mode: "normal" as "normal" | "drop" | "withhold",
  held: undefined as { path: string; body: unknown } | undefined,
  seen: [] as { account: string; method: string; path: string; state?: string; templateId?: string; status?: number }[],
  storage: new Map<string, unknown>(),
}));
vi.mock("./session", () => ({ useSession: () => ({ org: { id: fixture.org }, me: { user: { id: fixture.actor } } }) }));
vi.mock("./kitx", async orig => ({
  ...(await orig<typeof import("./kitx")>()), confirmDialog: vi.fn(async () => true),
}));
vi.mock("./host", async orig => {
  const real = await orig<typeof import("./host")>();
  const request = (account: string, method: string, path: string, body?: unknown) => {
    const base = new URL(fixture.base);
    const root = `/orgs/${encodeURIComponent(fixture.org)}/templates`;
    const op = path.startsWith(root + "/operations/") && /^[a-f0-9-]{36}(\/close)?$/.test(path.slice(root.length + 12));
    const entry: typeof fixture.seen[number] = { account, method, path };
    const token = account === "first" ? fixture.first : account === "second" ? fixture.second : "";
    const permitted = account === "first" ? (method === "GET" && (path === root || op)) || (method === "POST" && op) :
      account === "second" && path === root && (method === "GET" || method === "POST");
    if (!token || !permitted || base.protocol !== "http:" || base.hostname !== "127.0.0.1" ||
        base.pathname !== "/portal/v1" || !base.port || base.username || base.password || base.search || base.hash) {
      throw new Error("Not a declared disposable loopback route");
    }
    fixture.seen.push(entry);
    const mode = fixture.mode;
    fixture.mode = "normal";
    if (mode === "withhold") {
      fixture.held = { path, body };
      return Promise.reject(new Error("Fixture withheld the request before arrival"));
    }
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
            const reply = JSON.parse(raw);
            entry.state = typeof reply.state === "string" ? reply.state : undefined;
            entry.templateId = typeof reply.templateId === "string" ? reply.templateId : undefined;
            if (entry.status < 200 || entry.status >= 300) reject({ ...reply.error, status: entry.status });
            else if (mode === "drop") reject(new Error("Fixture discarded the committed reply"));
            else resolve(reply);
          } catch (error) { reject(error); }
        });
      });
      req.setTimeout(5000, () => req.destroy(new Error("Fixture timed out")));
      req.on("error", reject);
      req.end(body ? JSON.stringify(body) : undefined);
    });
  };
  return {
    ...real,
    mini: {
      portal: { request }, context: { workspace: "fixture/portal" },
      kv: {
        get: async (key: string) => fixture.storage.get(key),
        compareExchange: async (key: string, before: unknown, after: unknown) => {
          if (fixture.storage.get(key) !== before) return false;
          if (after === undefined) fixture.storage.delete(key);
          else fixture.storage.set(key, after);
          return true;
        },
      },
    },
  };
});

const root = document.createElement("div");
const catalog = [{ id: "dev.fixture.notes", name: "Notes" }];
const picked: string[] = [];
function Harness({ target, initial }: { target: string; initial?: Template }) {
  const id = useRef<string>();
  const [row, setRow] = useState(initial);
  const readExact = async () => {
    const list = await api.templates(fixture.org);
    const next = list.find(t => t.id === id.current);
    if (!next) throw new Error("The exact reviewed template is missing");
    setRow(next);
  };
  return <TemplateEditor target={target} targetName="Pilot" existing={row} catalog={catalog}
    onCreated={next => { id.current = next; picked.push(next); }} onSaved={readExact} />;
}

const button = (label: string) =>
  [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === label);
async function click(label: string) {
  await vi.waitFor(() => expect(button(label)?.disabled).toBe(false));
  await act(() => button(label)!.click());
}
async function mount(target: string, initial?: Template) {
  await act(() => render(null, root));
  await act(() => render(h(Harness, { target, initial }), root));
}
async function draft() {
  const select = root.querySelector("select")!;
  await vi.waitFor(() => expect(select.disabled).toBe(false));
  await act(() => { select.value = catalog[0].id; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await click("Add");
}
const firstWrites = () => fixture.seen.filter(c => c.account === "first" && c.method === "POST");

it.skipIf(!fixture.base)("checks committed and never-arrived template saves against a disposable Portal", async () => {
  api.setAccount("first");
  document.body.append(root);
  try {
    await mount(fixture.engineering);
    await draft();
    fixture.mode = "drop";
    await click("Save template");
    await vi.waitFor(() => expect(firstWrites()[0]?.state).toBe("recorded"));
    const own = firstWrites()[0].templateId;
    expect(own).toBeTruthy();

    api.setAccount("second");
    await api.createTemplate(fixture.org, { scopeKind: "workspace", scopeId: fixture.engineering, name: "Pilot defaults", items: [] });
    const other = (await api.templates(fixture.org)).find(t => t.scopeId === fixture.engineering && t.id !== own)!;
    expect(other.name).toBe("Pilot defaults");
    api.setAccount("first");
    await mount(fixture.engineering, other);
    const start = fixture.seen.length;
    await click("Check template creation");
    await vi.waitFor(() => expect(picked).toEqual([own]));
    await vi.waitFor(() => expect(button("Delete")?.disabled).toBe(false));
    expect(fixture.seen.slice(start).map(c => c.method)).toEqual(["GET", "GET"]);
    expect(root.textContent).toContain("Notes");
    expect(firstWrites()).toHaveLength(1);

    await mount(fixture.support);
    await draft();
    fixture.mode = "withhold";
    await click("Save template");
    await vi.waitFor(() => expect(fixture.held).toBeTruthy());
    await click("Check template creation");
    fixture.mode = "drop";
    await click("Close unconfirmed save");
    await vi.waitFor(() => expect(firstWrites()[2]?.state).toBe("closed"));
    await click("Check template creation");
    await click("Continue editing");
    expect(root.textContent).toContain("Notes");
    expect(fixture.seen.filter(c => c.path.endsWith("/close"))).toHaveLength(1);
    const { mini } = await import("./host");
    const late = await mini.portal.request<{ state: string }>("first", "POST", fixture.held!.path, fixture.held!.body);
    expect(late.state).toBe("closed");
    await click("Save template");
    await vi.waitFor(() => expect(firstWrites().at(-1)?.state).toBe("recorded"));
    await vi.waitFor(() => expect(picked).toHaveLength(2));
    expect(firstWrites()).toHaveLength(5);
    expect(firstWrites().at(-1)?.path).not.toBe(fixture.held!.path);
    expect(picked[1]).not.toBe(own);
  } finally {
    await act(() => render(null, root));
    root.remove();
    api.setAccount("");
  }
});
