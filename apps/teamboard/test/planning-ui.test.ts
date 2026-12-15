// @vitest-environment happy-dom
// Teamboard v2 in the view: milestones, interactive blockers and the blocked-move gate, the timeline, and the high risk approval gate.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Milestone, Task } from "../src/core";
const must = <T>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};

const offset = (days: number) => { const d = new Date(); d.setDate(d.getDate() + days); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

const sdk = vi.hoisted(() => {
  const kv = new Map<string, unknown>();
  const handlers = new Map<string, Set<(e: any) => void>>();
  return {
    kv, handlers,
    mini: {
      context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" },
      view: { id: "main", params: undefined as unknown, slot: "full-page" },
      kv: {
        get: vi.fn(async (key: string) => (kv.has(key) ? JSON.parse(JSON.stringify(kv.get(key))) : undefined)),
        set: vi.fn(async (key: string, value: unknown) => { kv.set(key, JSON.parse(JSON.stringify(value))); }),
      },
      ui: { openView: vi.fn(), toast: vi.fn(), toastError: vi.fn(), setTitle: vi.fn() },
      on: (type: string, cb: (e: any) => void) => {
        if (!handlers.has(type)) handlers.set(type, new Set());
        must(handlers.get(type), "handlers.get(type)").add(cb);
        return () => must(handlers.get(type), "handlers.get(type)").delete(cb);
      },
      sidebar: { on: (type: string, cb: (e: { id: string }) => void) => {
        const set = handlers.get(`sidebar.${type}`) ?? new Set();
        set.add(cb); handlers.set(`sidebar.${type}`, set);
        return () => set.delete(cb);
      }, set: vi.fn(async () => {}) },
      // This fake shell always shows the frame, so the SDK's parked-frame gate is a plain interval here.
      activeInterval: (fn: () => void, ms: number) => { const t = setInterval(fn, ms); return () => clearInterval(t); },
      onActive: () => () => {}, visible: true,
      request: vi.fn(),
      portal: { request: vi.fn() },
    },
  };
});
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: sdk.mini }));

const ctx = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" };
const people = [{ id: "u1", name: "Priya Raman", email: "priya@acme.test", role: "member" }];
const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "review", name: "Review" }, { id: "done", name: "Done" }];
const mk = (id: string, title: string, column: string, order: number, p: Partial<Task> = {}): Task => ({
  id, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", title, notes: "", column, order, assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "u1", name: "Priya Raman" }, via: null, createdAt: order + 1, updatedAt: 1, commentCount: 0, ...p,
});
const portalError = (code: string, message: string, detail?: unknown) => Object.assign(new Error(message), { code, ...(detail ? { detail } : {}) });

// ---- the fake portal: only what these tests touch, with the portal's answers and errors
let tasks: Task[] = [];
let milestones: Milestone[] = [];
let can: { write: boolean; delete: boolean; columns: boolean; force?: boolean } = { write: true, delete: false, columns: false };
/** The portal refuses `force` from a reader who does not run the project, with the same 409 as an unforced move. */
const overrides = (body: { force?: boolean }) => !!body.force && can.force !== false;
let serverBlocked = new Set<string>(); // tasks the portal holds back although the board did not say so
let cycleWith = new Set<string>(); // blockers that would close a loop
let approveError: Error | null = null;
const seen = () => sdk.mini.portal.request.mock.calls.map((c) => ({ method: c[1] as string, path: c[2] as string, body: c[3] as any }));
const sent = (method: string, re: RegExp) => seen().filter((c) => c.method === method && re.test(c.path));

function blockersOf(t: Task) { return (t.blockedBy ?? []).filter((b) => !b.done).map((b) => ({ id: b.id, title: b.title })); }
function installPortal() {
  // Comments and inspection reads use the independent no-store bridge, not the generic Portal client.
  sdk.mini.request.mockImplementation(async (method: string, path: string, body?: unknown, options?: { cache?: string }) => {
    const account = sdk.mini.context.account;
    const prefix = `/api/v1/portal/${encodeURIComponent(account)}/`;
    const route = path.startsWith(prefix) ? path.slice(prefix.length) : "";
    if (method !== "GET" || body !== undefined || options?.cache !== "no-store" ||
        (route !== "projects/prj_1/board" && !/^tasks\/[\w-]+\/comments$/.test(route))) {
      throw new Error(`unexpected fresh fixture request: ${method} ${path}`);
    }
    return sdk.mini.portal.request(account, method, route);
  });
  sdk.mini.portal.request.mockImplementation(async (_acct: string, method: string, path: string, body?: any) => {
    const find = (id: string) => { const t = tasks.find((x) => x.id === id); if (!t) throw portalError("not_found", "Task not found."); return t; };
    if (path === "me") return { user: { id: "u1", name: "Priya Raman", email: "priya@acme.test" } };
    if (/\/board$/.test(path)) {
      return {
        board: { id: "b1", workspace: { id: "ws_1", name: "Engineering" }, project: { id: "prj_1", name: "Mini 1.4" }, workspaceId: "ws_1", projectId: "prj_1", columns, fields: [], cardFields: [], onboarded: true },
        tasks: JSON.parse(JSON.stringify(tasks)), people, can,
      };
    }
    if (/^projects\/prj_1\/milestones$/.test(path)) {
      if (method === "GET") return { milestones: JSON.parse(JSON.stringify(milestones)) };
      const m: Milestone = { id: `ms_new${milestones.length}`, title: body.title, description: body.description ?? "", dueDate: body.dueDate ?? null, status: "open", totalTasks: 0, doneTasks: 0 };
      milestones.push(m);
      return { milestone: m };
    }
    let m = /^milestones\/([^/]+)$/.exec(path);
    if (m) {
      const cur = milestones.find((x) => x.id === must(m, "m")[1]);
      if (!cur) throw portalError("not_found", "Milestone not found.");
      if (method === "DELETE") { milestones = milestones.filter((x) => x !== cur); return { ok: true }; }
      Object.assign(cur, body);
      return { milestone: cur };
    }
    m = /^tasks\/([^/]+)\/dependencies(?:\/([^/]+))?$/.exec(path);
    if (m) {
      const t = find(must(m[1], "m[1]"));
      if (method === "POST") {
        if (cycleWith.has(body.dependsOnTaskId)) throw portalError("invalid_input", "Those tasks would depend on each other.", { reason: "dependency_cycle" });
        const other = find(body.dependsOnTaskId);
        t.blockedBy = [...(t.blockedBy ?? []), { id: other.id, title: other.title, done: other.column === "done" }];
      } else t.blockedBy = (t.blockedBy ?? []).filter((b) => b.id !== must(m, "m")[2]);
      t.blocked = blockersOf(t).length > 0;
      return { task: { ...t } };
    }
    m = /^tasks\/([^/]+)\/(move|request-approval|approve|reject)$/.exec(path);
    if (m) {
      const t = find(must(m[1], "m[1]"));
      if (m[2] === "move") {
        const gated = !overrides(body) && t.column === "todo" && body.column !== "todo" && (t.blocked || serverBlocked.has(t.id));
        if (gated) throw portalError("conflict", "This task is blocked by unfinished dependencies.", { reason: "blocked_by_dependencies", blockers: t.blocked ? blockersOf(t) : [{ id: "z", title: "Security sign-off" }] });
        t.column = body.column;
        return { task: { ...t } };
      }
      if (m[2] !== "request-approval" && approveError) throw approveError;
      t.approvalStatus = m[2] === "request-approval" ? "pending" : m[2] === "approve" ? "approved" : "rejected";
      if (m[2] === "approve") t.approvedBy = { id: "u1", name: "Priya Raman" };
      return { task: { ...t } };
    }
    m = /^tasks\/([^/]+)$/.exec(path);
    if (m && method === "GET") return { task: { ...find(must(m[1], "m[1]")) }, comments: [], reviewedRevision: "a".repeat(64) };
    if (m && method === "PATCH") {
      const t = find(must(m[1], "m[1]"));
      if (body.column && !overrides(body) && t.column === "todo" && body.column !== "todo" && (t.blocked || serverBlocked.has(t.id))) {
        throw portalError("conflict", "This task is blocked by unfinished dependencies.", { reason: "blocked_by_dependencies", blockers: blockersOf(t) });
      }
      for (const k of ["title", "notes", "column", "due", "milestoneId", "risk", "labels"] as const) if (k in body) (t as any)[k] = body[k];
      return { task: { ...t } };
    }
    if (/\/comments$/.test(path)) return { comments: [] };
    if (/\/tasks$/.test(path) && method === "GET") return { tasks: [] };
    throw new Error(`unexpected ${method} ${path}`);
  });
}

const host = document.createElement("div");
document.body.append(host);
const flush = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const type = async (el: HTMLInputElement | HTMLTextAreaElement, value: string) => { el.value = value; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const choose = async (el: HTMLSelectElement, value: string) => { el.value = value; await act(async () => { el.dispatchEvent(new Event("change", { bubbles: true })); }); };
const key = async (k: string, target: Element = document.body, init: KeyboardEventInit = {}) => { await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init })); }); };
const titles = () => [...host.querySelectorAll(".tb-cols [data-task]")].map((n) => n.querySelector(".t-title")?.textContent ?? n.textContent);
const button = (text: string, root: ParentNode = document) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(text)) as HTMLButtonElement;
const byLabel = (label: string, root: ParentNode = document) => root.querySelector(`[aria-label="${label}"]`) as HTMLElement;
const click = async (el: Element | null | undefined) => { expect(el, "element to click").toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await flush(); };
const sheet = () => document.querySelector("aside.mini-sheet") as HTMLElement | null;
const dialog = () => document.querySelector('[role="dialog"]:not(.mini-sheet)') as HTMLElement | null;
const openTask = async (id: string) => { await click(host.querySelector(`[data-task="${id}"]`)); expect(sheet(), `sheet of ${id}`).toBeTruthy(); };

// Transforming and loading the board's modules takes over a second on its own, and several times that when every
// package's tests run at once; load them once here so that time does not count against the first test's timeout.
beforeAll(async () => {
  await Promise.all([import("../src/Board"), import("../src/TimelineView")]);
}, 60_000);

async function mount() {
  const { Board } = await import("../src/Board");
  await act(async () => { render(h(Board, { ctx }), host); });
  await flush();
}

function seedPlanningData() {
  milestones = [
    { id: "ms1", workspaceId: "ws_1", projectId: "prj_1", title: "Release 1.4", description: "", dueDate: offset(10), status: "open", totalTasks: 3, doneTasks: 1 },
    { id: "ms2", workspaceId: "ws_1", projectId: null, title: "Docs push", description: "", dueDate: null, status: "open", totalTasks: 0, doneTasks: 0 },
  ];
  tasks = [
    mk("a1", "Write docs", "todo", 0, { milestoneId: "ms1", due: offset(3) }),
    mk("a2", "Ship build", "doing", 0, { milestoneId: "ms1", due: offset(10) }),
    mk("a3", "Polish copy", "done", 0, { milestoneId: "ms1", due: offset(-2) }),
    mk("a4", "Loose task", "todo", 1),
    mk("b1", "Blocked work", "todo", 2, { blocked: true, blockedBy: [{ id: "a1", title: "Write docs" }] }),
    mk("r1", "Rotate keys", "todo", 3, { risk: "high", approvalStatus: "none" }),
    mk("r2", "Tidy readme", "doing", 1, { risk: "medium" }),
  ];
}

beforeEach(() => {
  can = { write: true, delete: false, columns: false };
  serverBlocked = new Set(); cycleWith = new Set(); approveError = null;
  seedPlanningData();
  installPortal();
});
afterEach(() => { render(null, host); sdk.kv.clear(); sdk.handlers.clear(); vi.clearAllMocks(); });

// ---------------------------------------------------------------- milestones

