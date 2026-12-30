// Voice (dev.mini.voice) against the real binary: its own view (Talk / Read aloud / Debrief / Settings), settings that persist.
//
//   node tools/e2e/voice.e2e.mjs --binary target/release/mini   (or MINI_E2E_BINARY=...)
//
// No speech model and no microphone are set up here, so what is checked is what a person sees then: the "set up a voice model"
// card, the controls, the settings that are saved and read back after a reload, and the Debrief tab.
import assert from "node:assert/strict";
import { check, done, setup } from "./lib.mjs";

const t = await setup();
// Wide enough for the sidebar to stand beside the page (from 1100 px), where its button is.
const open = () => t.open("dev.mini.voice", { shell: "Voice", w: 1240, h: 700 });
const mic = (frame) => frame.getByRole("button", { name: "Start talking" });
try {
  const { frame } = await open();

  await check("the view opens on Talk, calm, with the main agent as target when there is a choice", async () => {
    await frame.getByRole("tab", { name: "Talk", exact: true }).waitFor();
    assert.equal(await frame.getByRole("tab", { name: "Talk", exact: true }).getAttribute("aria-selected"), "true");
    await mic(frame).waitFor();
    // The "Talk to" picker shows only when there are bots to choose from.
    if (await frame.getByRole("button", { name: /^Talk to\b/ }).count()) await frame.waitForSelector("text=Your main agent");
    await frame.waitForSelector(process.platform === "darwin" ? "text=⇧⌘Space" : "text=Ctrl+Shift+Space");
  });

  await check("without the Agent app it says so and offers Open Library", async () => {
    await frame.waitForSelector("text=The Agent app is not installed");
    await frame.getByRole("button", { name: "Open Library" }).waitFor();
  });

  await check("Start talking with no microphone allowed shows what to do, with Try again and Dismiss", async () => {
    await mic(frame).click();
    // Refused on a Mac; a computer without a microphone (a build machine) is told that instead.
    await frame.getByText(/^(Mini can't use the microphone|No microphone found)$/).waitFor();
    await frame.getByRole("button", { name: "Try again" }).waitFor();
    await frame.getByRole("button", { name: "Dismiss" }).click();
    await mic(frame).waitFor();
  });

  await check("Escape with nothing running does nothing harmful", async () => {
    await frame.locator("body").press("Escape");
    await mic(frame).waitFor();
  });

  await check("Debrief tab opens and Talk comes back", async () => {
    await frame.getByRole("tab", { name: "Debrief", exact: true }).click();
    assert.equal(await frame.getByRole("tab", { name: "Debrief", exact: true }).getAttribute("aria-selected"), "true");
    await frame.getByRole("tab", { name: "Talk", exact: true }).click();
    await mic(frame).waitFor();
    assert.equal(await frame.getByRole("tab", { name: "Talk", exact: true }).getAttribute("aria-selected"), "true");
  });

  // Settings opens on four rows; the rest are under "More voice options" (opened here, so every control can be checked).
  const openMore = async (f) => { const more = f.getByRole("button", { name: /^More voice options/ }); if ((await more.getAttribute("aria-expanded")) !== "true") await more.click(); };
  const settings = async () => { await frame.getByRole("button", { name: "Voice settings" }).click(); await frame.waitForSelector("text=Talk shortcut"); await openMore(frame); };
  await check("settings: every control is there and Done goes back", async () => {
    await settings();
    for (const label of ["Send after I stop talking", "Ignore noise and echo", "Say what it is doing", "Speak replies"]) await frame.getByRole("switch", { name: label }).waitFor();
    // "Input device" shows only when there is more than one microphone (or one was saved), so it is not required here.
    for (const text of ["When a session starts", "After Mini answers", "Speech recognition", "Language", "Voice"]) await frame.waitForSelector(`text=${text}`);
    await frame.getByRole("button", { name: "Done" }).click();
    await mic(frame).waitFor();
  });

  await check("settings: speech on this device lists what can be installed, with nothing installed yet", async () => {
    await settings();
    await frame.getByRole("region", { name: "Speech on this device", exact: true }).waitFor();
    // The catalog is macOS only for now; elsewhere the section says it is not available and offers no Install.
    if (process.platform === "darwin") {
      for (const name of ["Whisper base", "Pocket TTS"]) await frame.waitForSelector(`text=${name}`);
      assert.equal(await frame.getByRole("region", { name: "Speech on this device", exact: true }).getByRole("button", { name: "Install" }).count(), 2);
    } else {
      assert.equal(await frame.getByRole("region", { name: "Speech on this device", exact: true }).getByRole("button", { name: "Install" }).count(), 0);
    }
    await frame.getByRole("button", { name: "Done" }).click();
    await mic(frame).waitFor();
  });

  await check("settings changes are kept after a reload", async () => {
    // A separate browser (`fresh`): something on this Mac sends SIGTERM to a headless Chrome about 30 s after launch, and the checks
    // above have used up part of that time in the shared one.
    const { page, frame } = await t.open("dev.mini.voice", { fresh: true, shell: "Voice", w: 1240, h: 700 });
    await frame.getByRole("button", { name: "Voice settings" }).click();
    await frame.waitForSelector("text=Talk shortcut");
    await openMore(frame);
    const sw = (n) => frame.getByRole("switch", { name: n });
    const was = await sw("Ignore noise and echo").getAttribute("aria-checked");
    await sw("Ignore noise and echo").click();
    await frame.getByRole("combobox", { name: "When a session starts", exact: true }).selectOption({ label: "Wait for a tap" });
    await frame.getByRole("combobox", { name: "After Mini answers", exact: true }).selectOption({ label: "Keep listening" });
    const now = await sw("Ignore noise and echo").getAttribute("aria-checked");
    assert.notEqual(was, now);
    await page.waitForTimeout(800);
    await page.reload();
    // The real host serves Mini's own shell, which has no `#frame` (that is the dev host's single-app page): after a reload the shell
    // restores the pane, so wait for the new, attached Voice main-view iframe (the old one is detached).
    const deadline = Date.now() + 30000;
    const voiceMain = () => page.frames().find((f) => !f.isDetached() && f.url().includes("/apps/dev.mini.voice/") && new URL(f.url()).searchParams.get("view") === "main");
    let f2 = voiceMain();
    while (!f2) {
      if (Date.now() > deadline) throw new Error("the Voice view did not come back after the reload");
      await page.waitForTimeout(250);
      f2 = voiceMain();
    }
    await f2.getByRole("button", { name: "Voice settings" }).waitFor();
    await f2.getByRole("button", { name: "Voice settings" }).click();
    await f2.waitForSelector("text=Talk shortcut");
    assert.equal(await f2.getByRole("switch", { name: "Ignore noise and echo" }).getAttribute("aria-checked"), now);
    // Changed folded settings open "More voice options" by themselves.
    assert.equal(await f2.getByRole("button", { name: /^More voice options/ }).getAttribute("aria-expanded"), "true");
    assert.equal(await f2.getByRole("combobox", { name: "When a session starts", exact: true }).inputValue(), "tap");
    assert.equal(await f2.getByRole("combobox", { name: "After Mini answers", exact: true }).inputValue(), "listen");
  });
} finally {
  await t.close();
}
done(t.errors);
