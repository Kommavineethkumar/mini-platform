// @vitest-environment happy-dom
// The Island app's frame loads after the first screen (afterPage.ts). Its box is placed when it arrives: a box left at "none"
// is not laid out, so the app could never measure itself and take the island over.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { ISLAND_ID } from "../../state/island";
import { apps } from "../../state/store";
import { bringVoiceFrames, resetVoiceFramesForTest } from "./afterPage";
import { IslandHost } from "./IslandHost";

vi.mock("../AppFrame", () => ({ AppFrame: () => null }));

const root = document.createElement("div");
const box = () => root.querySelector<HTMLElement>(".vi-host")?.dataset.box;
afterEach(() => { act(() => { render(null, root); }); apps.value = []; resetVoiceFramesForTest(); vi.unstubAllGlobals(); });

it("the Island's box is placed when its frame arrives after the first screen", async () => {
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  document.body.append(root);
  apps.value = [{ id: ISLAND_ID, version: "1.0.0", enabled: true, manifest: { name: "Island", entry: { ui: "index.html" }, views: [{ id: "bar", title: "Island", slots: ["topbar-island"] }] } } as never];
  await act(async () => { render(h(IslandHost, {}), root); });
  await new Promise((r) => setTimeout(r, 60)); // the placing asked for at mount is over, as it is in a real start
  expect(box()).toBeUndefined();
  await act(async () => { bringVoiceFrames(); });
  await vi.waitFor(() => expect(box()).toBe("probe"));
});