describe("milestones", () => {
  it("filters by milestone, by no milestone, and shows done out of total", async () => {
    await mount();
    expect(titles()).toHaveLength(7);
    const sel = byLabel("Filter by milestone", host) as HTMLSelectElement;
    expect([...sel.options].map((o) => o.textContent)).toEqual(["All milestones", "No milestone", "Release 1.4 · 1/3", "Docs push · 0/0"]);

    await choose(sel, "ms1");
    expect(titles()).toEqual(["Write docs", "Ship build", "Polish copy"]);
    const prog = must(host.querySelector(".ms-prog"), "host.querySelector(\".ms-prog\")");
    expect(prog.textContent).toBe("1/3");
    expect(prog.querySelector(".num")).toBeTruthy();
    expect(prog.getAttribute("aria-label")).toBe("1 of 3 tasks done");
    expect(host.textContent).toContain("3 of 7 tasks");

    await choose(sel, "none");
    expect(titles()).toEqual(["Loose task", "Blocked work", "Rotate keys", "Tidy readme"]);
    await choose(sel, "");
    expect(titles()).toHaveLength(7);
  });

  it("is hidden when the board has no milestones, and an older portal without them still loads the board", async () => {
    milestones = [];
    await mount();
    expect(byLabel("Filter by milestone", host)).toBeNull();
    expect(titles()).toHaveLength(7);
    render(null, host);
    sdk.mini.portal.request.mockImplementation(((impl) => async (a: string, m: string, p: string, b?: any) => { if (/milestones$/.test(p)) throw portalError("not_found", "No such endpoint"); return impl(a, m, p, b); })(must(sdk.mini.portal.request.getMockImplementation(), "sdk.mini.portal.request.getMockImplement")));
    await mount();
    expect(titles()).toHaveLength(7);
    expect(byLabel("Filter by milestone", host)).toBeNull();
  });

  it("shows a quiet milestone badge on cards that have one", async () => {
    await mount();
    const badge = must(must(host.querySelector('[data-task="a1"]'), "host.querySelector('[data-task=\"a1\"]')").querySelector(".t-ms"), "must(host.querySelector('[data-task=\"a1\"");
    expect(badge.textContent).toBe("Release 1.4");
    expect(must(host.querySelector('[data-task="a4"]'), "host.querySelector('[data-task=\"a4\"]')").querySelector(".t-ms")).toBeNull();
  });

  it("a new task made while a milestone is chosen joins it", async () => {
    await mount();
    await choose(byLabel("Filter by milestone", host) as HTMLSelectElement, "ms1");
    sdk.mini.portal.request.mockImplementation(((impl) => async (a: string, m: string, p: string, b?: any) => {
      if (m === "POST" && /\/tasks$/.test(p)) return { task: mk("n1", b.title, b.column ?? "todo", 9, { milestoneId: b.milestoneId }) };
      return impl(a, m, p, b);
    })(must(sdk.mini.portal.request.getMockImplementation(), "sdk.mini.portal.request.getMockImplement")));
    await click(byLabel("Add a task to To do", host));
    await type(host.querySelector('input[aria-label="New task in To do"]') as HTMLInputElement, "Brand new");
    await key("Enter", must(host.querySelector('input[aria-label="New task in To do"]'), "host.querySelector('input[aria-label=\"Ne"));
    await flush();
    expect(must(sent("POST", /\/tasks$/)[0], "sent(\"POST\", /\\/tasks$/)[0]").body).toMatchObject({ title: "Brand new", milestoneId: "ms1" });
  });

  it("refreshes milestone progress only after a confirmed linked Quick Add", async () => {
    await mount();
    await choose(byLabel("Filter by milestone", host) as HTMLSelectElement, "ms1");
    const counts = () => host.querySelector(".ms-prog")?.getAttribute("aria-label");
    const reads = () => sent("GET", /^projects\/prj_1\/milestones$/).length;
    const before = reads();
    const impl = must(sdk.mini.portal.request.getMockImplementation());
    let confirm!: (result: { task: Task }) => void;
    const create = new Promise<{ task: Task }>(resolve => { confirm = resolve; });
    let finish!: (result: { milestones: Milestone[] }) => void;
    const progress = new Promise<{ milestones: Milestone[] }>(resolve => { finish = resolve; });
    sdk.mini.portal.request.mockImplementation(async (a: string, m: string, p: string, b?: { title: string; column: string; milestoneId?: string }) => {
      if (m === "POST" && /\/tasks$/.test(p) && b) {
        return b.milestoneId ? create : { task: mk("unlinked-add", b.title, b.column, 11) };
      }
      if (m === "GET" && p === "projects/prj_1/milestones") return progress;
      return impl(a, m, p, b);
    });
    await click(byLabel("Add a task to To do", host));
    const input = () => must(host.querySelector<HTMLInputElement>('input[aria-label="New task in To do"]'));
    try {
      await type(input(), "Linked review task");
      await key("Enter", input());
      expect(sent("POST", /\/tasks$/)).toEqual([expect.objectContaining({ body: expect.objectContaining({ title: "Linked review task", milestoneId: "ms1" }) })]);
      expect(reads()).toBe(before);
      expect(counts()).toBe("1 of 3 tasks done");
      await act(async () => { confirm({ task: mk("linked-add", "Linked review task", "todo", 10, { milestoneId: "ms1" }) }); });
      await flush();
      expect(titles()).toContain("Linked review task");
      expect(input().value).toBe("");
      expect(reads()).toBe(before + 1);
      expect(counts()).toBe("1 of 3 tasks done");

      await act(async () => { finish({ milestones: milestones.map(m => m.id === "ms1" ? { ...m, totalTasks: 4 } : m) }); });
      await vi.waitFor(() => expect(counts()).toBe("1 of 4 tasks done"));
      await choose(byLabel("Filter by milestone", host) as HTMLSelectElement, "none");
      await type(input(), "Unlinked note task");
      await key("Enter", input());
      await vi.waitFor(() => expect(titles()).toContain("Unlinked note task"));
      expect(reads()).toBe(before + 1);
      expect(sent("POST", /\/tasks$/)).toHaveLength(2);
    } finally {
      await act(async () => {
        confirm({ task: mk("linked-add", "Linked review task", "todo", 10, { milestoneId: "ms1" }) });
        finish({ milestones });
      });
    }
  });

  it("uses the current title and required field for column Quick Add before repaint", async () => {
    const impl = must(sdk.mini.portal.request.getMockImplementation());
    sdk.mini.portal.request.mockImplementation(async (account: string, method: string, path: string, body?: Record<string, unknown>) => {
      if (method === "POST" && /\/tasks$/.test(path)) {
        const sentTask = (body ?? {}) as { title: string; column: string; fields?: Record<string, string> };
        const task = mk("current", sentTask.title, sentTask.column, 9, { fields: sentTask.fields });
        tasks.push(task);
        return { task };
      }
      const value = await impl(account, method, path, body);
      if (method === "GET" && /\/board$/.test(path)) {
        return { ...value, board: { ...value.board, fields: [{ id: "customer", name: "Customer", type: "text", required: true }] } };
      }
      return value;
    });
    await mount();
    await click(byLabel("Add a task to To do", host));
    const title = must(host.querySelector<HTMLInputElement>('input[aria-label="New task in To do"]'));
    const customer = must(host.querySelector<HTMLInputElement>('[id="qa-To_do-customer"]'));
    await type(title, "Previous title");
    await type(customer, "Previous customer");
    const add = [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Add task");
    if (!add) throw new Error("Missing Quick Add button");
    await act(() => {
      title.value = "Current title";
      title.dispatchEvent(new Event("input", { bubbles: true }));
      customer.value = "Current customer";
      customer.dispatchEvent(new Event("input", { bubbles: true }));
      add.click();
      add.click();
    });
    await flush();
    expect(sent("POST", /\/tasks$/).map(r => r.body)).toEqual([
      expect.objectContaining({ title: "Current title", column: "todo", fields: { customer: "Current customer" } }),
    ]);
  });

  it.each(["view button", "view shortcut"] as const)("protects an unsent column Quick Add draft on %s", async trigger => {
    const impl = must(sdk.mini.portal.request.getMockImplementation());
    sdk.mini.portal.request.mockImplementation(async (account: string, method: string, path: string, body?: Record<string, unknown>) => {
      const value = await impl(account, method, path, body);
      return method === "GET" && /\/board$/.test(path)
        ? { ...value, board: { ...value.board, fields: [{ id:"customer", name:"Customer", type:"text", required:true }] } }
        : value;
    });
    await mount();
    await click(byLabel("Add a task to To do", host));
    const title = must(host.querySelector<HTMLInputElement>('input[aria-label="New task in To do"]'));
    const customer = must(host.querySelector<HTMLInputElement>('[id="qa-To_do-customer"]'));
    const rawTitle = trigger === "view shortcut" ? "" : "  Unsent customer review  ";
    const rawCustomer = "  Acme research  ";
    await type(title, rawTitle);
    await type(customer, rawCustomer);
    const tabs = () => must(host.querySelector('[role="tablist"][aria-label="View"]'));
    const selected = () => tabs().querySelector('[aria-selected="true"]')?.textContent?.trim();
    const review = () => host.querySelector('[aria-label="Switch view with an unsent task"]');
    const target = trigger === "view button" ? "Timeline" : "Table";
    const attempt = () => trigger === "view button" ? click(button(target, tabs())) : key("v");
    const preferences = () => sdk.mini.kv.set.mock.calls.filter(([key]) => key === "teamboard.view.prj_1");
    const mutations = () => seen().filter(r => r.method !== "GET");

    await attempt();
    expect(selected()).toBe("Board");
    expect(review()?.textContent).toContain(`switch to ${target}`);
    expect(title.value).toBe(rawTitle);
    expect(customer.value).toBe(rawCustomer);
    await click(button("Keep editing", must(review())));
    expect(review()).toBeNull();
    expect(host.querySelector('input[aria-label="New task in To do"]')).toBe(title);
    expect(title.value).toBe(rawTitle);
    expect(customer.value).toBe(rawCustomer);
    expect(document.activeElement).toBe(title);
    expect(preferences()).toEqual([]);

    await attempt();
    const stale = must(button("Discard and switch", must(review())));
    const other = target === "Table" ? "Timeline" : "Table";
    await click(button(other, tabs()));
    expect(review()?.textContent).toContain(`switch to ${other}`);
    await click(stale);
    expect(selected()).toBe("Board");
    expect(review()?.textContent).toContain(`switch to ${other}`);
    await click(button("Keep editing", must(review())));

    await attempt();
    const changed = must(button("Discard and switch", must(review())));
    await act(() => {
      customer.value = "  A newer note  ";
      customer.dispatchEvent(new Event("input", { bubbles:true }));
      changed.click();
    });
    expect(selected()).toBe("Board");
    expect(customer.value).toBe("  A newer note  ");
    expect(title.value).toBe(rawTitle);
    expect(preferences()).toEqual([]);
    expect(mutations()).toEqual([]);

    await attempt();
    await click(button("Discard and switch", must(review())));
    expect(selected()).toBe(target);
    expect(review()).toBeNull();
    expect(title.isConnected).toBe(false);
    expect(preferences()).toEqual([["teamboard.view.prj_1", { view:target.toLowerCase(), sort:null }, ctx.workspace]]);
    expect(mutations()).toEqual([]);
  });

  it.each(["title", "required field", "composition"] as const)("keeps the original Quick Add column with an unfinished %s", async draft => {
    const impl = must(sdk.mini.portal.request.getMockImplementation());
    sdk.mini.portal.request.mockImplementation(async (account: string, method: string, path: string, body?: Record<string, unknown>) => {
      const value = await impl(account, method, path, body);
      return method === "GET" && /\/board$/.test(path)
        ? { ...value, board: { ...value.board, fields: [{ id:"customer", name:"Customer", type:"text", required:true }] } }
        : value;
    });
    await mount();
    const draftInput = (column: string) => host.querySelector<HTMLInputElement>(`input[aria-label="New task in ${column}"]`);
    await click(byLabel("Add a task to To do", host));
    const title = must(draftInput("To do"));
    const customer = must(host.querySelector<HTMLInputElement>('[id="qa-To_do-customer"]'));
    const rawTitle = draft === "title" ? "  Plan with my teammate  " : "";
    const rawCustomer = draft === "required field" ? "  Acme research  " : "";
    await type(title, rawTitle);
    await type(customer, rawCustomer);
    tasks.push(mk("teammate-new", "New card from a teammate", "doing", 3));
    await click(byLabel("Refresh board", host));
    expect(titles()).toContain("New card from a teammate");

    const target = must(byLabel("Add a task to Doing", host));
    target.focus();
    if (draft === "composition") await act(() => {
      title.dispatchEvent(new CompositionEvent("compositionstart", { bubbles:true }));
    });
    const requests = seen().length;
    await click(target);
    expect(draftInput("To do"), "the original Quick Add stays mounted").toBe(title);
    expect(draftInput("Doing")).toBeNull();
    expect(customer.value).toBe(rawCustomer);
    expect(title.value).toBe(rawTitle);
    if (draft !== "composition") expect(document.activeElement).toBe(title);
    expect(sdk.mini.ui.toast).toHaveBeenCalledWith("Finish this task draft or choose Done before adding in another column.");
    expect(seen()).toHaveLength(requests);

    if (draft === "composition") {
      await act(() => {
        title.value = "設計レビュー";
        title.dispatchEvent(new CompositionEvent("compositionend", { bubbles:true }));
      });
      expect(title.value).toBe("設計レビュー");
    }
    await click(button("Done", must(title.parentElement)));
    await click(target);
    expect(draftInput("To do")).toBeNull();
    expect(must(draftInput("Doing")).value).toBe("");

    await click(byLabel("Add a task to Review", host));
    expect(draftInput("Doing")).toBeNull();
    expect(must(draftInput("Review")).value).toBe("");
    expect(seen()).toHaveLength(requests);
    expect(sdk.mini.kv.set).not.toHaveBeenCalled();
  });

  it("does not click Add task through an unfinished Quick Add title", async () => {
    await mount();
    await click(byLabel("Add a task to To do", host));
    const input = must(host.querySelector<HTMLInputElement>('input[aria-label="New task in To do"]'));
    const add = must(button("Add task", must(input.parentElement)));
    await type(input, "設");
    await act(() => {
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles:true }));
      add.click();
    });
    expect(sent("POST", /\/tasks$/)).toEqual([]);
    expect(add.disabled).toBe(true);
    expect(input.value).toBe("設");
    await act(() => {
      input.value = "設計レビュー";
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles:true }));
    });
    expect(sent("POST", /\/tasks$/)).toEqual([]);
    await act(async () => { add.click(); add.click(); });
    expect(sent("POST", /\/tasks$/)).toEqual([
      expect.objectContaining({ body: expect.objectContaining({ title:"設計レビュー", column:"todo" }) }),
    ]);
  });

  it("column quick add keeps composing text private and claims one attempt until it settles", async () => {
    await mount();
    let refuse!: (error: Error) => void;
    const first = new Promise((_, reject) => { refuse = reject; });
    let attempts = 0;
    const impl = must(sdk.mini.portal.request.getMockImplementation());
    sdk.mini.portal.request.mockImplementation(async (account: string, method: string, path: string, body?: { title: string; column: string }) => {
      if (method !== "POST" || !/\/tasks$/.test(path)) return impl(account, method, path, body);
      if (++attempts === 1) return first;
      const made = mk("n1", body?.title ?? "", body?.column ?? "", 9);
      tasks.push(made);
      return { task: made };
    });
    await click(byLabel("Add a task to To do", host));
    const input = host.querySelector<HTMLInputElement>('input[aria-label="New task in To do"]')!;
    const press = (init: KeyboardEventInit, keyCode?: number) => {
      const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
      if (keyCode !== undefined) Object.defineProperty(event, "keyCode", { value: keyCode });
      input.dispatchEvent(event);
      return event.defaultPrevented;
    };
    await type(input, "確認する");
    await act(() => {
      expect(press({ key: "Enter", isComposing: true })).toBe(false);
      expect(press({ key: "Escape" }, 229)).toBe(false);
      expect(press({ key: "Enter", repeat: true })).toBe(true);
    });
    expect(input.value).toBe("確認する");
    expect(input.isConnected).toBe(true);
    expect(attempts).toBe(0);

    const add = button("Add task", must(input.parentElement));
    const done = button("Done", must(input.parentElement));
    await act(() => { press({ key: "Enter" }); add.click(); done.click(); });
    expect(attempts).toBe(1);
    expect(done.disabled).toBe(true);
    expect(input.isConnected).toBe(true);
    await click(byLabel("Add a task to Doing", host));
    expect(host.querySelector('input[aria-label="New task in Doing"]')).toBeNull();
    expect(input.isConnected).toBe(true);
    await click(button("Table", host));
    expect(host.querySelector('[aria-label="Board columns"]')).not.toBeNull();
    expect(input.isConnected).toBe(true);
    expect(host.querySelector("[aria-live]")?.textContent).toContain("Wait for the task creation");
    await act(async () => { refuse(new Error("Fixture declined the first create")); });
    await vi.waitFor(() => expect(add.disabled).toBe(false));
    expect(input.value).toBe("確認する");
    expect(titles()).not.toContain("確認する");
    add.focus();
    await click(add);
    expect(attempts).toBe(2);
    expect(titles().filter(title => title === "確認する")).toHaveLength(1);
    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);
    await click(byLabel("Add a task to Doing", host));
    expect(host.querySelector('input[aria-label="New task in Doing"]')).not.toBeNull();
    await click(button("Table", host));
    expect(host.querySelector('[aria-label="Board columns"]')).toBeNull();
  });

  it("manages milestones in a sheet: add one, change one, delete one", async () => {
    await mount();
    await click(byLabel("Manage milestones", host));
    expect(must(sheet(), "sheet()").textContent).toContain("Release 1.4");
    expect(must(sheet(), "sheet()").textContent).toContain("1/3");

    await click(button("New milestone", must(sheet(), "sheet()")));
    await type(document.getElementById("ms-title") as HTMLInputElement, "Beta");
    await type(document.querySelector('[aria-label="Target date"]') as HTMLInputElement, "2026-12-15");
    await click(button("Add milestone", must(sheet(), "sheet()")));
    expect(must(sent("POST", /milestones$/)[0], "sent(\"POST\", /milestones$/)[0]").body).toEqual({ title: "Beta", dueDate: "2026-12-15" });
    expect(must(sheet(), "sheet()").textContent).toContain("Beta"); // back on the refreshed list
    expect(must(sheet(), "sheet()").textContent).toContain("Target Dec 15");

    await click([...must(sheet(), "sheet()").querySelectorAll(".ms-row")].find((r) => r.textContent?.includes("Release 1.4")));
    await type(document.getElementById("ms-title") as HTMLInputElement, "Release 1.4.1");
    await choose(document.getElementById("ms-status") as HTMLSelectElement, "closed");
    const teammateDate = "2040-04-12";
    must(milestones.find(m => m.id === "ms1"), "fixture milestone").dueDate = teammateDate;
    await click(button("Save", must(sheet(), "sheet()")));
    expect(sent("PATCH", /^milestones\/ms1$/).map(write => write.body)).toEqual([{ title: "Release 1.4.1", status: "closed" }]);
    expect(milestones.find(m => m.id === "ms1")?.dueDate).toBe(teammateDate);
    expect(must(sheet(), "sheet()").textContent).toContain("Closed");

    await click([...must(sheet(), "sheet()").querySelectorAll(".ms-row")].find((r) => r.textContent?.includes("Docs push")));
    await click(button("Delete", must(sheet(), "sheet()")));
    expect(must(dialog(), "dialog()").textContent).toContain("Its tasks stay on the board");
    await click(button("Delete", must(dialog(), "dialog()")));
    expect(sent("DELETE", /^milestones\/ms2$/)).toHaveLength(1);
    expect(must(sheet(), "sheet()").textContent).not.toContain("Docs push");
  });

  it("a person who cannot edit sees milestones but no way to change them", async () => {
    can = { write: false, delete: false, columns: false };
    await mount();
    await click(byLabel("Manage milestones", host));
    expect(button("New milestone", must(sheet(), "sheet()"))).toBeUndefined();
    await click(must(sheet(), "sheet()").querySelector(".ms-row"));
    expect((document.getElementById("ms-title") as HTMLInputElement).readOnly).toBe(true);
    expect(button("Save", must(sheet(), "sheet()"))).toBeUndefined();
    expect(button("Delete", must(sheet(), "sheet()"))).toBeUndefined();
  });

  it("sets and clears the milestone of a task in its sheet", async () => {
    await mount();
    await openTask("a4");
    const sel = document.getElementById("ts-ms") as HTMLSelectElement;
    expect([...sel.options].map((o) => o.textContent)).toEqual(["No milestone", "Release 1.4 · 1/3", "Docs push · 0/0"]);
    await choose(sel, "ms1");
    await click(button("Save", must(sheet(), "sheet()")));
    expect(must(sent("PATCH", /^tasks\/a4$/)[0], "sent(\"PATCH\", /^tasks\\/a4$/)[0]").body).toMatchObject({ milestoneId: "ms1" });
    expect(host.querySelector('[data-task="a4"] .t-ms')?.textContent).toBe("Release 1.4");

    await openTask("a1");
    await choose(document.getElementById("ts-ms") as HTMLSelectElement, "");
    await click(button("Save", must(sheet(), "sheet()")));
    expect(must(sent("PATCH", /^tasks\/a1$/)[0], "sent(\"PATCH\", /^tasks\\/a1$/)[0]").body).toMatchObject({ milestoneId: null });
  });

  it("adds a Milestone column to the table that sorts", async () => {
    await mount();
    await key("v");
    const heads = [...host.querySelectorAll("th")].map((th) => th.textContent?.trim());
    expect(heads).toContain("Milestone");
    const order = () => [...host.querySelectorAll("tbody .tv-open")].map((n) => n.textContent);
    expect(host.querySelector('tbody tr .tv-c-ms .t-ms')?.textContent).toBe("Release 1.4");
    await click([...host.querySelectorAll("th .tv-sort")].find((b) => b.textContent?.includes("Milestone")));
    expect(order().slice(0, 3).sort()).toEqual(["Polish copy", "Ship build", "Write docs"]); // the three of Release 1.4 first
    expect(order().slice(3)).toHaveLength(4); // the rest, undated, last
    await click([...host.querySelectorAll("th .tv-sort")].find((b) => b.textContent?.includes("Milestone")));
    expect(order().slice(0, 3).sort()).toEqual(["Polish copy", "Ship build", "Write docs"]); // descending: still before the ones with none
  });
});

