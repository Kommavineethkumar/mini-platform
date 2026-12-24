// @vitest-environment happy-dom
// Every form in a dialog: Escape closes it while nothing was given, and asks first once something was.
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { writeFile } from "../src/core/file";
import { newCollection, newReq } from "../src/core/request";
import { json } from "./fakeHost";
import { type Drawn, draw, must, settle } from "./uiHarness";

let v: Drawn;
afterEach(() => { v.end(); document.body.replaceChildren(); });
const people = () => newCollection("People", [newReq({ name: "Open", url: "https://a.test/{{role}}" })]);
const pressEscape = async () => { await v.key(must(document.activeElement), "Escape"); };
const dialogs = () => v.all('[role="dialog"]').length;
const asks = () => v.all('[role="dialog"]').some((d) => d.textContent?.includes("Leave without saving?"));
const row = (name: string) => v.press(must(v.all('[role="menuitem"]').find((x) => v.named(x) === name), name));

describe.each<[name: string, label: string, typed: string, open: () => Promise<void>]>([
  ["Keep this value", "Name", "order", async () => {
    v = await draw(() => json({ id: 7 }), { before: (m) => { const r = m.fromText("https://a.test/x"); if ("req" in r) m.add(r.req); } });
    await v.send(); await v.press(v.value("id")); await row("Keep this value…");
  }],
  ["Run once for each row", "Paste cells from a spreadsheet", "role\nadmin", async () => {
    v = await draw(undefined, { labs: { rows: true }, before: (m) => { m.addSet(people()); m.showRun(m.state.set ?? ""); } });
    await v.press(v.button("Once for each row"));
  }],
])("%s", (_name, label, typed, open) => {
  it("closes at once on Escape while nothing was typed", async () => {
    await open();
    expect(dialogs()).toBe(1);
    await pressEscape();
    expect(dialogs()).toBe(0);
  });
  it("asks on Escape once something was typed, and Keep editing goes back to it", async () => {
    await open();
    await v.type(v.field(label), typed);
    await pressEscape();
    expect(asks()).toBe(true);
    await v.press(v.button("Keep editing"));
    expect(dialogs()).toBe(1);
    expect(v.field(label).value).toBe(typed);
  });
});

it("asks before a collection read from a file goes, and not before one is chosen", async () => {
  v = await draw();
  await v.press(v.button(/^Open a collection file/));
  await pressEscape();
  expect(dialogs()).toBe(0);
  await v.press(v.button(/^Open a collection file/));
  const box = must(v.all('input[type="file"]')[0]) as HTMLInputElement;
  Object.defineProperty(box, "files", { configurable: true, value: [new File([writeFile(people()).text], "people.tests.json")] });
  await act(async () => { box.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
  expect(v.all('[aria-label="Requests in the file"] li')).toHaveLength(1);
  await pressEscape();
  expect(asks()).toBe(true);
});
