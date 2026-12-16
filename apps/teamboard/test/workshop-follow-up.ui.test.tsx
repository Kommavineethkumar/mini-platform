// @vitest-environment happy-dom
// The separate, ordinary assignee picks up a task created by the Canvas Workshop renderer on a disposable Portal.
import { act } from "preact/test-utils";
import { render } from "preact";
import { expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { Ctx } from "../src/core";

const must = <T,>(value: T | null | undefined, what = "value"): T => {
  if (value === null || value === undefined) throw new Error(`Missing ${what}`);
  return value;
};

const shell = vi.hoisted(() => ({
  mini: {
    context: {} as Ctx, view: { id: "mine", params: {} as object },
    portal: { request: vi.fn() }, request: vi.fn(),
    on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {},
    kv: { get: async () => undefined }, sidebar: { on: () => () => {}, set: async () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() },
  },
}));
vi.mock("@mini/sdk", async original => ({ ...await original<object>(), mini: shell.mini }));

type Actor = { id: string; token: string };
type Fixture = { base: string; org: string; workspace: string; workspaceName: string; start: string;
  startName: string; task: string; decoy: string; title: string; assignee: Actor; facilitator: Actor };
const input = process.env.MINI_WORKSHOP_FOLLOWUP_FIXTURE;

it.skipIf(!input)("finds the published Workshop follow-up in My Tasks and saves one status change", async () => {
  const f = JSON.parse(must(input, "fixture")) as Fixture;
  const base = new URL(f.base);
  if (base.protocol !== "http:" || base.hostname !== "127.0.0.1" || !base.port || base.pathname !== "/" ||
      base.username || base.password || base.search || base.hash || f.task === f.decoy || f.start === f.workspace ||
      !f.assignee.token || !f.facilitator.token || f.assignee.id === f.facilitator.id || f.assignee.token === f.facilitator.token ||
      ![f.org, f.workspace, f.start, f.task, f.decoy, f.assignee.id, f.facilitator.id].every(id => /^[\w-]+$/.test(id))) {
    throw new Error("Expected a disposable two-user workshop fixture.");
  }
  const root = document.createElement("div");
  document.body.append(root);
  const exactTaskPath = `tasks/${f.task}`;
  const writes: string[] = [];
  const account = (actor: Actor) => `fixture-${actor.id}`;
  const ctx = (actor: Actor, workspace: string): Ctx =>
    ({ account: account(actor), org: f.org, workspace: `${account(actor)}/${workspace}` });
  function signIn(actor: Actor) {
    const request = async (id: string, method: string, path: string, body?: unknown) => {
      expect(id).toBe(account(actor));
      if (method !== "GET") {
        if (actor !== f.assignee || method !== "PATCH" || path !== exactTaskPath || writes.length) {
          throw new Error("Unexpected workshop acceptance write.");
        }
        expect(body).toMatchObject({ column: "doing", base: { id: f.task, column: "todo" } });
        expect(Object.keys(body as object).filter(key => key !== "workflowRevision" && key !== "base")).toEqual(["column"]);
        writes.push(path);
      }
      const url = new URL(`/portal/v1/${path}`, base);
      if (url.origin !== base.origin || !url.pathname.startsWith("/portal/v1/")) throw new Error("Unexpected fixture route.");
      const result = await fetch(url, { method, body: body === undefined ? undefined : JSON.stringify(body),
        headers: { Authorization: `Bearer ${actor.token}`, "Content-Type": "application/json" },
        signal: AbortSignal.timeout(3500), redirect: "error" });
      if (!result.ok) throw new Error(`Workshop fixture ${method} ${url.pathname}: ${result.status}`);
      return result.json();
    };
    shell.mini.portal.request.mockImplementation(request);
    shell.mini.request.mockImplementation((method: string, path: string, body: unknown) => {
      const prefix = `/api/v1/portal/${encodeURIComponent(account(actor))}/`;
      if (!path.startsWith(prefix)) throw new Error("Unexpected fixture account.");
      return request(account(actor), method, path.slice(prefix.length), body);
    });
  }
  const mount = (context: Ctx, view: string, params: object = {}) => act(() => {
    render(null, root);
    shell.mini.context = context;
    shell.mini.view = { id: view, params };
    render(<App />, root);
  });
  try {
    signIn(f.assignee);
    await mount(ctx(f.assignee, f.start), "mine");
    const rows = () => [...root.querySelectorAll<HTMLButtonElement>("button.mine")]
      .filter(row => row.querySelector(".mine-title")?.textContent === f.title);
    await vi.waitFor(() => expect(rows()).toHaveLength(2), { timeout: 3500 });
    const at = (name: string) => rows().filter(row => row.querySelector(".mine-meta")?.textContent?.startsWith(`${name} ·`));
    expect(at(f.startName)).toHaveLength(1);
    expect(at(f.workspaceName)).toHaveLength(1);
    await act(() => must(at(f.workspaceName)[0], "workspace row").click());
    const [opening] = shell.mini.ui.openView.mock.calls[0] ?? [];
    expect(shell.mini.ui.openView).toHaveBeenCalledExactlyOnceWith({
      view: "main", context: ctx(f.assignee, f.workspace), params: { task: f.task },
    });
    expect(writes).toEqual([]);
    await mount(opening.context, opening.view, opening.params);
    const status = () => root.querySelector<HTMLSelectElement>("#ts-col");
    await vi.waitFor(() => expect(status()?.value).toBe("todo"), { timeout: 3500 });
    expect(root.querySelector<HTMLInputElement>('input[aria-label="Task title"]')?.value).toBe(f.title);
    await act(() => {
      const select = must(status(), "status select");
      select.value = "doing";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const save = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Save");
    expect(save?.disabled).toBe(false);
    await act(() => must(save, "Save button").click());
    await vi.waitFor(() => expect(status()).toBeNull(), { timeout: 3500 });

    signIn(f.facilitator);
    await mount(ctx(f.facilitator, f.workspace), "main");
    await vi.waitFor(() => expect(root.querySelector(`[data-task="${f.task}"]`)?.closest("section.col")?.getAttribute("aria-label"))
      .toMatch(/^Doing,/), { timeout: 3500 });
    expect(root.querySelector(`[data-task="${f.decoy}"]`)).toBeNull();
    expect(writes).toEqual([exactTaskPath]);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
}, 15000);