// ---------------------------------------------------------------- blockers

describe("blockers in the task sheet", () => {
  it("lists what a task is blocked by and removes a blocker with a labelled button", async () => {
    await mount();
    await openTask("b1");
    const panel = must(must(sheet(), "sheet()").querySelector('[aria-label="Blocked by"]'), "must(sheet(), \"sheet()\").querySelector('");
    expect(panel.textContent).toContain("Write docs");
    await click(byLabel("Remove blocker Write docs", panel));
    expect(sent("DELETE", /^tasks\/b1\/dependencies\/a1$/)).toHaveLength(1);
    expect(panel.textContent).toContain("Nothing is holding this task up.");
    expect(must(host.querySelector('[data-task="b1"]'), "host.querySelector('[data-task=\"b1\"]')").textContent).not.toContain("Blocked by");
  });

  it("searches the board for a blocker and adds the one picked", async () => {
    await mount();
    await openTask("a4");
    const panel = must(must(sheet(), "sheet()").querySelector('[aria-label="Blocked by"]'), "must(sheet(), \"sheet()\").querySelector('");
    expect(panel.textContent).toContain("Nothing is holding this task up.");
    const find = byLabel("Find a task that blocks this one", panel) as HTMLInputElement;
    await type(find, "polish");
    const picks = [...panel.querySelectorAll(".dep-opt")].map((b) => b.textContent);
    expect(picks).toEqual(["Polish copy"]);
    await type(find, "loose"); // itself is never offered
    expect(panel.textContent).toContain("No other task matches.");
    await type(find, "ship");
    await click(panel.querySelector(".dep-opt"));
    expect(must(sent("POST", /^tasks\/a4\/dependencies$/)[0], "sent(\"POST\", /^tasks\\/a4\\/dependencies$/").body).toEqual({ dependsOnTaskId: "a2" });
    expect(must(panel.querySelector(".dep-list"), "panel.querySelector(\".dep-list\")").textContent).toContain("Ship build");
    expect(must(host.querySelector('[data-task="a4"]'), "host.querySelector('[data-task=\"a4\"]')").textContent).toContain("Blocked by"); // the card is flagged at once
  });

  it("keeps a new blocker search typed while the previous blocker is saving", async () => {
    let confirm!: () => void;
    const reply = new Promise<void>(resolve => { confirm = resolve; });
    const request = must(sdk.mini.portal.request.getMockImplementation());
    sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
      if (method === "POST" && path === "tasks/a4/dependencies" && body.dependsOnTaskId === "a2") await reply;
      return request(account, method, path, body);
    });
    await mount();
    await click(host.querySelector('[data-task="a4"]'));
    const panel = await vi.waitFor(() => must(sheet()?.querySelector('[aria-label="Blocked by"]')));
    const search = must(panel.querySelector<HTMLInputElement>('input[type="search"]'));
    await type(search, "ship");
    await click(panel.querySelector(".dep-opt"));
    expect(sent("POST", /^tasks\/a4\/dependencies$/)).toHaveLength(1);
    await type(search, "write docs");
    await act(async () => confirm());
    await flush();
    expect(search.value).toBe("write docs");
    expect(panel.querySelector(".dep-list")?.textContent).toContain("Ship build");
    expect(panel.querySelector(".dep-opt")?.textContent).toBe("Write docs");
    await click(panel.querySelector(".dep-opt"));
    expect(sent("POST", /^tasks\/a4\/dependencies$/).map(entry => entry.body.dependsOnTaskId)).toEqual(["a2", "a1"]);
    expect(search.value).toBe("");
  });

  it("does not add a blocker from the previous search before the results repaint", async () => {
    await mount();
    await openTask("a4");
    const panel = await vi.waitFor(() => must(sheet()?.querySelector('[aria-label="Blocked by"]')));
    const search = must(panel.querySelector<HTMLInputElement>('input[type="search"]'));
    await type(search, "ship");
    const stale = must(panel.querySelector<HTMLButtonElement>(".dep-opt"));
    expect(stale.textContent).toBe("Ship build");
    await act(async () => {
      search.value = "write docs";
      search.dispatchEvent(new Event("input", { bubbles: true }));
      stale.click();
    });
    expect(sent("POST", /^tasks\/a4\/dependencies$/)).toEqual([]);
    const current = must(panel.querySelector<HTMLButtonElement>(".dep-opt"));
    expect(current.textContent).toBe("Write docs");
    await click(current);
    expect(sent("POST", /^tasks\/a4\/dependencies$/).map(entry => entry.body.dependsOnTaskId)).toEqual(["a1"]);
  });

  it("does not overlap adding and removing task blockers", async () => {
    await mount();
    await click(host.querySelector('[data-task="b1"]'));
    const panel = await vi.waitFor(() => must(sheet()?.querySelector('[aria-label="Blocked by"]')));
    const find = must(byLabel("Find a task that blocks this one", panel)) as HTMLInputElement;
    await type(find, "ship");
    const add = must(panel.querySelector<HTMLButtonElement>(".dep-opt"));
    const remove = must(byLabel("Remove blocker Write docs", panel)) as HTMLButtonElement;
    await act(async () => { add.click(); remove.click(); });
    expect(sent("POST", /^tasks\/b1\/dependencies$/)).toHaveLength(1);
    expect(sent("DELETE", /^tasks\/b1\/dependencies\/a1$/)).toHaveLength(0);
    expect(panel.textContent).toContain("Write docs");
    expect(panel.textContent).toContain("Ship build");
    const ready = await vi.waitFor(() => {
      const control = must(byLabel("Remove blocker Write docs", must(sheet()))) as HTMLButtonElement;
      expect(control.disabled).toBe(false);
      return control;
    });
    await click(ready);
    expect(sent("DELETE", /^tasks\/b1\/dependencies\/a1$/)).toHaveLength(1);
    expect(sheet()?.textContent).not.toContain("Write docs");
    expect(sheet()?.textContent).toContain("Ship build");
  });

  it("offers a valid blocker but not another matching task that already waits on this task through a chain", async () => {
    tasks.push(
      mk("pack", "Release checklist", "todo", 4, { blockedBy: [{ id: "b1", title: "Blocked work", done: true }] }),
      mk("copy", "Release checklist copy", "todo", 5),
    );
    await mount();
    await openTask("a1");
    const panel = must(must(sheet(), "sheet").querySelector('[aria-label="Blocked by"]'), "control");
    await type(byLabel("Find a task that blocks this one", panel) as HTMLInputElement, "release checklist");
    const picks = [...panel.querySelectorAll(".dep-opt")];
    expect(picks.map((b) => b.textContent)).toEqual(["Release checklist copy"]);
    expect(sent("POST", /dependencies/)).toEqual([]);
    await click(picks[0]);
    expect(sent("POST", /dependencies/)).toEqual([{ method: "POST", path: "tasks/a1/dependencies", body: { dependsOnTaskId: "copy" } }]);
  });

  it("does not offer a task that already waits on this one, and says a loop in plain words", async () => {
    await mount();
    await openTask("a1");
    const panel = must(must(sheet(), "sheet()").querySelector('[aria-label="Blocked by"]'), "must(sheet(), \"sheet()\").querySelector('");
    await type(byLabel("Find a task that blocks this one", panel) as HTMLInputElement, "blocked");
    expect(panel.querySelector(".dep-opt")).toBeNull(); // b1 waits on a1
    cycleWith.add("a2");
    await type(byLabel("Find a task that blocks this one", panel) as HTMLInputElement, "ship");
    await click(panel.querySelector(".dep-opt"));
    const alert = must(panel.querySelector('[role="alert"]'), "panel.querySelector('[role=\"alert\"]')");
    expect(alert.textContent).toContain("That would make a loop");
    expect(alert.textContent).toContain("Choose a different blocker.");
    expect(panel.querySelector(".dep-list")).toBeNull(); // nothing was added
  });

  it("shows blockers to a reader without the means to change them", async () => {
    can = { write: false, delete: false, columns: false };
    await mount();
    await openTask("b1");
    const panel = must(must(sheet(), "sheet()").querySelector('[aria-label="Blocked by"]'), "must(sheet(), \"sheet()\").querySelector('");
    expect(panel.textContent).toContain("Write docs");
    expect(byLabel("Remove blocker Write docs", panel)).toBeNull();
    expect(byLabel("Find a task that blocks this one", panel)).toBeNull();
    await openTask("a4").catch(() => {});
  });
});

