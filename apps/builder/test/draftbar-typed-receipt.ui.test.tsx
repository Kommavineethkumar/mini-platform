// @vitest-environment happy-dom
import { h, render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Draft } from "../src/core/types";
vi.mock("@mini/kit", () => ({
  Banner: ({ children, role }: { children?: ComponentChildren; role?: string }) => h("p", { role }, children),
  Chip: ({ children }: { children?: ComponentChildren }) => h("span", null, children),
  ChipGroup: ({ children }: { children?: ComponentChildren }) => h("div", null, children),
  Icon: () => null,
}));
vi.mock("../src/core/blueprints", () => ({ blueprint: () => ({ title: "Synthetic template" }) }));
vi.mock("../src/core/examples", () => ({ EXAMPLES: [] }));
vi.mock("../src/core/readiness", () => ({ readiness: () => ({ score: 100 }) }));
vi.mock("../src/core/scaffold", () => ({
  agentPrompt: () => { throw Error("unexpected model path"); },
  parseAgentPlan: () => { throw Error("unexpected model path"); },
  planFromPrompt: () => ({ blueprint: "focus", source: "fake", why: "fixture" }),
  applyPlan: (_plan: unknown, draft: Draft) => ({ ...draft, name: "Proposed A" }),
  diffDrafts: () => ({ changes: [], files: [], replaces: false }),
}));
import { DraftBar } from "../src/ui/DraftBar";
let root: HTMLDivElement | undefined;
afterEach(() => {
  const host = root;
  if (host) { act(() => render(null, host)); host.remove(); root = undefined; }
});
const draft = { projectId: "fake-project", name: "Original", blueprint: "focus" } as Draft;
function deferred() {
  let resolve!: (value: boolean) => void;
  const promise = new Promise<boolean>((r) => { resolve = r; });
  return { promise, resolve };
}
async function fixture() {
  root = document.createElement("div");
  document.body.append(root);
  const pending = deferred();
  const onApply = vi.fn(() => pending.promise);
  const host = root;
  await act(async () => render(h("div", null,
    h(DraftBar, { draft, ask: null, initial: "first words", onApply }),
    h("button", { id: "outside" }, "Outside")), host));
  const input = host.querySelector<HTMLInputElement>("#db-in");
  const outside = host.querySelector<HTMLButtonElement>("#outside");
  const form = host.querySelector("form");
  if (!input || !outside || !form) throw Error("fixture controls missing");
  await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  const accept = [...host.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Accept");
  if (!accept) throw Error("fixture proposal missing");
  const type = (text: string) => act(() => {
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const acceptOnce = async () => {
    accept.focus();
    await act(async () => accept.click());
    expect(onApply).toHaveBeenCalledTimes(1);
  };
  const finish = async () => { await act(async () => { pending.resolve(true); await pending.promise; }); };
  return { host, input, outside, type, acceptOnce, finish, onApply };
}
describe("DraftBar accepted proposal words", () => {
  it("keeps newer input already written after the proposal was made", async () => {
    const f = await fixture();
    f.type("second words");
    await f.acceptOnce();
    await f.finish();
    expect(f.input.value).toBe("second words");
    expect(f.host.textContent).toContain("Applied: Proposed A.");
    expect(f.onApply).toHaveBeenCalledWith(expect.objectContaining({ name: "Proposed A" }), draft);
  });
  it("keeps newer input and deliberate outside focus while older acceptance settles", async () => {
    const f = await fixture();
    await f.acceptOnce();
    f.type("later words");
    f.outside.focus();
    await f.finish();
    expect(f.input.value).toBe("later words");
    expect(document.activeElement).toBe(f.outside);
    expect(f.onApply).toHaveBeenCalledTimes(1);
  });
  it("clears unchanged submitted words and retires the accepted proposal", async () => {
    const f = await fixture();
    await f.acceptOnce();
    await f.finish();
    expect(f.input.value).toBe("");
    expect(f.host.querySelector('[aria-label="Proposed draft"]')).toBeNull();
    expect(f.onApply).toHaveBeenCalledTimes(1);
  });
});
