// @vitest-environment happy-dom
// Mini's own keys from inside an installed app (src/core/app/miniKeys.ts): the package's page tells Mini which one was pressed.
import { Window } from "happy-dom";
import { expect, it } from "vitest";
import { miniKeysSource } from "../src/core/app/miniKeys";
import { draftOf } from "../src/core/blueprints";
import { installPackage } from "../src/core/package";
import type { Draft } from "../src/core/types";
import { applyVisual, visualOf } from "../src/core/visual";
import { unzipStored } from "../src/core/zip";

const open = (platform = "Linux x86_64") => {
  const win = new Window(), sent: unknown[] = [];
  new Function("window", "parent", "navigator", "addEventListener", miniKeysSource())(win, { postMessage: (m: unknown) => sent.push(m) }, { platform, userAgent: "" }, win.addEventListener.bind(win));
  const press = (init: Record<string, unknown>, byPerson = true) => {
    const e = new win.KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    if (byPerson) Object.defineProperty(e, "isTrusted", { value: true });
    win.document.body.dispatchEvent(e);
    return e.defaultPrevented;
  };
  return { win, sent, press };
};

it("says that Ctrl+K was pressed, once while it is held, and nothing about other keys", () => {
  const { sent, press } = open();
  expect(press({ key: "k", ctrlKey: true })).toBe(true);
  press({ key: "k", ctrlKey: true, repeat: true });
  expect(press({ key: "k" })).toBe(false);
  expect(press({ key: "s", ctrlKey: true })).toBe(false);
  expect(sent).toEqual([{ mini: 1, type: "shell.key", combo: "Mod+K" }]);
});

it("uses Command on a Mac", () => {
  const { sent, press } = open("MacIntel");
  press({ key: "k", ctrlKey: true });
  press({ key: "k", metaKey: true });
  expect(sent).toEqual([{ mini: 1, type: "shell.key", combo: "Mod+K" }]);
});

it("leaves a key that the app took, and a press that a script made", () => {
  const { win, sent, press } = open();
  press({ key: "k", ctrlKey: true }, false);
  win.document.body.addEventListener("keydown", (e) => e.preventDefault());
  press({ key: "k", ctrlKey: true });
  expect(sent).toEqual([]);
});

it("is in every app that Builder packages, a page of its own or one made of blocks", () => {
  const page = "<!doctype html><html><head><title>Shop</title></head><body><main></main><script>document.title;</script></body></html>";
  const own = { ...draftOf("focus"), app: { html: page, header: { name: "Shop", description: "Orders", icon: "users", permissions: [] }, turns: [], head: -1, snapshots: {} } } as unknown as Draft;
  const blocks = draftOf("focus");
  for (const draft of [own, applyVisual(blocks, visualOf(blocks))]) expect(unzipStored(installPackage(draft))["ui/index.html"]).toContain(miniKeysSource());
});
