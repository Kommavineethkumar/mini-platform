// @vitest-environment happy-dom
// Mini closed while this form was open: opened again, it has everything that was typed, also what waits under "More details".
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
const saved = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<typeof import("@mini/sdk")>()), mini: { typed: () => ({ call: async () => ({}) }), context: { workspace: "w1" }, settings: {}, on: () => () => {}, kv: {
  get: async (k: string) => saved.get(k), set: async (k: string, v: unknown) => { saved.set(k, structuredClone(v)); }, delete: async (k: string) => { saved.delete(k); }, list: async () => [...saved.keys()],
} } }));
import { KEEP_FORM_MS } from "@mini/kit/src/keptForm";
import { ThingForm } from "../src/ThingForm";
const settle = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const field = (label: string) => {
  const el = [...document.querySelectorAll<HTMLInputElement>("[role=dialog] :is(input, textarea)")].filter((i) => [...(i.labels ?? [])].some((l) => l.textContent?.startsWith(label))).at(-1);
  if (!el) throw new Error(`No field “${label}”`);
  return el;
};
const type = async (label: string, v: string) => { await act(async () => { const el = field(label); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const press = async (name: string) => { await act(async () => { [...document.querySelectorAll<HTMLElement>("[role=dialog] button")].filter((b) => b.textContent?.startsWith(name)).at(-1)?.click(); }); await settle(); };
/** Draws the form in a page of its own: what was on the last page never got to tidy up. */
async function open(onSave = vi.fn(async () => {})) {
  await act(async () => { render(<ThingForm places={[]} today="2026-12-25" currency="USD" onSave={onSave} onClose={() => {}} />, document.body.appendChild(document.createElement("div"))); });
  await settle();
  return onSave;
}

it("has back what was typed in it, and saves that", async () => {
  await open();
  await type("What is it", "Washing machine");
  await press("More details");
  await type("Serial number", "FD 9912");
  await settle(KEEP_FORM_MS + 50);
  expect(saved.size).toBe(1);
  const onSave = await open();
  expect(document.body.textContent).toContain("What you typed is back.");
  expect([field("What is it").value, field("Serial number").value]).toEqual(["Washing machine", "FD 9912"]);
  await press("Add thing");
  expect((onSave.mock.calls as unknown[][])[0]?.[0]).toMatchObject({ name: "Washing machine", serial: "FD 9912" });
});
