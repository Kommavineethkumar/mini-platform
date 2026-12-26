// Which widget everyday words ask for (state/widgetAsked.ts), over the manifests of Mini's own apps.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { ShellApp } from "../api/client";
import { widgetAskedFor } from "./widgetAsked";

const dir = join(import.meta.dirname, "../../../../apps");
const apps = readdirSync(dir).flatMap((d) => {
  try { const manifest = JSON.parse(readFileSync(join(dir, d, "manifest.json"), "utf8")); return [{ id: manifest.id, enabled: true, manifest }]; } catch { return []; }
}) as unknown as ShellApp[];
const asked = (q: string, list = apps) => { const w = widgetAskedFor(q, list); return w && `${w.app}/${w.def.id}`.replace("dev.mini.", ""); };

it.each([
  ["bills due", "bills/upcoming"], ["what's next", "schedule/next"], ["What’s next?", "schedule/next"], ["water", "habits/today"], ["timers", "platform/timers"], ["timer", "platform/timers"],
  ["my reminders", "platform/reminders"], ["groceries", "cookbook/shopping"], ["dinner", "cookbook/tonight"], ["focus", "focus/active"], ["birthdays", "keepintouch/coming"], ["my open tasks", "teamboard/my-open"],
])("%s: %s", (q, want) => { expect(asked(q)).toBe(want); });

it("shows none for too few letters, half a word, a sentence, or words that fit more than one", () => {
  for (const q of ["", "ti", "wat", "time", "a b", "recent pages", "recent", "show me", "water the plants", "xylophone", "bills due and then some more things"]) expect([q, asked(q)]).toEqual([q, null]);
});

it("leaves out an app that is off, and a widget that waits for its settings or is made for the Dashboard alone", () => {
  expect(asked("water", apps.map((a) => ({ ...a, enabled: false })))).toBeNull();
  const one = (w: object) => [{ id: "x", enabled: true, manifest: { id: "x", name: "Garden", widgets: [{ id: "w", title: "Seeds", ...w }] } }] as unknown as ShellApp[];
  expect(asked("seeds", one({ placements: ["sidebar"] }))).toBe("x/w");
  expect(asked("seeds", one({ placements: ["dashboard"] }))).toBeNull();
  expect(asked("seeds", one({ placements: ["sidebar"], input: { required: ["place"] } }))).toBeNull();
});
