// @vitest-environment happy-dom
// The bar knows the pane, a dry run in the Capital pane (CONTRACT § 5): when the shell asks through `mini.bar.onPreview`,
// Capital outlines the hour, opportunity or task a change would touch, draws a new one as a ghost row, says in a strip what
// would happen and whether Undo can take it back, tells the shell one sentence, takes it all away when asked, and calls,
// writes and switches nothing for it.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

type Handler = (req: { action: string; input: Record<string, string | number | boolean> }) => { label?: string; end: () => void } | null;
const d = new Date();
const today = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
const mocks = vi.hoisted(() => ({ calls: [] as string[], rows: { hours: [] as unknown[], backlog: [] as unknown[], tasks: [] as unknown[] } }));
const bar = vi.hoisted(() => ({ handler: null as null | Handler, off: vi.fn() }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "local:one" },
  view: { params: {} },
  on: () => () => {},
  ui: { setTitle: () => {} },
  intents: { send: async () => ({ ok: true }) },
  activeInterval: () => () => {},
  call: async (name: string) => {
    mocks.calls.push(name);
    return name.includes("hour.list") ? { hours: mocks.rows.hours } : name.includes("backlog.list") ? { backlog: mocks.rows.backlog } : { tasks: mocks.rows.tasks };
  },
  bar: { onPreview: (h: Handler) => { bar.handler = h; return () => { bar.off(); if (bar.handler === h) bar.handler = null; }; } },
} }));

const { App } = await import("../src/App");
let root: HTMLDivElement;
const flush = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const ask = async (action: string, input: Record<string, string | number | boolean> = {}) => {
  let out: ReturnType<Handler> = null;
  await act(async () => { out = bar.handler?.({ action, input }) ?? null; });
  return out as ReturnType<Handler>;
};
const strip = () => root.querySelector(".bar-dry");
const tab = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("nav button")].find((b) => b.textContent === label);
const hour = { id: "h1", intention: "Write the Q3 summary", category: "Learning", workMode: "human", date: today, startTime: "14:00", status: "planned", updatedAt: "2026-12-12T08:00:00.000Z" };
const item = { id: "b1", title: "Draft pricing page", category: "Learning", energy: "High", minutes: 30, status: "open", updatedAt: "2026-12-12T08:00:00.000Z" };

beforeEach(async () => {
  mocks.calls = []; bar.handler = null; bar.off.mockClear();
  mocks.rows = { hours: [hour], backlog: [item], tasks: [{ id: "t1", title: "Sort receipts", status: "inbox" }] };
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); });
  await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("outlines the hour a delete would take, says Undo can put it back, and takes it away, calling nothing", async () => {
  expect(bar.handler).toBeTypeOf("function");
  const before = mocks.calls.length;
  const drawn = await ask("capital.hour.delete.v1", { id: "h1" });
  expect(drawn?.label).toBe("Would delete the hour at 14:00 today");
  expect(strip()?.textContent).toContain("“Write the Q3 summary” would come off the plan. Nothing has run yet.");
  expect(strip()?.querySelector(".bar-dry-undo")?.textContent).toBe("For 10 minutes, Undo in the bar can put it back on the plan.");
  expect(strip()?.querySelector("button, a, input")).toBeNull();
  expect(root.querySelector("article.dry-mark")?.textContent).toContain("Write the Q3 summary");
  await act(async () => { drawn?.end(); });
  expect(strip()).toBeNull();
  expect(root.querySelector(".dry-mark")).toBeNull();
  expect(mocks.calls.length).toBe(before);
});

it("draws a new hour as a ghost row in time order on today's timeline", async () => {
  const drawn = await ask("capital.hour.plan.v1", { intention: "Review the launch", category: "Learning", workMode: "human", date: today, startTime: "15:30" });
  expect(drawn?.label).toBe("Would plan an hour at 15:30 today");
  const rows = [...root.querySelectorAll("article")];
  expect(rows[0]?.textContent).toContain("Write the Q3 summary");
  expect(rows[1]?.classList.contains("dry-ghost")).toBe(true);
  expect(rows[1]?.getAttribute("aria-hidden")).toBe("true");
  expect(rows[1]?.querySelector(".time")?.textContent).toBe("3:30 PM");
  expect(rows[1]?.querySelector("strong")?.textContent).toBe("Review the launch");
  await act(async () => { drawn?.end(); });
  expect(root.querySelector(".dry-ghost")).toBeNull();
});

it("keeps the page shown and says where an opportunity's change shows", async () => {
  const drawn = await ask("capital.backlog.complete.v1", { id: "b1" });
  expect(drawn?.label).toBe("Would mark the opportunity completed and take it off the open backlog");
  expect(tab("Today")?.getAttribute("aria-current")).toBe("page");
  expect(strip()?.textContent).toContain("It shows on the Backlog page.");
  await act(async () => { tab("Backlog")?.click(); });
  expect(root.querySelector("article.dry-mark")?.textContent).toContain("Draft pricing page");
  expect(strip()?.textContent).not.toContain("It shows on the Backlog page.");
});

it("draws nothing for an action it does not dry-run, and lets go of the bar when it goes away", async () => {
  expect(await ask("capital.hour.list.v1")).toBeNull();
  expect(await ask("capital.promote.teamboard.v1", { title: "x" })).toBeNull();
  expect(strip()).toBeNull();
  await act(async () => { render(null, root); });
  expect(bar.off).toHaveBeenCalled();
});
