// @vitest-environment happy-dom
// BLD-07: the Problems list offers one "Repair all safe ones" button once more than one row has a safe repair.
import { render, h } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Fix, Issue } from "../src/core/types";
import { Problems } from "../src/ui/Problems";
import { draftOf } from "../src/core/blueprints";
import { applyFix, validateDraft } from "../src/core/validate";

const fix = (id: string): Issue => ({ code: `c-${id}`, severity: "warn", message: `Fix ${id}`, fix: { kind: "addCapability", id, label: `Add ${id}` } });
let root: HTMLElement | undefined;
afterEach(() => { if (root) { render(null, root); root.remove(); root = undefined; } });
async function show(issues: Issue[], onFixAll?: (f: Fix[]) => void) {
  if (root) { render(null, root); root.remove(); }
  root = document.createElement("div"); document.body.append(root);
  await act(async () => { render(h(Problems, { issues, onFix: () => {}, onFixAll }), root!); });
  return [...root.querySelectorAll("button")].find((b) => b.textContent === "Repair all safe ones");
}

describe("Repair all safe ones", () => {
  it("passes every safe repair at once", async () => {
    const all = vi.fn();
    const b = await show([fix("kv"), fix("ntf"), { code: "x", severity: "error", message: "No fix here" }], all);
    expect(b).toBeTruthy();
    await act(async () => { (b as HTMLButtonElement).click(); });
    expect(all).toHaveBeenCalledTimes(1);
    expect((all.mock.calls[0][0] as { id: string }[]).map((f) => f.id)).toEqual(["kv", "ntf"]);
  });
  it("is not offered for one repair, or none", async () => {
    expect(await show([fix("kv")], vi.fn())).toBeUndefined();
    expect(await show([], vi.fn())).toBeUndefined();
  });
  it("applies together on a real draft without losing the earlier repair", () => {
    const d = draftOf("focus");
    const fixes = validateDraft(d).flatMap((i) => (i.fix ? [i.fix] : []));
    const next = fixes.reduce(applyFix, d);
    for (const f of fixes) if (f.kind === "set") expect(next[f.field]).toBe(f.value);
  });
});
