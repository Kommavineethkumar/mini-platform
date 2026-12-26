// @vitest-environment happy-dom
// Mini's own widgets wear an icon of their own, and every widget named here is one Platform tools really has.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { h, render } from "preact";
import { expect, it } from "vitest";
import { WidgetIcon, ownWidgetIcon } from "./widgetIcon";

const PLATFORM = "dev.mini.platform";
const manifest = JSON.parse(readFileSync(join(__dirname, "../../../../apps/platform/manifest.json"), "utf8")) as { widgets: { id: string }[] };

it("gives each of Mini's own widgets a different icon", () => {
  const icons = manifest.widgets.map((w) => ownWidgetIcon(PLATFORM, w.id));
  expect(icons.every(Boolean)).toBe(true);
  expect(new Set(icons).size).toBe(icons.length);
});
it("leaves every other app's widgets with the app's icon", () => {
  const draw = (app: string, widget: string) => { const root = document.createElement("div"); render(h(WidgetIcon, { app, widget, size: 16 }), root); return root.innerHTML; };
  expect(ownWidgetIcon("dev.mini.notes", "recent")).toBeUndefined();
  // The app's icon is still on its way here, so its place is held by the kit's box.
  expect(draw("dev.mini.notes", "recent")).toBe(draw("dev.mini.files", "recent-files"));
  expect(draw(PLATFORM, "clock")).not.toBe(draw("dev.mini.notes", "recent"));
});
