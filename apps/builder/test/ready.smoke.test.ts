// @vitest-environment happy-dom
// Every ready-made app run as the smoke run runs it (core/app/smoke.ts): its own script in a window, first with its examples, then
// with nothing kept. The buttons are pressed and the fields filled; nothing may go wrong, and nothing is saved for the widget or the
// reminders before the person adds something.
import { describe, expect, it } from "vitest";
import { FRESH_SEED } from "../src/core/app/smoke";
import { widgetData } from "../src/core/app/surfaces";
import { composeApp } from "../src/core/ready/compose";
import { HOME } from "../src/core/ready/home";
import { WORK } from "../src/core/ready/work";
import { runApp } from "./smokeRun";

describe.each([...WORK, ...HOME].map((s) => [s.id, composeApp(s).html, s] as const))("%s in the smoke run", (_id, html, spec) => {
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
});
