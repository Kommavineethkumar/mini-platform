// @vitest-environment happy-dom
// What an app's frame may open by itself. A new window is a website Mini never asked about, so an app that did not come with Mini gets
// none: it opens one with `mini.intents.send({ intent: "open.url" })`, which asks (IntentChooser.tsx).
import { expect, it } from "vitest";
import { frameAllow, frameSandbox } from "./AppFrame";

it("lets only an app that came with Mini open a new window", () => {
  expect(frameSandbox({ firstParty: true })).toBe("allow-scripts allow-forms allow-popups allow-modals allow-downloads");
  expect(frameSandbox({})).toContain("allow-popups"); // a host too old to say, which has no other apps
  expect(frameSandbox({ firstParty: false })).toBe("allow-scripts allow-forms allow-modals allow-downloads");
});

it("never gives an app Mini's own origin or the window it is in", () => {
  for (const firstParty of [true, false]) expect(frameSandbox({ firstParty })).not.toMatch(/allow-same-origin|allow-top-navigation|escape-sandbox/);
});

it("lets only an app that came with Mini fill the whole screen", () => {
  expect(frameAllow({ firstParty: true })).toBe("clipboard-read; clipboard-write; microphone; fullscreen; screen-wake-lock");
  expect(frameAllow({ firstParty: false })).toBe("clipboard-read; clipboard-write; microphone");
});
