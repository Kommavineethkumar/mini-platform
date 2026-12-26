// @vitest-environment happy-dom
// Mini closed while something was being written down: opened again, the box has it, with what was changed in the parts under it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
const saved = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<typeof import("@mini/sdk")>()), mini: { typed: () => ({ call: async () => ({}) }), context: { workspace: "w1" }, on: () => () => {}, kv: {
  get: async (k: string) => saved.get(k), set: async (k: string, v: unknown) => { saved.set(k, structuredClone(v)); }, delete: async (k: string) => { saved.delete(k); }, list: async () => [...saved.keys()],
} } }));
import { KEEP_FORM_MS } from "@mini/kit/src/keptForm";
import { AddDialog } from "../src/AddTitles";
import { EditDialog } from "../src/dialogs";
import type { Row } from "../src/rows";
const settle = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const field = (label: string) => {
  const el = [...document.querySelectorAll<HTMLInputElement>("[role=dialog] :is(input, textarea)")].filter((i) => i.getAttribute("aria-label") === label || [...(i.labels ?? [])].some((l) => l.textContent === label)).at(-1);
  if (!el) throw new Error(`No field “${label}”`);
  return el;
};
const type = async (label: string, v: string) => { await act(async () => { const el = field(label); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
/** In a page of its own: what was on the last page never got to tidy up. */
const draw = async (form: Parameters<typeof render>[0]) => { const at = document.body.appendChild(document.createElement("div")); await act(async () => { render(form, at); }); await settle(20); return at; };
const usual = { people: [], places: [], lists: [] }, BOX = "What do you want to watch or read";
const add = (start?: string) => <AddDialog rows={[]} usual={usual} today="2026-12-26" start={start} onAdd={async () => {}} onAddMany={async () => {}} onClose={() => {}} />;

it("has back what was being added, and a part of it that was changed", async () => {
  await draw(add()); await type(BOX, "Dune book from Ravi"); await type("Title", "Dune Messiah"); await settle(KEEP_FORM_MS + 50);
  const at = await draw(add());
  expect(document.body.textContent).toContain("What you typed is back.");
  expect([field(BOX).value, field("Title").value, field("Who told you").value]).toEqual(["Dune book from Ravi", "Dune Messiah", "Ravi"]);
  // Left by one's own choice, it is gone.
  await act(async () => { render(null, at); }); await settle(20);
  expect(saved.size).toBe(0);
  document.body.replaceChildren(); await draw(add()); expect(field(BOX).value).toBe("");
});
it("does not put older words over what a search handed on", async () => {
  document.body.replaceChildren(); saved.clear();
  await draw(add()); await type(BOX, "Heat film"); await settle(KEEP_FORM_MS + 50);
  await draw(add("Tampopo")); expect(field(BOX).value).toBe("Tampopo");
});
it("has back what was being changed, for its own title", async () => {
  document.body.replaceChildren(); saved.clear();
  const row = (id: string, name: string): Row => ({ id, name, kind: "film", state: "waiting", added: "2026-12-01", line: "Film" });
  const edit = (r: Row) => <EditDialog row={r} usual={usual} today="2026-12-26" onSave={async () => {}} onClose={() => {}} />;
  await draw(edit(row("a", "Heat"))); await type("Who told you", "Ana"); await settle(KEEP_FORM_MS + 50);
  await draw(edit(row("b", "Tampopo"))); expect(field("Who told you").value).toBe("");
  await draw(edit(row("a", "Heat"))); expect(field("Who told you").value).toBe("Ana");
});