describe("the blocked-move gate", () => {
  it("asks before a blocked task leaves the first column with Alt+Arrow: Cancel keeps it, Move anyway forces it", async () => {
    await mount();
    const card = host.querySelector('[data-task="b1"]') as HTMLElement;
    await key("ArrowRight", card, { altKey: true });
    await flush();
    expect(sent("POST", /\/move$/)).toHaveLength(0); // nothing was sent
    const d = must(dialog(), "dialog()");
    expect(d.textContent).toContain("Move a blocked task?");
    expect(d.textContent).toContain("Blocked work");
    expect(d.textContent).toContain("Write docs");
    expect(d.textContent).toContain("Doing");
    expect(must(host.querySelector(".tb-cols .col:nth-child(1)"), "host.querySelector(\".tb-cols .col:nth-ch").textContent).toContain("Blocked work"); // still in To do

    const stale = must(button("Move anyway", d));
    await act(async () => { must(button("Cancel", d)).click(); stale.click(); });
    expect(dialog()).toBeNull();
    expect(sent("POST", /\/move$/)).toHaveLength(0);

    await key("ArrowRight", must(host.querySelector('[data-task="b1"]'), "host.querySelector('[data-task=\"b1\"]')"), { altKey: true });
    await flush();
    await click(button("Move anyway", must(dialog(), "dialog()")));
    expect(dialog()).toBeNull();
    expect(must(sent("POST", /^tasks\/b1\/move$/)[0], "sent(\"POST\", /^tasks\\/b1\\/move$/)[0]").body).toEqual({ column: "doing", index: undefined, force: true });
    expect(must(host.querySelector(".tb-cols .col:nth-child(2)"), "host.querySelector(\".tb-cols .col:nth-ch").textContent).toContain("Blocked work");
    expect(must(host.querySelector(".tb-undo"), "host.querySelector(\".tb-undo\")").textContent).toContain("Moved to Doing");
  });

  it("does not undo over a teammate move that the Board has already shown", async () => {
    await mount();
    await key("ArrowRight", must(host.querySelector('[data-task="a4"]'), "Loose task"), { altKey: true });
    await flush();
    expect(sent("POST", /^tasks\/a4\/move$/)).toHaveLength(1);
    expect(host.querySelector(".tb-undo")).not.toBeNull();
    must(tasks.find(t => t.id === "a4"), "fixture task").column = "review";
    await click(byLabel("Refresh board", host));
    expect(host.querySelector('.tb-cols .col:nth-child(3) [data-task="a4"]')).not.toBeNull();
    await click(host.querySelector(".tb-undo-btn"));
    expect(sent("POST", /^tasks\/a4\/move$/)).toHaveLength(1);
    expect(host.querySelector('.tb-cols .col:nth-child(3) [data-task="a4"]')).not.toBeNull();
    expect(host.querySelector(".tb-undo")).toBeNull();
  });

  it("undoes a still-current move only once on rapid repeated activation", async () => {
    await mount();
    await key("ArrowRight", must(host.querySelector('[data-task="a4"]'), "Loose task"), { altKey: true });
    await flush();
    const undo = must(host.querySelector<HTMLButtonElement>(".tb-undo-btn"), "Undo move");
    await act(async () => { undo.click(); undo.click(); });
    await flush();
    const moves = sent("POST", /^tasks\/a4\/move$/);
    expect(moves.map(move => move.body.column)).toEqual(["doing", "todo"]);
    expect(host.querySelector('.tb-cols .col:nth-child(1) [data-task="a4"]')).not.toBeNull();
  });

  it("requires fresh review when a blocked task changes columns before Move anyway", async () => {
    await mount();
    await key("ArrowRight", must(host.querySelector('[data-task="b1"]'), "blocked task"), { altKey: true });
    await flush();
    expect(dialog()?.textContent).toContain("Move a blocked task?");
    expect(sent("POST", /^tasks\/b1\/move$/)).toHaveLength(0);

    must(tasks.find(t => t.id === "b1"), "fixture task").column = "review";
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 1000);
    try { await act(async () => { window.dispatchEvent(new Event("focus")); }); }
    finally { clock.mockRestore(); }
    await flush();
    expect(host.querySelector('.tb-cols .col:nth-child(3) [data-task="b1"]')).not.toBeNull();
    await click(button("Move anyway", must(dialog(), "original blocked confirmation")));
    expect(sent("POST", /^tasks\/b1\/move$/)).toHaveLength(0);
    expect(host.querySelector('.tb-cols .col:nth-child(3) [data-task="b1"]')).not.toBeNull();
    expect(sdk.mini.ui.toast).toHaveBeenCalledWith("The task changed columns. Review its current status before moving it.");
    expect(dialog()).toBeNull();
  });

  it.each(["added blocker", "same-title replacement", "now unblocked", "same blocker IDs"] as const)(
    "checks observed blockers before forcing the same Board move: %s", async update => {
      const card = () => must(host.querySelector<HTMLElement>('[data-task="b1"]'), "blocked task");
      const item = must(tasks.find(t => t.id === "b1"), "fixture task");
      const first = must(item.blockedBy?.[0], "original blocker");
      const second = { id: "a2", title: "Ship build" };
      if (update === "same blocker IDs") item.blockedBy = [first, second];
      if (update === "same-title replacement") {
        tasks.push(mk("same-title-task", first.title, "todo", 5));
      }

      await mount();
      await key("ArrowRight", card(), { altKey: true });
      await flush();
      const old = must(dialog(), "original blocked move");
      const force = must(button("Move anyway", old));
      expect(old.textContent).toContain(first.title);
      expect(sent("POST", /^tasks\/b1\/move$/)).toHaveLength(0);

      item.notes = "Independent teammate update";
      item.updatedAt++;
      item.blockedBy = update === "added blocker" ? [first, second]
        : update === "same-title replacement" ? [{ ...first, id: "same-title-task" }]
        : update === "now unblocked" ? []
        : [second, first];
      item.blocked = update !== "now unblocked";
      const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 1000);
      try { await act(async () => { window.dispatchEvent(new Event("focus")); }); }
      finally { clock.mockRestore(); }
      await flush();
      const current = must(host.querySelector<HTMLElement>('.tb-cols .col:nth-child(1) [data-task="b1"]'), "still in To do");
      expect(current).toBe(card());
      expect(dialog()).toBe(old);
      if (update === "added blocker") expect(old.textContent).not.toContain(second.title);

      await act(async () => { force.click(); force.click(); });
      await flush();
      expect(dialog()).toBeNull();
      const firstAttempt = sent("POST", /^tasks\/b1\/move$/);
      if (update === "same blocker IDs") {
        expect(firstAttempt.map(move => move.body)).toEqual([{ column: "doing", index: undefined, force: true }]);
        expect(item.column).toBe("doing");
        return;
      }
      expect.soft(firstAttempt, "a stale force move must not pass the changed blocker review").toEqual([]);
      expect.soft(item.column).toBe("todo");
      expect.soft(sdk.mini.ui.toast).toHaveBeenCalledWith("The task’s blockers changed. Review them before moving this task.");
      if (firstAttempt.length) return;

      await key("ArrowRight", card(), { altKey: true });
      await flush();
      if (update === "now unblocked") {
        expect(dialog()).toBeNull();
      } else {
        const fresh = must(dialog(), "fresh blocker review");
        expect(fresh.textContent).toContain(update === "added blocker" ? second.title : first.title);
        expect(sent("POST", /^tasks\/b1\/move$/)).toHaveLength(0);
        await click(button("Move anyway", fresh));
      }
      const moves = sent("POST", /^tasks\/b1\/move$/);
      expect(moves.map(move => move.body)).toEqual([update === "now unblocked"
        ? { column: "doing", index: undefined }
        : { column: "doing", index: undefined, force: true }]);
      expect(item.column).toBe("doing");
    },
  );

  it("asks from the table's status select too", async () => {
    await mount();
    await key("v");
    await choose(host.querySelector('select[aria-label="Status of Blocked work"]') as HTMLSelectElement, "review");
    await flush();
    expect(must(dialog(), "dialog()").textContent).toContain("Move a blocked task?");
    expect(must(dialog(), "dialog()").textContent).toContain("Review");
    await click(button("Move anyway", must(dialog(), "dialog()")));
    expect(must(sent("POST", /^tasks\/b1\/move$/)[0], "sent(\"POST\", /^tasks\\/b1\\/move$/)[0]").body).toMatchObject({ column: "review", force: true });
  });

  it("does not ask for a task that is not blocked, nor for moving within the first column or backwards", async () => {
    await mount();
    await key("ArrowRight", must(host.querySelector('[data-task="a4"]'), "host.querySelector('[data-task=\"a4\"]')"), { altKey: true });
    await flush();
    expect(dialog()).toBeNull();
    expect(must(sent("POST", /^tasks\/a4\/move$/)[0], "sent(\"POST\", /^tasks\\/a4\\/move$/)[0]").body).toEqual({ column: "doing", index: undefined });
    await key("ArrowDown", must(host.querySelector('[data-task="b1"]'), "host.querySelector('[data-task=\"b1\"]')"), { altKey: true }); // reorder inside To do
    await flush();
    expect(dialog()).toBeNull();
  });

  it("when only the portal knows a task is blocked (409), the move is taken back and the same question is asked", async () => {
    serverBlocked.add("a4");
    await mount();
    await key("ArrowRight", must(host.querySelector('[data-task="a4"]'), "host.querySelector('[data-task=\"a4\"]')"), { altKey: true });
    await flush();
    expect(sent("POST", /^tasks\/a4\/move$/)).toHaveLength(1);
    expect(must(dialog(), "dialog()").textContent).toContain("Security sign-off");
    expect(must(host.querySelector(".tb-cols .col:nth-child(1)"), "host.querySelector(\".tb-cols .col:nth-ch").textContent).toContain("Loose task"); // the optimistic move was undone
    expect(host.querySelector(".tb-undo")).toBeNull();
    expect(sdk.mini.ui.toast).not.toHaveBeenCalled();
    await click(button("Move anyway", must(dialog(), "dialog()")));
    expect(must(sent("POST", /^tasks\/a4\/move$/)[1], "sent(\"POST\", /^tasks\\/a4\\/move$/)[1]").body).toMatchObject({ column: "doing", force: true });
    expect(must(host.querySelector(".tb-cols .col:nth-child(2)"), "host.querySelector(\".tb-cols .col:nth-ch").textContent).toContain("Loose task");
  });

  it("asks when a blocked task is moved by saving its status in the sheet, and saves again with force", async () => {
    await mount();
    await openTask("b1");
    await choose(document.getElementById("ts-col") as HTMLSelectElement, "doing");
    await click(button("Save", must(sheet(), "sheet()")));
    expect(must(sent("PATCH", /^tasks\/b1$/)[0], "sent(\"PATCH\", /^tasks\\/b1$/)[0]").body).toMatchObject({ column: "doing" });
    expect(must(dialog(), "dialog()").textContent).toContain("Write docs");
    await click(button("Move anyway", must(dialog(), "dialog()")));
    expect(must(sent("PATCH", /^tasks\/b1$/)[1], "sent(\"PATCH\", /^tasks\\/b1$/)[1]").body).toMatchObject({ column: "doing", force: true });
    expect(sheet()).toBeNull(); // saved and closed
  });

  it("drag and drop goes through the same gate", async () => {
    await mount();
    const card = host.querySelector('[data-task="b1"]') as HTMLElement;
    const dt = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    // Preact listens for "dragstart" where the DOM has ondragstart, and "DragStart" where it does not (happy-dom): fire both
    const fire = async (el: Element, name: string) => {
      for (const type of new Set([name.toLowerCase(), name])) { const e = new Event(type, { bubbles: true, cancelable: true }); Object.assign(e, { dataTransfer: dt, clientY: 0 }); await act(async () => { el.dispatchEvent(e); }); }
    };
    await fire(card, "DragStart");
    const doing = must(host.querySelector(".tb-cols .col:nth-child(2)"), "host.querySelector(\".tb-cols .col:nth-ch");
    await fire(doing, "DragOver");
    await fire(doing, "Drop");
    await flush();
    expect(must(dialog(), "dialog()").textContent).toContain("Move a blocked task?");
    expect(sent("POST", /\/move$/)).toHaveLength(0);
    await click(button("Move anyway", must(dialog(), "dialog()")));
    expect(must(sent("POST", /^tasks\/b1\/move$/)[0], "sent(\"POST\", /^tasks\\/b1\\/move$/)[0]").body).toMatchObject({ column: "doing", force: true });
  });

  it("a member who cannot force is told why the task stays, with its blockers, and is not offered Move anyway", async () => {
    can = { write: true, delete: false, columns: false, force: false };
    await mount();
    await key("ArrowRight", must(host.querySelector('[data-task="b1"]'), "host.querySelector('[data-task=\"b1\"]')"), { altKey: true });
    await flush();
    const d = must(dialog(), "dialog()");
    expect(d.textContent).toContain("This task is blocked");
    expect(d.textContent).toContain("Write docs");
    expect(d.textContent).toContain("A project manager or admin can start it");
    expect(button("Move anyway", d)).toBeUndefined();
    await click(button("OK", d));
    expect(dialog()).toBeNull();
    expect(sent("POST", /\/move$/)).toHaveLength(0);
    expect(must(host.querySelector(".tb-cols .col:nth-child(1)"), "host.querySelector(\".tb-cols .col:nth-ch").textContent).toContain("Blocked work");
  });

  it("the same in the sheet: the save is refused with the blocker reason, not a generic error", async () => {
    can = { write: true, delete: false, columns: false, force: false };
    await mount();
    await openTask("b1");
    await choose(document.getElementById("ts-col") as HTMLSelectElement, "doing");
    await click(button("Save", must(sheet(), "sheet()")));
    const d = must(dialog(), "dialog()");
    expect(d.textContent).toContain("This task is blocked");
    expect(d.textContent).toContain("Write docs");
    expect(button("Move anyway", d)).toBeUndefined();
    expect(sent("PATCH", /^tasks\/b1$/)).toHaveLength(1);
  });

  it("when an older portal does not say and then refuses the override, the board explains instead of asking again", async () => {
    // the board believes the reader may force (no `can.force`), the portal turns the forced move down all the same
    can = { write: true, delete: false, columns: false };
    serverBlocked.add("a4");
    await mount();
    can = { ...can, force: false }; // only the fake portal learns it; the board's copy has no `force`
    await key("ArrowRight", must(host.querySelector('[data-task="a4"]'), "host.querySelector('[data-task=\"a4\"]')"), { altKey: true });
    await flush();
    await click(button("Move anyway", must(dialog(), "dialog()")));
    expect(must(sent("POST", /^tasks\/a4\/move$/)[1], "sent(\"POST\", /^tasks\\/a4\\/move$/)[1]").body).toMatchObject({ force: true });
    const d = must(dialog(), "dialog()");
    expect(d.textContent).toContain("This task is blocked");
    expect(d.textContent).toContain("Security sign-off");
    expect(button("Move anyway", d)).toBeUndefined();
    await click(button("OK", d));
    expect(dialog()).toBeNull();
    expect(must(host.querySelector(".tb-cols .col:nth-child(1)"), "host.querySelector(\".tb-cols .col:nth-ch").textContent).toContain("Loose task");
    expect(sdk.mini.ui.toast).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------- timeline

describe("the timeline view", () => {
  it("v cycles board, table and timeline, and the choice is remembered", async () => {
    await mount();
    expect(host.querySelector(".tb-cols")).toBeTruthy();
    await key("v");
    expect(host.querySelector("table.tv")).toBeTruthy();
    await key("v");
    expect(host.querySelector(".tl")).toBeTruthy();
    expect(sdk.kv.get("teamboard.view.prj_1")).toEqual({ view: "timeline", sort: null });
    const tabs = [...host.querySelectorAll('[role="tablist"][aria-label="View"] button')].map((b) => b.textContent?.trim());
    expect(tabs).toEqual(["Board", "Table", "Timeline"]);
    await key("v");
    expect(host.querySelector(".tb-cols")).toBeTruthy();
  });

  it.each([false, true])("only announces a confirmed Timeline due-date change: %s", async confirmed => {
    const fallback = must(sdk.mini.portal.request.getMockImplementation());
    const task = must(tasks.find(t => t.id === "a1"));
    sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
      if (!confirmed && method === "PATCH" && path.endsWith("tasks/a1")) return { task: { ...task } };
      return fallback(account, method, path, body);
    });
    await mount();
    await key("v"); await key("v");
    const pill = must(host.querySelector<HTMLButtonElement>('.tl [data-task="a1"]'));
    const grid = must(host.querySelector<HTMLElement>(".tl-grid"));
    must(pill.parentElement).getBoundingClientRect = () => new DOMRect(0, 0, Number(grid.style.getPropertyValue("--days")) * 20, 100);
    const fire = (type: string, clientX: number) =>
      pill.dispatchEvent(new PointerEvent(type, { pointerId: 1, button: 0, clientX, bubbles: true }));
    await act(() => { fire("pointerdown", 0); fire("pointermove", 20); fire("pointerup", 40); });
    await flush();
    expect(sent("PATCH", /tasks\/a1$/)).toEqual([expect.objectContaining({ body: expect.objectContaining({ due: offset(5) }) })]);
    const content = host.textContent ?? "";
    if (confirmed) {
      expect(content).toMatch(/Write docs:.*→/);
      expect(task.due).toBe(offset(5));
    } else {
      expect(sdk.mini.ui.toastError).toHaveBeenCalledWith(expect.stringContaining("Check the task before trying again."));
      expect(content).not.toMatch(/Write docs:.*→/);
      expect(task.due).toBe(offset(3));
    }
  });

  it("explains when a teammate’s newer due date stops your Timeline drag", async () => {
    sdk.kv.set("teamboard.view.prj_1", { view: "timeline", sort: null });
    const task = must(tasks.find(t => t.id === "a1"));
    await mount();
    const pill = () => must(host.querySelector<HTMLButtonElement>('.tl [data-task="a1"]'));
    const fire = (type: string, x: number, pointerId = 1) => act(() => {
      const grid = must(host.querySelector<HTMLElement>(".tl-grid"));
      const target = pill();
      must(target.parentElement).getBoundingClientRect = () => new DOMRect(0, 0, Number(grid.style.getPropertyValue("--days")) * 20, 100);
      target.dispatchEvent(new PointerEvent(type, { pointerId, button: 0, clientX: x, bubbles: true }));
    });
    const advance = async (days: number) => {
      task.due = offset(days);
      task.updatedAt++;
      await click(byLabel("Refresh board", host));
    };
    const mutations = () => seen().filter(r => r.method !== "GET");
    const notice = "The due date changed while you were dragging. Your move wasn’t applied.";
    const original = pill();
    await fire("pointerdown", 0);
    await fire("pointermove", 20);
    await advance(6);
    expect(pill()).toBe(original);
    const refreshCount = seen().length;
    await fire("pointerup", 20, 2);
    expect(sdk.mini.ui.toast).not.toHaveBeenCalled();
    await fire("pointerup", 20);
    expect(sdk.mini.ui.toast).toHaveBeenCalledExactlyOnceWith(notice);
    expect(seen()).toHaveLength(refreshCount);
    expect(mutations()).toEqual([]);
    expect(task.due).toBe(offset(6));

    await fire("pointerdown", 0);
    await fire("pointermove", 20);
    await advance(8);
    await fire("pointercancel", 20);
    expect(sdk.mini.ui.toast).toHaveBeenCalledTimes(1);
    expect(mutations()).toEqual([]);

    await fire("pointerdown", 0);
    await fire("pointerup", 20);
    await flush();
    expect(mutations()).toEqual([
      expect.objectContaining({ method: "PATCH", path: "tasks/a1", body: expect.objectContaining({ due: offset(9) }) }),
    ]);
    expect(task.due).toBe(offset(9));
    expect(sdk.mini.ui.toast).toHaveBeenCalledExactlyOnceWith(notice);
  });

  it("keeps the newer teammate date after a successfully applied Timeline drag replies late", async () => {
    const fallback = must(sdk.mini.portal.request.getMockImplementation());
    const task = must(tasks.find(t => t.id === "a1"));
    const oldDue = task.due;
    let deliver: (value: { task: Task }) => void = () => {};
    const pending = new Promise<{ task: Task }>(resolve => { deliver = resolve; });
    let committed: Task | undefined;
    sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
      if (method === "PATCH" && path === "tasks/a1") {
        task.due = body.due;
        task.updatedAt++;
        committed = { ...task };
        return pending;
      }
      return fallback(account, method, path, body);
    });
    try {
      sdk.kv.set("teamboard.view.prj_1", { view: "timeline", sort: null });
      await mount();
      const pill = () => must(host.querySelector<HTMLButtonElement>('.tl [data-task="a1"]'));
      const grid = must(host.querySelector<HTMLElement>(".tl-grid"));
      must(pill().parentElement).getBoundingClientRect = () => new DOMRect(0, 0, Number(grid.style.getPropertyValue("--days")) * 20, 100);
      const fire = (type: string, clientX: number) => pill().dispatchEvent(new PointerEvent(type, { pointerId: 1, button: 0, clientX, bubbles: true }));
      await act(() => { fire("pointerdown", 0); fire("pointermove", 20); fire("pointerup", 40); });
      expect(sent("PATCH", /tasks\/a1$/)).toEqual([expect.objectContaining({ body: { due: offset(5), base: expect.objectContaining({ due: oldDue }) } })]);

      task.due = offset(8);
      task.updatedAt++;
      await click(byLabel("Refresh board", host));
      const laterPosition = pill().style.left;
      const reads = seen().length;
      await act(async () => { deliver({ task: must(committed) }); await pending; });
      await flush();

      expect.soft(pill().style.left).toBe(laterPosition);
      expect.soft(host.textContent).not.toMatch(/Write docs:.*→/);
      expect.soft(host.textContent).toContain("Write docs: the board has a newer due date.");
      expect(seen()).toHaveLength(reads);
      expect(task.due).toBe(offset(8));
    } finally {
      deliver({ task });
      sdk.mini.portal.request.mockImplementation(fallback);
    }
  });

  it("keeps a view picked before delayed preferences finish loading", async () => {
    const read = sdk.mini.kv.get.getMockImplementation();
    if (!read) throw new Error("Expected preference store fixture");
    const saved = { view: "timeline", sort: { key: "title", dir: "desc" } };
    let release = () => {};
    const pending = new Promise(resolve => { release = () => resolve(saved); });
    sdk.mini.kv.get.mockImplementation(async key => key === "teamboard.view.prj_1" ? pending : read(key));
    try {
      await mount();
      await click(button("Table", byLabel("View", host)));
      expect(host.querySelector("table.tv")).not.toBeNull();
      expect(sdk.mini.kv.set).not.toHaveBeenCalledWith("teamboard.view.prj_1", expect.anything(), expect.anything());
      await act(async () => { release(); });
      await flush();
      expect(host.querySelector("table.tv")).not.toBeNull();
      expect(host.querySelector('th[aria-sort="descending"]')?.textContent).toContain("Title");
      expect(sdk.mini.kv.set).toHaveBeenCalledExactlyOnceWith("teamboard.view.prj_1", { ...saved, view: "table" }, "acct/ws_1");
    } finally { release(); sdk.mini.kv.get.mockImplementation(read); }
  });

  it("comes back as the timeline next time", async () => {
    sdk.kv.set("teamboard.view.prj_1", { view: "timeline", sort: null });
    await mount();
    expect(host.querySelector(".tl")).toBeTruthy();
    expect(host.querySelector(".tb-cols")).toBeNull();
  });

  it.each([
    // Monday's Today tag covers the Dec 14 label. On Thursday it clears that label.
    { weekday: "Monday", day: 14, weeks: ["Dec 7", "Dec 21", "Dec 28", "Jan 4"] },
    { weekday: "Thursday", day: 17, weeks: ["Dec 7", "Dec 14", "Dec 21", "Dec 28", "Jan 4", "Jan 11"] },
  ])("draws weeks, a Today line, milestone targets, task dates and Unscheduled on $weekday", async ({ day, weeks }) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(2026, 11, day, 12));
      seedPlanningData();
      sdk.kv.set("teamboard.view.prj_1", { view: "timeline", sort: null });
      await mount();
      const tl = must(host.querySelector(".tl"), "host.querySelector(\".tl\")");
      expect([...tl.querySelectorAll(".tl-wk")].map(label => label.textContent)).toEqual(weeks);
      expect(must(tl.querySelector(".tl-today-tag"), "tl.querySelector(\".tl-today-tag\")").textContent).toBe("Today");
      expect(tl.querySelector(".tl-today")).toBeTruthy();
      const rows = [...tl.querySelectorAll(".tl-row:not(.tl-head-row) .tl-name")].map((n) => n.textContent);
      expect(rows).toEqual(["Release 1.4", "Docs push", "No milestone"]);
      expect(must(tl.querySelector(".tl-marker"), "tl.querySelector(\".tl-marker\")").getAttribute("aria-label")).toMatch(/^Milestone Release 1\.4, target /);
      for (const id of ["a1", "a2", "a3"]) expect(tl.querySelector(`.tl-pill[data-task="${id}"]`), id).toBeTruthy();
      expect(must(tl.querySelector('.tl-pill[data-task="a3"]'), "tl.querySelector('.tl-pill[data-task=\"a3").classList.contains("done")).toBe(true);
      // the left edge of a pill is its due date: a1 is due before a2
      const left = (id: string) => (tl.querySelector(`.tl-pill[data-task="${id}"]`) as HTMLElement).style.left;
      expect(left("a1")).not.toBe(left("a2"));
      // nothing without a date is lost
      const un = must(tl.querySelector(".tl-un"), "tl.querySelector(\".tl-un\")");
      expect(must(un.querySelector(".tl-un-h"), "un.querySelector(\".tl-un-h\")").textContent).toContain("Unscheduled");
      expect([...un.querySelectorAll("[data-unscheduled]")].map((b) => b.textContent).sort()).toEqual(["Blocked work", "Loose task", "Rotate keys", "Tidy readme"]);
      expect(tl.textContent).toContain("3 scheduled · 4 unscheduled");
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens a task from its pill or from the unscheduled list, and a milestone from its row or marker", async () => {
    sdk.kv.set("teamboard.view.prj_1", { view: "timeline", sort: null });
    await mount();
    await click(host.querySelector('.tl-pill[data-task="a2"]'));
    expect((document.querySelector('input[aria-label="Task title"]') as HTMLInputElement).value).toBe("Ship build");
    await click(button("Close", must(sheet(), "sheet()")));
    await click(host.querySelector('[data-unscheduled="a4"]'));
    expect((document.querySelector('input[aria-label="Task title"]') as HTMLInputElement).value).toBe("Loose task");
    await click(button("Close", must(sheet(), "sheet()")));
    await click(host.querySelector(".tl-name-btn"));
    expect((document.getElementById("ms-title") as HTMLInputElement).value).toBe("Release 1.4");
    await click(button("Back", must(sheet(), "sheet()")));
    await click(button("Close", must(sheet(), "sheet()")));
    await click(host.querySelector(".tl-marker"));
    expect((document.getElementById("ms-title") as HTMLInputElement).value).toBe("Release 1.4");
  });

  it("groups by status when asked, and follows the milestone filter", async () => {
    sdk.kv.set("teamboard.view.prj_1", { view: "timeline", sort: null });
    await mount();
    await click([...host.querySelectorAll('[aria-label="Group the timeline by"] button')].find((b) => b.textContent === "Status"));
    expect([...host.querySelectorAll(".tl-row:not(.tl-head-row) .tl-name")].map((n) => n.textContent)).toEqual(["Milestones", "To do", "Doing", "Done"]);
    await choose(byLabel("Filter by milestone", host) as HTMLSelectElement, "ms1");
    expect([...host.querySelectorAll(".tl-pill")].map((n) => n.getAttribute("data-task")).sort()).toEqual(["a1", "a2", "a3"]);
    expect(host.querySelector(".tl-un")).toBeNull(); // all three are dated
  });

  it("shows a dated list instead of a grid on a narrow pane, with overdue first and unscheduled kept", async () => {
    const { TimelineView } = await import("../src/TimelineView");
    const today = offset(0);
    const onOpen = vi.fn(), onOpenMilestone = vi.fn();
    const list = [mk("x1", "Overdue thing", "todo", 0, { due: offset(-3) }), mk("x2", "Later thing", "todo", 1, { due: offset(5) }), mk("x3", "No date", "todo", 2), mk("x4", "Finished", "done", 0, { due: offset(-1) })];
    await act(async () => { render(h(TimelineView, { tasks: list, milestones: [must(milestones[0], "milestones[0]")], columns, today, selected: null, narrow: true, onOpen, onOpenMilestone }), host); });
    expect(host.querySelector(".tl-grid")).toBeNull();
    expect(host.querySelector('[aria-label="Group the timeline by"]')).toBeNull();
    const sections = [...host.querySelectorAll(".tl-day")];
    expect(must(sections[0], "sections[0]").getAttribute("aria-label")).toBe("Overdue");
    expect(must(sections[0], "sections[0]").textContent).toContain("Overdue thing");
    expect(must(sections[0], "sections[0]").textContent).not.toContain("Finished"); // finished work is not overdue
    const all = must(must(host.querySelector(".tl-agenda"), "host.querySelector(\".tl-agenda\")").textContent, "must(host.querySelector(\".tl-agenda\"), \"");
    expect(all.indexOf("Overdue thing")).toBeLessThan(all.indexOf("Release 1.4"));
    expect(all.indexOf("Later thing")).toBeLessThan(all.indexOf("Release 1.4")); // the milestone target (in ten days) is in date order too
    expect(must(host.querySelector(".tl-un"), "host.querySelector(\".tl-un\")").textContent).toContain("No date");
    await click(host.querySelector('[data-agenda-task="x2"]'));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: "x2" }));
    await click(host.querySelector(".tl-ag-ms"));
    expect(onOpenMilestone).toHaveBeenCalledWith(expect.objectContaining({ id: "ms1" }));
  });

  it("reports no matching Timeline tasks without hiding milestone targets", async () => {
    sdk.kv.set("teamboard.view.prj_1", { view: "timeline", sort: null });
    await mount();
    const search = must(host.querySelector<HTMLInputElement>('input[aria-label="Search tasks"]'));
    expect(host.querySelector('.tl-pill[data-task="a1"]')).not.toBeNull();
    await type(search, "no match in these fixture tasks");
    expect(host.querySelector(".tl-pill")).toBeNull();
    expect(host.querySelector("[data-unscheduled]")).toBeNull();
    expect(host.querySelector(".tl")?.textContent).toContain("No tasks match the filters.");
    expect(host.querySelector(".tl")?.textContent).not.toContain("No tasks yet.");
    await click(host.querySelector('.tl-marker[aria-label^="Milestone Release 1.4,"]'));
    expect(document.querySelector<HTMLInputElement>("#ms-title")?.value).toBe("Release 1.4");
    await click(button("Back", must(sheet())));
    await click(button("Close", must(sheet())));
    await type(search, "");
    expect(host.querySelector('.tl-pill[data-task="a1"]')).not.toBeNull();
    expect(host.querySelector(".tl")?.textContent).not.toContain("No tasks match the filters.");
    expect(seen().filter(call => ["POST", "PATCH", "DELETE"].includes(call.method))).toEqual([]);
  });

  it("reports no matching Timeline tasks without claiming an empty schedule in a narrow pane", async () => {
    const { TimelineView } = await import("../src/TimelineView");
    const dated = must(milestones[0]);
    const undated = must(milestones[1]);
    const onOpenMilestone = vi.fn();
    const show = (item: Milestone) => act(() => {
      render(h(TimelineView, { tasks: [], milestones: [item], columns, today: offset(0), selected: null, narrow: true,
        filtered: true, total: 7, onOpen: () => {}, onOpenMilestone }), host);
    });
    await show(undated);
    expect(host.textContent).toContain("No tasks match the filters.");
    expect(host.textContent).not.toContain("Nothing is scheduled yet.");
    await show(dated);
    expect(host.textContent).toContain("No tasks match the filters.");
    await click(host.querySelector(".tl-ag-ms"));
    expect(onOpenMilestone).toHaveBeenCalledExactlyOnceWith(dated);
  });

  it("says so when there is nothing to draw", async () => {
    const { TimelineView } = await import("../src/TimelineView");
    await act(async () => { render(h(TimelineView, { tasks: [], milestones: [], columns, today: offset(0), selected: null, narrow: false, filtered: true, total: 4, onOpen: () => {}, onOpenMilestone: () => {} }), host); });
    expect(host.textContent).toContain("No tasks match the filters.");
    expect(host.querySelector(".tl-grid")).toBeNull();
  });
});

