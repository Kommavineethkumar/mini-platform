// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { Portfolio } from "../src/Portfolio";
import type { PortfolioData } from "../src/portfolio-model";

const fx = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@mini/sdk", async load => ({
  ...await load<object>(),
  mini: { view: { params: {} }, portal: { request: fx.request }, ui: { setTitle() {} } },
}));
it.each(["duplicate click", "switch portfolio"] as const)("records only the current portfolio review after a %s", async action => {
  fx.request.mockReset();
  const data = (id: string): PortfolioData => ({ portfolio: { id, name: id, leadUserId: "lead" },
    view: "lead", items: [], projects: [], dependencies: [], reviewVersion: `visible-${id}` });
  let finish!: (result: unknown) => void;
  const pending = new Promise(resolve => { finish = resolve; });
  fx.request.mockImplementation(async (_account, method, path) => {
    if (method === "POST") return pending;
    if (path === "orgs/org/portfolios") return { portfolios: [
      { id: "first", name: "First portfolio", role: "lead" }, { id: "second", name: "Second portfolio", role: "lead" },
    ] };
    if (path === "portfolios/first") return data("first");
    if (path === "portfolios/second") return data("second");
    throw new Error(`Unexpected fixture request: ${path}`);
  });
  const root = document.body.appendChild(document.createElement("div"));
  const button = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Mark reviewed");
  const writes = () => fx.request.mock.calls.filter(call => call[1] === "POST");
  try {
    await act(() => render(<Portfolio ctx={{ account: "fixture", org: "fixture/org", workspace: "fixture/ws" }} />, root));
    await vi.waitFor(() => expect(button()?.disabled).toBe(false));
    const prior = button();
    const picker = root.querySelector<HTMLSelectElement>('select[aria-label="Portfolio"]');
    if (!prior || !picker) throw new Error("Missing portfolio review fixture");
    await act(() => {
      if (action === "switch portfolio") {
        picker.value = "second";
        picker.dispatchEvent(new Event("change", { bubbles: true }));
      }
      prior.click(); prior.click();
    });
    if (action === "duplicate click") {
      expect(writes()).toEqual([["fixture", "POST", "portfolios/first/reviews", { reviewVersion: "visible-first" }]]);
      expect(button()?.disabled).toBe(true);
    } else {
      expect(writes()).toEqual([]);
      await vi.waitFor(() => expect(button()?.disabled).toBe(false));
      await act(() => { button()?.click(); });
      expect(writes()).toEqual([["fixture", "POST", "portfolios/second/reviews", { reviewVersion: "visible-second" }]]);
    }
    await act(async () => { finish({ review: { id: "saved" } }); await pending; });
    expect(writes()).toHaveLength(1);
  } finally {
    finish({ review: { id: "saved" } });
    await act(() => render(null, root));
    root.remove();
  }
});
