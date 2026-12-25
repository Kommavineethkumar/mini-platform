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
import { ChoreForm } from "../src/ChoreForm";
import { EntryDialog } from "../src/EntryDialog";
import { HandDialog } from "../src/HandDialog";
import { leftOff, smallForm } from "../src/leftOff";
import { NoteDialog } from "../src/NoteDialog";
const settle = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const field = (label: string) => {
  const el = [...document.querySelectorAll<HTMLInputElement>("[role=dialog] :is(input, textarea)")].filter((i) => [...(i.labels ?? [])].some((l) => l.textContent?.startsWith(label))).at(-1);
  if (!el) throw new Error(`No field “${label}”`);
  return el;
};
const type = async (label: string, v: string) => { await act(async () => { const el = field(label); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const press = async (name: string) => { await act(async () => { [...document.querySelectorAll<HTMLElement>("[role=dialog] button")].filter((b) => b.textContent?.startsWith(name)).at(-1)?.click(); }); await settle(); };
/** Draws the form in a page of its own: what was on the last page never got to tidy up. */
async function open(onSave = vi.fn(async () => {}), today = "2026-12-25") {
  await act(async () => { render(<ChoreForm form="add" places={[]} today={today} onSave={onSave} onClose={() => {}} />, document.body.appendChild(document.createElement("div"))); });
  await settle();
  return onSave;
}

it("has back what was typed in it, and saves that", async () => {
  await open();
  await type("What needs doing", "Clean the oven");
  await press("More details");
  await type("Notes", "With soda");
  await settle(KEEP_FORM_MS + 50);
  expect(saved.size).toBe(1);
  const onSave = await open();
  expect(document.body.textContent).toContain("What you typed is back.");
  expect([field("What needs doing").value, field("Notes").value]).toEqual(["Clean the oven", "With soda"]);
  await press("Add chore");
  expect((onSave.mock.calls as unknown[][])[0]?.[0]).toMatchObject({ name: "Clean the oven", notes: "With soda" });
});

it("still means the day it was typed on by “Today”, a week later", async () => {
  await act(async () => { document.body.replaceChildren(); }); saved.clear();
  await open();
  await type("What needs doing", "Wash the van");
  await press("Today");
  await settle(KEEP_FORM_MS + 50);
  const onSave = await open(undefined, "2027-01-01");
  await press("Add chore");
  expect((onSave.mock.calls as unknown[][])[0]?.[0]).toMatchObject({ name: "Wash the van", lastDone: "2026-12-25" });
});

it("has back the note of another day, a note for next time and a word with an ask for a hand", async () => {
  await act(async () => { document.body.replaceChildren(); }); saved.clear();
  const got: unknown[] = [], rest = { name: "Oven", onSave: async (...v: unknown[]) => { got.push(v); }, onClose: () => {} };
  const draw = async (form: Parameters<typeof render>[0]) => { await act(async () => { render(form, document.body.appendChild(document.createElement("div"))); }); await settle(20); };
  const forms = (today: string): [Parameters<typeof render>[0], string, string, string][] => [
    [<EntryDialog form={smallForm("done", "c1")} today={today} {...rest} />, "Note", "With soda", "Mark done"],
    [<EntryDialog form={smallForm("entry", "c1", "2026-12-01")} entry={{ date: "2026-12-01" }} today={today} {...rest} />, "Note", "New filter", "Save changes"],
    [<NoteDialog form={smallForm("note", "c1")} onRemove={async () => {}} {...rest} />, "What they should know", "Soda is out", "Leave note"],
    [<HandDialog form={smallForm("hand", "c1")} place="Studio" {...rest} />, "A word with it", "Back late", "Ask"],
  ];
  for (const [form, label, value] of forms("2026-12-25")) { await draw(form); await type(label, value); await settle(KEEP_FORM_MS + 50); }
  for (const [form, label, value, yes] of forms("2027-01-01")) { await draw(form); expect(field(label).value).toBe(value); await press(yes); }
  expect(got).toEqual([["2026-12-24", "With soda"], ["2026-12-01", "New filter"], ["Soda is out"], ["Back late"]]);
});

it("says which small form was open, and opens that one", () => {
  const on = vi.fn(), left = (form: string) => leftOff(form, (id) => (id === "c1" ? "Oven" : undefined), on);
  const entry = left(smallForm("entry", "c1", "2026-12-01"));
  expect(entry).toMatchObject({ title: "You were changing the history of “Oven”" });
  if (entry && entry !== "gone") entry.goOn();
  expect(on).toHaveBeenCalledWith("entry", "c1", "2026-12-01");
  expect([left(smallForm("note", "c9")), left("other c1")]).toEqual(["gone", null]);
});