// ---------------------------------------------------------------- high risk approvals

describe("risk and the approval gate for Run with Agent", () => {
  it("sets the risk of a task in its sheet", async () => {
    await mount();
    await openTask("a4");
    const sel = document.getElementById("ts-risk") as HTMLSelectElement;
    expect([...sel.options].map((o) => o.textContent)).toEqual(["Not set", "Low", "Medium", "High"]);
    await choose(sel, "high");
    expect(must(sheet(), "sheet()").textContent).toContain("Save first. A high risk task needs an approval");
    await click(button("Save", must(sheet(), "sheet()")));
    expect(must(sent("PATCH", /^tasks\/a4$/)[0], "sent(\"PATCH\", /^tasks\\/a4$/)[0]").body).toMatchObject({ risk: "high" });
    expect(must(host.querySelector('[data-task="a4"]'), "host.querySelector('[data-task=\"a4\"]')").textContent).toContain("High risk");
  });

  it("marks a high risk card, and its run button asks for approval first instead of handing it over", async () => {
    await mount();
    const card = must(host.querySelector('[data-task="r1"]'), "host.querySelector('[data-task=\"r1\"]')");
    expect(card.textContent).toContain("High risk");
    expect(must(card.querySelector(".t-labels"), "card.querySelector(\".t-labels\")").textContent).not.toContain("Approval pending");
    expect(must(host.querySelector('[data-task="r2"]'), "host.querySelector('[data-task=\"r2\"]')").textContent).not.toContain("High risk"); // medium risk draws nothing
    const run = must(card.parentElement, "card.parentElement").querySelector(".t-run") as HTMLButtonElement;
    expect(run.getAttribute("aria-label")).toBe("Approval needed before running with Agent");
    expect((must(must(host.querySelector('[data-task="r2"]'), "host.querySelector('[data-task=\"r2\"]')").parentElement, "must(host.querySelector('[data-task=\"r2\"").querySelector(".t-run") as HTMLElement).getAttribute("aria-label")).toBe("Run with Agent");
    await click(run);
    expect(sdk.mini.ui.openView).not.toHaveBeenCalled();
    expect(sdk.mini.ui.toast).toHaveBeenCalledWith(expect.stringMatching(/high risk task. Ask for approval/));
    expect(sheet()).toBeTruthy(); // the sheet is where approval is asked for
  });

  it("replaces Run with Agent by Request approval, then shows Approval pending", async () => {
    await mount();
    await openTask("r1");
    const s = must(sheet(), "sheet()");
    expect(button("Run with Agent", s)).toBeUndefined();
    expect(button("Approve for Agent", s)).toBeUndefined(); // an ordinary editor cannot decide
    expect(must(s.querySelector(".approval"), "s.querySelector(\".approval\")").textContent).toContain("An agent can run this only after an approver says yes.");
    await click(button("Request approval", s));
    expect(sent("POST", /^tasks\/r1\/request-approval$/)).toHaveLength(1);
    expect(button("Request approval", s)).toBeUndefined();
    expect(must(s.querySelector(".df"), "s.querySelector(\".df\")").textContent).toContain("Approval pending");
    expect(must(s.querySelector(".approval"), "s.querySelector(\".approval\")").textContent).toContain("Waiting for an approver");
    expect(must(s.querySelector(".approval-note"), "s.querySelector(\".approval-note\")").textContent).toContain("Approval requested");
    expect(must(host.querySelector('[data-task="r1"]'), "host.querySelector('[data-task=\"r1\"]')").textContent).toContain("Approval pending");
    expect(button("Run with Agent", s)).toBeUndefined();
  });

  it("lets an approver approve, then hands the task over with its context and the Review instruction", async () => {
    can = { write: true, delete: true, columns: false };
    await mount();
    await openTask("r1");
    const s = must(sheet(), "sheet()");
    expect(button("Request approval", s)).toBeUndefined();
    expect(button("Reject", s)).toBeTruthy();
    await click(button("Approve for Agent", s));
    expect(sent("POST", /^tasks\/r1\/approve$/)).toHaveLength(1);
    expect(must(s.querySelector(".approval"), "s.querySelector(\".approval\")").textContent).toContain("Approved for an agent run by Priya Raman.");
    expect(button("Approve for Agent", s)).toBeUndefined();
    expect(must(host.querySelector('[data-task="r1"]'), "host.querySelector('[data-task=\"r1\"]')").textContent).toContain("Approved");

    await click(button("Run with Agent", s));
    expect(sdk.mini.ui.openView).toHaveBeenCalledTimes(1);
    const prompt = (must(sdk.mini.ui.openView.mock.calls[0], "sdk.mini.ui.openView.mock.calls[0]")[0] as any).params.prompt as string;
    expect(prompt).toContain("Task: Rotate keys");
    expect(prompt).toContain("Risk: High, approved for an agent run by Priya Raman");
    expect(prompt).toContain("move the card to Review with teamboard.task.update.v1 (id r1)");
    expect(prompt).toContain("Leave it in Review for a person to verify");
  });

  it("lets an approver reject, and then offers nothing to run", async () => {
    can = { write: true, delete: true, columns: false };
    await mount();
    await openTask("r1");
    await click(button("Reject", must(sheet(), "sheet()")));
    expect(sent("POST", /^tasks\/r1\/reject$/)).toHaveLength(1);
    expect(must(must(sheet(), "sheet()").querySelector(".approval"), "must(sheet(), \"sheet()\").querySelector(\"").textContent).toContain("An approver declined an agent run.");
    expect(button("Reject", must(sheet(), "sheet()"))).toBeUndefined();
    expect(button("Run with Agent", must(sheet(), "sheet()"))).toBeUndefined();
    expect(button("Approve for Agent", must(sheet(), "sheet()"))).toBeTruthy(); // they can change their mind
    expect(must(host.querySelector('[data-task="r1"]'), "host.querySelector('[data-task=\"r1\"]')").textContent).toContain("Approval rejected");
  });

  it("answers a 403 from the portal with plain words, and keeps the task as it was", async () => {
    can = { write: true, delete: true, columns: false };
    approveError = portalError("forbidden", "forbidden");
    await mount();
    await openTask("r1");
    await click(button("Approve for Agent", must(sheet(), "sheet()")));
    expect(must(must(sheet(), "sheet()").querySelector('[role="alert"]'), "must(sheet(), \"sheet()\").querySelector('").textContent).toBe("Only an approver or an administrator can decide this. Ask one of them to open the task.");
    expect(button("Run with Agent", must(sheet(), "sheet()"))).toBeUndefined();
    expect(button("Approve for Agent", must(sheet(), "sheet()"))).toBeTruthy();
  });

  it("answers a portal without approvals with plain words", async () => {
    sdk.mini.portal.request.mockImplementation(((impl) => async (a: string, m: string, p: string, b?: any) => { if (/request-approval$/.test(p)) throw portalError("not_found", "Not found."); return impl(a, m, p, b); })(must(sdk.mini.portal.request.getMockImplementation(), "sdk.mini.portal.request.getMockImplement")));
    await mount();
    await openTask("r1");
    await click(button("Request approval", must(sheet(), "sheet()")));
    expect(must(must(sheet(), "sheet()").querySelector('[role="alert"]'), "must(sheet(), \"sheet()\").querySelector('").textContent).toContain("Approvals are not available on this portal yet");
  });

  it("keeps Run with Agent for low and medium risk, and for a high risk task once approved", async () => {
    tasks.push(mk("r3", "Already approved", "doing", 2, { risk: "high", approvalStatus: "approved", approvedBy: "Priya" }));
    await mount();
    await openTask("r2");
    expect(button("Run with Agent", must(sheet(), "sheet()"))).toBeTruthy();
    expect(button("Request approval", must(sheet(), "sheet()"))).toBeUndefined();
    expect(must(sheet(), "sheet()").querySelector(".approval")).toBeNull();
    await click(button("Close", must(sheet(), "sheet()")));
    await openTask("r3");
    expect(button("Run with Agent", must(sheet(), "sheet()"))).toBeTruthy();
    expect(must(must(sheet(), "sheet()").querySelector(".approval"), "must(sheet(), \"sheet()\").querySelector(\"").textContent).toContain("Approved for an agent run by Priya.");
    await click(button("Run with Agent", must(sheet(), "sheet()")));
    expect(sdk.mini.ui.openView).toHaveBeenCalledTimes(1);
  });

  it("passes the milestone and the unfinished blockers to the Agent from a card", async () => {
    tasks.push(mk("c1", "Cut the release", "doing", 3, { milestoneId: "ms1", blocked: true, blockedBy: [{ id: "a1", title: "Write docs" }, { id: "a3", title: "Polish copy", done: true }] }));
    await mount();
    await click(must(must(host.querySelector('[data-task="c1"]'), "host.querySelector('[data-task=\"c1\"]')").parentElement, "must(host.querySelector('[data-task=\"c1\"").querySelector(".t-run"));
    const prompt = (must(sdk.mini.ui.openView.mock.calls[0], "sdk.mini.ui.openView.mock.calls[0]")[0] as any).params.prompt as string;
    expect(prompt).toContain("Milestone: Release 1.4 (target ");
    expect(prompt).toContain("1 of 3 tasks done");
    expect(prompt).toContain("Blocked by (not finished): Write docs");
    expect(prompt).not.toContain("Polish copy");
    expect(prompt).toContain("move the card to Review");
  });

  it("a person who can only read sees the approval state but no buttons", async () => {
    can = { write: false, delete: false, columns: false };
    await mount();
    await openTask("r1");
    const s = must(sheet(), "sheet()");
    expect(s.querySelector(".approval")).toBeTruthy();
    expect(button("Request approval", s)).toBeUndefined();
    expect(button("Run with Agent", s)).toBeUndefined();
  });

  it("runWithAgent refuses a held-back task and hands over an open one", async () => {
    const { runWithAgent } = await import("../src/Board");
    const board = { id: "b", columns, fields: [], cardFields: [], workspace: null, project: null } as any;
    expect(runWithAgent(mk("h1", "Held", "todo", 0, { risk: "high" }), board)).toBe(false);
    expect(sdk.mini.ui.openView).not.toHaveBeenCalled();
    expect(runWithAgent(mk("h2", "Open", "todo", 0, { risk: "high", approvalStatus: "approved" }), board)).toBe(true);
    expect(runWithAgent(mk("h3", "Personal", "todo", 0, { risk: "high" }), { ...board, personal: true })).toBe(true);
    expect(sdk.mini.ui.openView).toHaveBeenCalledTimes(2);
  });
});

