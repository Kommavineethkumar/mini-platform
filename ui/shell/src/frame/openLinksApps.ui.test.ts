// @vitest-environment happy-dom
// Open links together (labs.openlinks, off by default): the switch is a core setting no app can read, so the shell tells the Browser and
// the apps that may offer their links, and no other, when it changes and when a new document of theirs is ready while it is on.
import { afterEach, beforeEach, expect, it } from "vitest";
import { labOpenLinks } from "../state/labSignals";
import { markReady, registerFrame } from "./bridge";
import { OPEN_LINKS_APPS, OPEN_LINKS_COMMAND, wireOpenLinksApps } from "./openLinksApps";

const regs: { unregister(): void }[] = [];
function recorder(appId: string, itemId = `${appId}-1`) {
  const got: Record<string, unknown>[] = [];
  const win = { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window;
  const r = registerFrame({ itemId, appId, win, hostOrigin: "http://127.0.0.1:7410", handler: () => {} });
  regs.push(r);
  markReady(r.ctx);
  return () => got.filter((m) => m.type === "command" && m.name === OPEN_LINKS_COMMAND).map((m) => m.args);
}
beforeEach(() => { labOpenLinks.value = false; wireOpenLinksApps(); });
afterEach(() => { for (const r of regs.splice(0)) r.unregister(); labOpenLinks.value = false; });

it("says nothing while the lab stays off", () => {
  expect(recorder("dev.mini.browser")()).toEqual([]);
  expect(recorder("dev.mini.notes")()).toEqual([]);
});

it("tells every app that shares it, on each change, and no other app", () => {
  const told = [...OPEN_LINKS_APPS].map((id) => recorder(id)), other = recorder("dev.mini.terminal");
  labOpenLinks.value = true;
  labOpenLinks.value = false;
  for (const calls of told) expect(calls()).toEqual([{ on: true }, { on: false }]);
  expect(other()).toEqual([]);
  expect([...OPEN_LINKS_APPS]).toEqual(expect.arrayContaining(["dev.mini.browser", "dev.mini.notes", "dev.mini.schedule", "dev.mini.trips"]));
});

it("tells a new document once it is ready while the lab is on", () => {
  labOpenLinks.value = true;
  expect(recorder("dev.mini.notes", "late")()).toEqual([{ on: true }]);
});
