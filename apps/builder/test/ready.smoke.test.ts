// @vitest-environment happy-dom
// Every ready-made app run as the smoke run runs it (core/app/smoke.ts): its own script in a window, first with its examples, then
// with nothing kept. The buttons are pressed and the fields filled; nothing may go wrong, and nothing is saved for the widget or the
// reminders before the person adds something.
import { describe, expect, it } from "vitest";
import { FRESH_SEED } from "../src/core/app/smoke";
import { widgetData } from "../src/core/app/surfaces";
import { applyFields, readFields } from "../src/core/fieldsEdit";
import { newRow } from "../src/core/fieldRows";
import { composeApp } from "../src/core/ready/compose";
import { SPECS } from "../src/core/ready/specs";
import { retext } from "../src/core/words";
import { runApp } from "./smokeRun";

describe.each(SPECS.map((s) => [s.id, composeApp(s).html, s] as const))("%s in the smoke run", (_id, html, spec) => {
  // It presses every control the app has, which takes a while on a busy machine.
  it("starts with its examples, and nothing breaks when everything is pressed", { timeout: 40_000 }, async () => {
    const pass = await runApp(html, {});
    expect(pass.syntax).toBeUndefined();
    expect(pass.errors).toEqual([]);
    expect(pass.pressed.length).toBeGreaterThan(3);
    expect(pass.launch).toEqual({ reminders: 0, widget: false });
    // What a widget would show afterwards is one Mini can draw.
    if (pass.saved["app:widget"]) expect(widgetData(pass.saved["app:widget"], spec.name).kind).not.toBe("empty");
  });
  it("opens on its empty screens when nothing is kept", async () => {
    const pass = await runApp(html, { ...FRESH_SEED });
    expect(pass.errors).toEqual([]);
  });
  // Edit text (core/words.ts): its script names the button for the view that is open, and used to put the old words back.
  it("keeps other words put on its main button", async () => {
    const was = `New ${(spec.tables[Object.values(spec.views)[0].table] as { one: string }).one}`;
    const got = retext(html, was, "Put one in");
    if (!("html" in got)) throw new Error(got.miss);
    let shown: string | undefined;
    await runApp(got.html, { ...FRESH_SEED }, (words) => { shown = words("#add"); });
    expect(shown).toBe("Put one in");
  });
  // Fields (core/fieldsEdit.ts): the script reads its fields as it runs, so none of them may be one it cannot do without.
  it("runs with everything hidden that may be, and with a field of every kind added", { timeout: 40_000 }, async () => {
    const tables = readFields(html)?.tables ?? [];
    const kinds = ["text", "number", "date", "choice", "yesno", "email", "url", "long", "file"] as const;
    const got = applyFields(html, tables.map((t) => ({ ...t, rows: [...t.rows.filter((r) => r.stays), ...((extra) => [...extra, { ...newRow("Twice"), type: "worked" as const, work: { a: { field: extra[1]?.id ?? "" }, op: "times" as const, b: { typed: "2" } } }])(kinds.map((k) => newRow(`Extra ${k}`, k, ["One", "Two"])))] })));
    if (!("html" in got)) throw new Error(got.problem);
    const pass = await runApp(got.html, {});
    expect(pass.syntax).toBeUndefined();
    expect(pass.errors).toEqual([]);
  });
});