it.each(["reassigned", "same-timestamp reassignment", "removed", "approval withdrawn", "older refused assignment", "unchanged exact card"] as const)(
  "uses a confirmed Board refresh only to veto a stale Agent handoff: %s", async scenario => {
    const first = mk("pending-handoff", "Check delivery plan", "doing", 12, {
      assignee:"user:u1", assigneeLabel:"Priya Raman", risk:"high", approvalStatus:"approved", updatedAt:10,
    });
    const decoy = mk("decoy-handoff", first.title, "doing", 13, { assignee:"user:u1", assigneeLabel:"Priya Raman", updatedAt:10 });
    const denied = scenario === "older refused assignment";
    const stale = denied ? { ...first, title:"Obsolete refused card", assignee:"user:u2", assigneeLabel:"Earlier owner" } : first;
    const unchanged = scenario === "unchanged exact card";
    tasks.push(first, decoy);
    const original = must(sdk.mini.portal.request.getMockImplementation());
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let exactReads = 0;
    sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
      if (method === "GET" && path === "tasks/pending-handoff") {
        exactReads++;
        if (exactReads === 1) {
          await held;
          return { task: stale, reviewedRevision: "a".repeat(64) };
        }
        return { ...(await original(account, method, path, body)), reviewedRevision: "b".repeat(64) };
      }
      return original(account, method, path, body);
    });
    const card = (id = first.id) => host.querySelector<HTMLElement>(`[data-task="${id}"]`);
    const title = (id = first.id) => card(id)?.querySelector(".t-title")?.textContent;
    const run = () => must(card()?.parentElement?.querySelector<HTMLButtonElement>(".t-run"));
    const refresh = () => act(() => must(host.querySelector<HTMLButtonElement>('button[aria-label="Refresh board"]')).click());
    const shown = { ...first, title:"Current delivery plan", updatedAt:scenario === "same-timestamp reassignment" ? 10 : 12,
      ...((scenario === "reassigned" || scenario === "same-timestamp reassignment")
        ? { assignee:"user:u2" as const, assigneeLabel:"New owner" } : {}),
      ...(scenario === "approval withdrawn" ? { approvalStatus:"rejected" as const } : {}) };
    try {
      await mount();
      const reads = sent("GET", /\/board$/).length;
      await click(run());
      await click(run());
      expect(exactReads).toBe(1);
      tasks = tasks.filter(task => scenario !== "removed" || task.id !== first.id).map(task => {
        if (task.id === decoy.id) return { ...task, title:"Unrelated teammate edit", updatedAt:15 };
        return task.id === first.id && !unchanged ? shown : task;
      });
      await refresh();
      await vi.waitFor(() => expect(title(decoy.id)).toBe("Unrelated teammate edit"));
      expect(title()).toBe(scenario === "removed" ? undefined : unchanged ? first.title : shown.title);
      if (scenario === "approval withdrawn") expect(card()?.textContent).toContain("Approval rejected");

      await act(async () => { release(); await held; });
      await flush();
      expect.soft(sdk.mini.ui.openView, "do not open a superseded assignment after current Board is visible").toHaveBeenCalledTimes(unchanged ? 1 : 0);
      expect.soft(title()).toBe(scenario === "removed" ? undefined : unchanged ? first.title : shown.title);
      expect(title(decoy.id)).toBe("Unrelated teammate edit");
      if (!unchanged) {
        expect.soft(sdk.mini.ui.toastError).toHaveBeenCalledWith("This task changed while Mini checked it. Review the current board before opening Agent.");
      }
      expect(exactReads).toBe(1);
      expect(sent("GET", /\/board$/)).toHaveLength(reads + 1);
      expect(seen().every(call => call.method === "GET")).toBe(true);

      if (!unchanged && scenario !== "removed") {
        sdk.mini.ui.openView.mockClear();
        const eligible = { ...first, title:"Verified current assignment", updatedAt:16 };
        tasks = tasks.map(task => task.id === eligible.id ? eligible : task);
        await refresh();
        await vi.waitFor(() => expect(title()).toBe(eligible.title));
        expect(sdk.mini.ui.openView).not.toHaveBeenCalled();
        await click(run());
        expect(exactReads).toBe(2);
        expect(sdk.mini.ui.openView).toHaveBeenCalledExactlyOnceWith({
          app:"dev.mini.agent", view:"assigned-task-plan", slot:"pane", newInstance:true,
          params:{ assignment:{ account:"acct", hostWorkspace:"acct/ws_1", orgId:"org_1", workspaceId:"ws_1",
            projectId:"prj_1", boardId:"b1", taskId:first.id, assigneeId:"u1", reviewedRevision:"b".repeat(64) } },
        });
        expect(seen().every(call => call.method === "GET")).toBe(true);
      }
    } finally {
      release();
    }
  },
);

