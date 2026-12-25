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
import { GiftDialog, PromiseDialog, SaidDialog, TalkDialog } from "../src/FormDialog";
import { PersonForm } from "../src/PersonForm";
const settle = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const field = (label: string) => {
  const el = [...document.querySelectorAll<HTMLInputElement>("[role=dialog] :is(input, textarea)")].filter((i) => i.getAttribute("aria-label") === label || [...(i.labels ?? [])].some((l) => l.textContent?.startsWith(label))).at(-1);
  if (!el) throw new Error(`No field “${label}”`);
  return el;
};
const type = async (label: string, v: string) => { await act(async () => { const el = field(label); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const press = async (name: string) => { await act(async () => { [...document.querySelectorAll<HTMLElement>("[role=dialog] button")].filter((b) => b.textContent?.startsWith(name)).at(-1)?.click(); }); await settle(); };
/** Draws the form in a page of its own: what was on the last page never got to tidy up. */
async function open(onSave = vi.fn(async () => {})) {
  await act(async () => { render(<PersonForm known={[]} names={[]} today="2026-12-25" onSave={onSave} onClose={() => {}} />, document.body.appendChild(document.createElement("div"))); });
  await settle();
  return onSave;
}

it("has back what was typed in it, and saves that", async () => {
  await open();
  await type("Name", "Maya");
  await press("More details");
  await type("How you know them", "From the mill");
  await settle(KEEP_FORM_MS + 50);
  expect(saved.size).toBe(1);
  const onSave = await open();
  expect(document.body.textContent).toContain("What you typed is back.");
  expect([field("Name").value, field("How you know them").value]).toEqual(["Maya", "From the mill"]);
  await press("Add person");
  expect((onSave.mock.calls as unknown[][])[0]?.[0]).toMatchObject({ name: "Maya", how: "From the mill" });
});

it("has back what was written in the small windows, each for its own person", async () => {
  const draw = async (form: Parameters<typeof render>[0]) => { await act(async () => { render(form, document.body.appendChild(document.createElement("div"))); }); await settle(20); };
  const common = { today: "2026-12-25", onSave: async () => {}, onClose: () => {} };
  await draw(<TalkDialog form="talk p1" name="Maya" {...common} />);
  await type("What was said", "The new job starts in March");
  await draw(<PromiseDialog form="promise p1" name="Maya" {...common} />);
  await type("What you promised", "Send the photos");
  await settle(KEEP_FORM_MS + 50);
  await draw(<TalkDialog form="talk p2" name="Theo" {...common} />);
  expect(field("What was said").value).toBe("");
  await draw(<TalkDialog form="talk p1" name="Maya" {...common} />);
  expect(field("What was said").value).toBe("The new job starts in March");
  await draw(<PromiseDialog form="promise p1" name="Maya" {...common} />);
  expect(field("What you promised").value).toBe("Send the photos");
});

it("notes a talk on the day it was written about, a week later too", async () => {
  await act(async () => { document.body.replaceChildren(); }); saved.clear();
  const draw = async (form: Parameters<typeof render>[0]) => { await act(async () => { render(form, document.body.appendChild(document.createElement("div"))); }); await settle(20); };
  const onSave = vi.fn(async (_v: { date: string; note: string }) => {});
  const said = (today: string) => <SaidDialog form="said p1" name="Maya" today={today} onSave={onSave} onClose={() => {}} />, talk = (today: string) => <TalkDialog form="talk p1" name="Maya" today={today} onSave={onSave} onClose={() => {}} />;
  await draw(said("2026-12-25")); await type("What was said", "She moves in March"); await settle(KEEP_FORM_MS + 50);
  await draw(said("2027-01-01"));
  expect(document.body.textContent).toContain("Maya, 25 Dec");
  await press("Save");
  await draw(talk("2026-12-25")); await type("What was said", "The new job"); await settle(KEEP_FORM_MS + 50);
  await draw(talk("2027-01-01")); await press("Save talk");
  expect(onSave.mock.calls.map(([v]) => v.date)).toEqual(["2026-12-25", "2026-12-24"]);
});

it("has back a change to a gift idea, for that idea only", async () => {
  await act(async () => { document.body.replaceChildren(); }); saved.clear();
  const draw = async (form: Parameters<typeof render>[0]) => { await act(async () => { render(form, document.body.appendChild(document.createElement("div"))); }); await settle(20); };
  const onSave = vi.fn(async (_v: { idea: string; given: string }) => {});
  const gift = (id: string, idea: string) => <GiftDialog form={`entry p1 ${id}`} name="Maya" gift={{ id, idea }} today="2026-12-25" onSave={onSave} onClose={() => {}} />;
  await draw(gift("g1", "Scarf")); await type("Gift idea", "Red scarf"); await type("Given on", "2026-12-24"); await settle(KEEP_FORM_MS + 50);
  await draw(gift("g2", "Teapot"));
  expect(field("Gift idea").value).toBe("Teapot");
  await draw(gift("g1", "Scarf"));
  await press("Save changes");
  expect(onSave.mock.calls[0]?.[0]).toEqual({ idea: "Red scarf", given: "2026-12-24" });
});
