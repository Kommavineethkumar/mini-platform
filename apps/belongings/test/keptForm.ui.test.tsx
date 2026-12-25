// @vitest-environment happy-dom
// Mini closed while this form was open: opened again, it has everything that was typed, also what waits under "More details".
import { render } from "preact";
import { act } from "preact/test-utils";
import { beforeEach, expect, it, vi } from "vitest";
const saved = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<typeof import("@mini/sdk")>()), mini: { typed: () => ({ call: async () => ({}) }), context: { workspace: "w1" }, settings: {}, on: () => () => {}, kv: {
  get: async (k: string) => saved.get(k), set: async (k: string, v: unknown) => { saved.set(k, structuredClone(v)); }, delete: async (k: string) => { saved.delete(k); }, list: async () => [...saved.keys()],
} } }));
import { KEEP_FORM_MS } from "@mini/kit/src/keptForm";
import { LendDialog } from "../src/dialogs";
import type { ThingRow } from "../src/rows";
import type { Me, Row } from "../src/equipment";
import { AskDialog, BookDialog, BrokenDialog, CareDialog, TellDialog, WantDialog } from "../src/SharedDialogs";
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

beforeEach(async () => { await settle(20); saved.clear(); document.body.replaceChildren(); });
const PHOTO = { photo: "data:image/jpeg;base64,/9j/AAAA", thumb: "data:image/jpeg;base64,/9j/BBBB" };
const draw = async (form: Parameters<typeof render>[0], at = document.body.appendChild(document.createElement("div"))) => { await act(async () => { render(form, at); }); await settle(20); return at; };

it("has back the photos that were picked, saves them with the thing, and keeps none once the form is closed", async () => {
  saved.set("typed.photo.a.000", PHOTO); saved.set("typed.photo.b.000", { photo: "nothing" });
  const onSave = vi.fn(async (_fields: unknown, _pictures: unknown) => {});
  const at = await draw(<ThingForm places={[]} today="2026-12-25" currency="USD" onSave={onSave} onClose={() => {}} />);
  expect(document.body.textContent).toContain("What you typed is back.");
  expect(document.body.textContent).toContain("1 photo chosen");
  await type("What is it", "Washing machine");
  await press("Add thing");
  expect(onSave.mock.calls[0]?.[1]).toEqual([PHOTO]);
  await draw(null, at);
  expect([...saved.keys()]).toEqual([]);
});

it("starts without old photos when it was opened for another thing", async () => {
  saved.set("typed.photo.a.000", PHOTO);
  await draw(<ThingForm start={{ brief: true, name: "Tent" }} places={[]} today="2026-12-25" currency="USD" onSave={async () => {}} onClose={() => {}} />);
  expect(document.body.textContent).not.toContain("photo chosen");
  expect([...saved.keys()].filter((k) => k.startsWith("typed.photo."))).toEqual([]);
});

it("has back what was typed about a shared thing, in that list only", async () => {
  const tell = (list: string) => draw(<TellDialog form={`add@${list}`} team="Studio" onSave={async () => {}} onClose={() => {}} />);
  await tell("p1");
  await type("What is it", "Projector");
  await settle(KEEP_FORM_MS + 50);
  await tell("p2");
  expect(field("What is it").value).toBe("");
  await tell("p1");
  expect(field("What is it").value).toBe("Projector");
});

it("has back who a thing was being lent to, for that thing only", async () => {
  const onSave = vi.fn(async (_loan: { to: string; since: string }) => {});
  const lend = (id: string, today = "2026-12-25") => draw(<LendDialog row={{ id, name: "Drill", canReturn: false, underWarranty: false, photos: 0 } satisfies ThingRow} today={today} onSave={onSave} onClose={() => {}} />);
  await lend("t1");
  await type("Who has it", "Ravi");
  await settle(KEEP_FORM_MS + 50);
  await lend("t2");
  expect(field("Who has it").value).toBe("");
  await lend("t1", "2027-01-08"); // two weeks later it was still lent on the day it was written down
  await press("Lend it");
  expect(onSave.mock.calls[0]?.[0]).toMatchObject({ to: "Ravi", since: "2026-12-25" });
});

it("has back the days of a booking, a word with an ask, a fault, regular care and what was looked for", async () => {
  const me: Me = { id: "u2", name: "Ben", manages: false }, row: Row = { key: "i:1", seq: 1, item: { kind: "item", name: "Projector", owner: { id: "u1", name: "Asha" } }, asks: [] };
  const got: unknown[] = [], onSave = async (...v: unknown[]) => { got.push(v); }, rest = { onSave, onClose: () => {} };
  const forms = (today: string): [Parameters<typeof render>[0], string, string, string][] => [
    [<BookDialog form="book:i:1@p" row={row} rows={[row]} me={me} today={today} {...rest} />, "Until", "2027-01-20", "Book it"],
    [<AskDialog form="ask:i:1@p" row={row} {...rest} />, "When or what for", "Friday's demo", "Ask for it"],
    [<BrokenDialog form="broken:i:1@p" row={row} me={me} team="Studio" {...rest} />, "What is wrong", "The lamp is dark", "Tell the team"],
    [<CareDialog form="care:i:1@p" item={row.item} me={me} today={today} onEnd={() => {}} {...rest} />, "What it needs", "Clean the lens", "Save"],
    [<WantDialog form="want@p" team="Studio" what="" today={today} {...rest} />, "What do you need", "Label printer", "Ask everyone"],
  ];
  for (const [form, label, value] of forms("2026-12-25")) { await draw(form); await type(label, value); await settle(KEEP_FORM_MS + 50); }
  expect(saved.size).toBe(5);
  for (const [form, label, value, yes] of forms("2026-12-26")) { await draw(form); expect(field(label).value).toBe(value); await press(yes); }
  expect(got).toEqual([[[row], "2026-12-26", "2027-01-20"], ["Friday's demo"], ["The lamp is dark"], [{ what: "Clean the lens", every: "3m", on: "2026-12-25" }], ["Label printer", "2027-01-01"]]);
});

it("books from the first free day when the days of a booking went by meanwhile", async () => {
  const me: Me = { id: "u2", name: "Ben", manages: false }, row: Row = { key: "i:1", seq: 1, item: { kind: "item", name: "Projector", owner: { id: "u1", name: "Asha" } }, asks: [] };
  const book = (today: string) => draw(<BookDialog form="book:i:1@p" row={row} rows={[row]} me={me} today={today} onSave={async () => {}} onClose={() => {}} />);
  await book("2026-12-25"); await type("Until", "2027-01-20"); await settle(KEEP_FORM_MS + 50);
  await book("2027-01-10");
  expect([field("From").value, field("Until").value]).toEqual(["2027-01-11", "2027-01-20"]);
  await book("2027-02-01");
  expect([field("From").value, field("Until").value]).toEqual(["2027-02-02", "2027-02-02"]);
});