it("P110 checks the live assignee before opening a shared card in Agent", async () => {
  tasks.push(mk("assigned-card", "Team handoff", "todo", 9, { assignee: "user:u1", assigneeLabel: "Same name" }));
  tasks.push(mk("other-card", "Other handoff", "todo", 10, { assignee: "user:u2", assigneeLabel: "Same name" }));
  await mount();
  const run = (id: string) => must(host.querySelector(`[data-task="${id}"]`)?.parentElement?.querySelector<HTMLButtonElement>(".t-run"));
  const task = must(tasks.find(t => t.id === "assigned-card"));
  task.assignee = "user:u2";
  await click(run("assigned-card"));
  await vi.waitFor(() => expect(sdk.mini.ui.toastError).toHaveBeenCalledWith("This task’s assignment changed. Review the current card before opening Agent."));
  expect(sdk.mini.ui.openView).not.toHaveBeenCalled();
  expect(sent("GET", /^tasks\/assigned-card$/)).toHaveLength(1);

  await click(run("other-card"));
  await vi.waitFor(() => expect(sdk.mini.ui.toastError).toHaveBeenCalledWith("Only the assigned teammate can open this task in Agent."));
  expect(sdk.mini.ui.openView).not.toHaveBeenCalled();

  // Showing the current assignment in the board starts nothing by itself.
  task.assignee = "user:u1";
  await act(async () => { render(null, host); });
  await mount();
  expect(sdk.mini.ui.openView).not.toHaveBeenCalled();
  await click(run("assigned-card"));
  await vi.waitFor(() => expect(sdk.mini.ui.openView).toHaveBeenCalledTimes(1));
  expect(sdk.mini.ui.openView.mock.calls[0]?.[0]).toEqual({ app: "dev.mini.agent", view: "assigned-task-plan", slot: "pane", newInstance: true,
    params: { assignment: { account: "acct", hostWorkspace: "acct/ws_1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1",
      boardId: "b1", taskId: "assigned-card", assigneeId: "u1", reviewedRevision: "a".repeat(64) } } });
});

it("P110 refuses to open an Agent draft on a failed fresh read", async () => {
  tasks.push(mk("assigned-card", "Team handoff", "todo", 9, { assignee: "user:u1" }));
  await mount();
  tasks = tasks.filter(t => t.id !== "assigned-card");
  await click(must(host.querySelector('[data-task="assigned-card"]')?.parentElement?.querySelector<HTMLButtonElement>(".t-run")));
  await vi.waitFor(() => expect(sdk.mini.ui.toastError).toHaveBeenCalledWith("Could not verify the current task and assignee. Nothing was opened in Agent."));
  expect(sdk.mini.ui.openView).not.toHaveBeenCalled();
});

it("P110 does not fall back to an ordinary Agent prompt when an older Portal lacks the exact review", async () => {
  tasks.push(mk("old-review", "Assigned with older Portal", "todo", 9, { assignee: "user:u1" }));
  const prior = must(sdk.mini.portal.request.getMockImplementation(), "sdk.mini.portal.request.getMockImplement");
  sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
    const result = await prior(account, method, path, body);
    return method === "GET" && path === "tasks/old-review" ? { ...result, reviewedRevision: undefined } : result;
  });
  await mount();
  await click(must(host.querySelector('[data-task="old-review"]')?.parentElement?.querySelector<HTMLButtonElement>(".t-run")));
  await vi.waitFor(() => expect(sdk.mini.ui.toastError).toHaveBeenCalledWith("Portal did not confirm this assignment for Agent. Reopen the card with a current Portal."));
  expect(sdk.mini.ui.openView).not.toHaveBeenCalled();
});

it("keeps unsaved task notes when a different assignment opens from the Shell sidebar", async () => {
  tasks.push(mk("other", "Check release status", "todo", 9, { assignee: "user:u1" }));
  await mount();
  await click(host.querySelector('[data-task="a1"]'));
  const notes = await vi.waitFor(() => must(sheet()?.querySelector<HTMLTextAreaElement>("#ts-notes")));
  const original = notes.value;
  const activate = must(sdk.handlers.get("sidebar.activate")?.values().next().value);
  await act(() => {
    notes.value = "Keep these private notes";
    notes.dispatchEvent(new Event("input", { bubbles: true }));
    activate({ id: "other" });
  });
  await flush();
  expect(notes.isConnected).toBe(true);
  expect(notes.value).toBe("Keep these private notes");
  expect(sdk.mini.ui.openView).not.toHaveBeenCalled();
  expect(sdk.mini.ui.toastError).toHaveBeenCalledWith("Finish or close the current task before opening another task.");
  await act(() => {
    notes.value = original;
    notes.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => activate({ id: "other" }));
  await vi.waitFor(() => expect(sheet()?.getAttribute("aria-label")).toBe("Task: Check release status"));
});

it.each(["open", "newer selection", "wrong workspace"] as const)("routes a Shell sidebar assignment by exact task scope (%s)", async outcome => {
  const target = { ...mk("target", "Write docs", "todo", 0, {
    workspaceId: outcome === "wrong workspace" ? "other" : "ws_1", projectId: "prj_other", assignee: "user:u1",
  }), done: false, columnName: "To do", scope: {
    workspace: { id: outcome === "wrong workspace" ? "other" : "ws_1", name: "Engineering" },
    project: { id: "prj_other", name: "Delivery" },
  } };
  const request = must(sdk.mini.portal.request.getMockImplementation());
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const read = vi.fn();
  try {
    await mount();
    sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
      if (method === "GET" && path === "orgs/org_1/tasks?assignee=me") {
        read();
        await pending;
        return { tasks: [target] };
      }
      return request(account, method, path, body);
    });
    const activate = must(sdk.handlers.get("sidebar.activate")?.values().next().value);
    await act(() => activate({ id: "target" }));
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    if (outcome === "newer selection") await openTask("a1");
    await act(async () => { release(); await pending; });
    await flush();
    if (outcome === "open") {
      expect(sdk.mini.ui.openView).toHaveBeenCalledExactlyOnceWith({
        view: "main", context: { account: "acct", org: "org_1", workspace: "acct/ws_1", project: "prj_other" }, params: { task: "target" },
      });
      expect(sheet()).toBeNull();
    } else {
      expect(sdk.mini.ui.openView).not.toHaveBeenCalled();
      if (outcome === "newer selection") expect((must(sheet()).querySelector('[aria-label="Task title"]') as HTMLInputElement).value).toBe("Write docs");
    }
  } finally { release(); }
});

it("does not open a delayed Agent handoff after the user opens another task", async () => {
  const source = mk("source", "Plan release", "todo", 8, { assignee: "user:u1" });
  const next = mk("next", "Review notes", "todo", 9);
  tasks.push(source, next);
  const request = must(sdk.mini.portal.request.getMockImplementation());
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
    if (method === "GET" && path === "tasks/source") await held;
    return request(account, method, path, body);
  });
  try {
    await mount();
    const run = must(host.querySelector('[data-task="source"]')?.parentElement?.querySelector<HTMLButtonElement>(".t-run"));
    await click(run);
    expect(sent("GET", /^tasks\/source$/)).toHaveLength(1);
    await click(must(host.querySelector<HTMLButtonElement>('[data-task="next"]')));
    await vi.waitFor(() => expect(sheet()?.getAttribute("aria-label")).toBe("Task: Review notes"));
    await act(async () => { release(); await held; });
    await flush();
    expect(sdk.mini.ui.openView).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(sheet()?.getAttribute("aria-label")).toBe("Task: Review notes"));
    const close = must([...must(sheet()).querySelectorAll("button")].find(button => button.textContent?.trim() === "Close"));
    await click(close);
    await click(run);
    await vi.waitFor(() => expect(sdk.mini.ui.openView).toHaveBeenCalledOnce());
    expect(sdk.mini.ui.openView).toHaveBeenCalledWith(expect.objectContaining({
      view: "assigned-task-plan", params: { assignment: expect.objectContaining({ taskId: "source" }) },
    }));
  } finally { release(); }
});

it("keeps one latest card when Board refresh sees a task before its Quick Add reply", async () => {
  const portal = must(sdk.mini.portal.request.getMockImplementation());
  let finish = () => {};
  const pending = new Promise<void>(resolve => { finish = resolve; });
  sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
    if (method === "POST" && /\/tasks$/.test(path)) {
      const original = mk("quick-added", body.title, body.column, 50);
      tasks.push({ ...original, title: "The teammate renamed this new task", updatedAt: 10 });
      await pending;
      return { task: original };
    }
    return portal(account, method, path, body);
  });
  const added = () => [...host.querySelectorAll('[data-task="quick-added"]')];
  try {
    await mount();
    await click(byLabel("Add a task to To do", host));
    const title = must(host.querySelector<HTMLInputElement>('input[aria-label="New task in To do"]'));
    await type(title, "First saved title");
    await key("Enter", title);
    expect(sent("POST", /\/tasks$/)).toHaveLength(1);
    await click(byLabel("Refresh board", host));
    await vi.waitFor(() => expect(added()).toHaveLength(1));
    expect(added()[0]?.textContent).toContain("The teammate renamed this new task");
    await act(async () => { finish(); await pending; });
    await flush();
    expect(added()).toHaveLength(1);
    expect(added()[0]?.textContent).toContain("The teammate renamed this new task");
    expect(sent("POST", /\/tasks$/)).toHaveLength(1);
  } finally { finish(); }
});

it("places a Kanban card using its actual drop coordinate and the current column positions", async () => {
  await mount();
  const card = must(host.querySelector<HTMLElement>('[data-task="a4"]'));
  const doing = must(host.querySelector<HTMLElement>(".tb-cols .col:nth-child(2)"));
  let top = 0;
  const measure = () => [...doing.querySelectorAll<HTMLElement>('[data-task]:not([data-task="a4"])')].forEach((card, i) => {
    card.getBoundingClientRect = () => new DOMRect(0, top + 100 * i, 120, 40);
  });
  measure();
  const transfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
  const fire = (el: HTMLElement, name: string, clientY: number) => act(() => {
    for (const type of new Set([name.toLowerCase(), name])) {
      const e = new Event(type, { bubbles: true, cancelable: true });
      Object.assign(e, { dataTransfer: transfer, clientY });
      el.dispatchEvent(e);
    }
  });

  await fire(card, "DragStart", 0);
  await fire(doing, "DragOver", 0);
  await flush();
  // Last published line was before the first card. It then shifted 10px before release.
  top = 10;
  await fire(doing, "Drop", 25);
  await flush();
  const first = must(sent("POST", /^tasks\/a4\/move$/)[0]);
  expect(first.body).toMatchObject({ column: "doing", index: 0 });

  measure();
  await fire(must(doing.querySelector<HTMLElement>('[data-task="a4"]')), "DragStart", 25);
  await fire(doing, "DragOver", 25);
  await flush();
  await fire(doing, "Drop", 35);
  await flush();
  const calls = sent("POST", /^tasks\/a4\/move$/);
  expect(calls).toHaveLength(2);
  expect(calls[1]?.body).toMatchObject({ column: "doing", index: 1 });
});

it.each(["confirmed", "refused"] as const)(
  "settles one shared Timeline due-date change per task before another when the first is %s", async outcome => {
    const fallback = must(sdk.mini.portal.request.getMockImplementation());
    let release = () => {};
    const pending = new Promise<void>(resolve => { release = resolve; });
    sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
      if (method === "PATCH" && path === "tasks/a1" && body.due === offset(4)) {
        await pending;
        if (outcome === "refused") throw new Error("The first date change was refused");
      }
      return fallback(account, method, path, body);
    });
    const dueWrites = () => sent("PATCH", /^tasks\/(a1|a2)$/).map(({ path, body }) => [path, body.due, body.base?.due]);
    try {
      sdk.kv.set("teamboard.view.prj_1", { view: "timeline", sort: null });
      await mount();
      const drag = (id: string, pointerId: number, days: number) => {
        const pill = must(host.querySelector<HTMLButtonElement>(`.tl [data-task="${id}"]`));
        const grid = must(host.querySelector<HTMLElement>(".tl-grid"));
        must(pill.parentElement).getBoundingClientRect = () => new DOMRect(0, 0, Number(grid.style.getPropertyValue("--days")) * 20, 100);
        const fire = (type: string, clientX: number) =>
          pill.dispatchEvent(new PointerEvent(type, { pointerId, button: 0, clientX, bubbles: true }));
        fire("pointerdown", 0);
        fire("pointerup", days * 20);
      };
      const reads = () => seen().filter(read => read.method === "GET").length;
      const previousReads = reads();
      await act(() => { drag("a1", 1, 1); drag("a1", 2, 2); });
      expect(dueWrites()).toEqual([["tasks/a1", offset(4), offset(3)]]);
      expect(sdk.mini.ui.toast).toHaveBeenCalledWith("Wait for the current due-date change before moving this task again.");

      await act(() => drag("a2", 3, 1));
      expect(dueWrites()).toEqual([
        ["tasks/a1", offset(4), offset(3)],
        ["tasks/a2", offset(11), offset(10)],
      ]);
      await act(async () => { release(); await pending; });
      await flush();
      expect(dueWrites()).toHaveLength(2);
      const currentStart = outcome === "confirmed" ? 4 : 3;
      expect(must(tasks.find(task => task.id === "a1")).due).toBe(offset(currentStart));
      if (outcome === "refused") expect(sdk.mini.ui.toastError).toHaveBeenCalledWith("The first date change was refused");
      await act(() => drag("a1", 4, 3));
      await flush();
      expect(dueWrites()).toEqual([
        ["tasks/a1", offset(4), offset(3)],
        ["tasks/a2", offset(11), offset(10)],
        ["tasks/a1", offset(currentStart + 3), offset(currentStart)],
      ]);
      expect(reads()).toBe(previousReads);
    } finally {
      await act(async () => { release(); await pending; });
      sdk.mini.portal.request.mockImplementation(fallback);
    }
  },
);
