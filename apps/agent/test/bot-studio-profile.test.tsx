// @vitest-environment happy-dom
// Bot Studio's Profile tab: who the bot is, edited in the same fields the create flow uses (name, tagline, about,
// avatar, greeting, starters), with its empty chat beside them as a preview that follows every keystroke. Nothing is
// written until Save; Discard puts the fields back; a field nobody touched here is never written back as an older copy.
import { botLook } from "@mini/kit";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { K } from "../src/core/store";
import * as images from "../src/ui/images";
import { KETTLE } from "./drawings";
import { studioHarness } from "./studioHarness";

const h = studioHarness();

const profile = () => h.panel("overview");
const preview = () => h.section("overview", "Preview");
const named = <T extends HTMLElement = HTMLInputElement>(label: string) => h.field<T>(label, profile());
const save = () => h.button("Save profile", profile());
const discard = () => h.button("Discard changes", profile());
/** The look a bot's stored record holds. */
const lookOf = (bot: Record<string, unknown> | undefined) => (bot?.botIdentity as { look?: { hue?: number; seed?: string; icon?: string; drawn?: boolean } } | undefined)?.look;
const said = (role: "status" | "alert") => [...profile().querySelectorAll(`[role="${role}"]`)].map((x) => x.textContent?.trim() ?? "");

describe("Bot Studio's Profile tab", () => {
  it("shows who the bot is in fields, its first words, and its empty chat as a preview", async () => {
    const { c, data, scout } = await h.setup();
    await h.patchBot(c, data, scout, { botIdentity: { tagline: "Finds things out", about: "Reads the release notes.", greeting: "Hello.", starters: ["One", "Two"] } });
    await h.open(c, scout);
    expect(h.sections("overview")).toEqual(["Identity", "First words", "Preview", "History", "Export this bot"]);
    expect(named("Name").value).toBe("Scout");
    expect(named("Tagline").value).toBe("Finds things out");
    expect(named<HTMLTextAreaElement>("About").value).toBe("Reads the release notes.");
    expect(named<HTMLTextAreaElement>("Greeting").value).toBe("Hello.");
    expect(named("Starter 2").value).toBe("Two");
    expect(preview()?.querySelector(".bot-welcome-name")?.textContent).toBe("Scout");
    expect(preview()?.querySelector(".bot-welcome-tagline")?.textContent).toBe("Finds things out");
    expect([...(preview()?.querySelectorAll(".bot-starters button") ?? [])].map((b) => b.textContent)).toEqual(["One", "Two"]);
  });

  it("has nothing to save until something is changed", async () => {
    const { c, scout } = await h.setup();
    await h.open(c, scout);
    expect(save()?.disabled).toBe(true);
    expect(discard()).toBeUndefined();
    expect(said("status")).not.toContain("Unsaved changes");
  });

  it("the preview follows what is typed, and nothing is written until Save", async () => {
    const { c, data, scout } = await h.setup();
    await h.open(c, scout);
    await h.type(named("Tagline"), "Finds things out");
    await h.type(named<HTMLTextAreaElement>("Greeting"), "Hello. What should I look into?");
    expect(preview()?.querySelector(".bot-welcome-tagline")?.textContent).toBe("Finds things out");
    expect(preview()?.querySelector(".bot-greeting")?.textContent).toBe("Hello. What should I look into?");
    expect(said("status")).toContain("Unsaved changes");
    expect(save()?.disabled).toBe(false);
    expect((h.stored(data, scout)?.botIdentity as { tagline?: string } | undefined)?.tagline).toBeUndefined();
  });

  it("Save writes the name and the identity, and says so", async () => {
    const { c, data, scout } = await h.setup();
    await h.open(c, scout);
    await h.type(named("Name"), "Hawk");
    await h.type(named("Tagline"), "Watches the build");
    await h.type(named<HTMLTextAreaElement>("About"), "Reads every run and says what broke.");
    await h.type(named("Starter 1"), "What broke today?");
    await h.type(named("Avatar mark"), "H");
    await h.click(save());
    await h.settle(60);
    expect(h.stored(data, scout)).toMatchObject({
      title: "Hawk",
      botIdentity: { tagline: "Watches the build", about: "Reads every run and says what broke.", starters: ["What broke today?"], look: { glyph: "H" } },
    });
    expect(said("status")).toContain("Saved.");
    expect(said("status")).not.toContain("Unsaved changes");
    expect(save()?.disabled).toBe(true);
    expect(named("Name").value).toBe("Hawk");
  });

  it("changes the avatar's colour in the preview, and Shuffle gives it a new face and that face's colour", async () => {
    const { c, data, scout } = await h.setup();
    await h.open(c, scout);
    const face = () => preview()?.querySelector<HTMLElement>(".bot-welcome .mini-bot");
    await h.type(named("Avatar colour"), "200");
    expect(face()?.style.getPropertyValue("--bot-h")).toBe("200");
    await h.click(save());
    await h.settle(60);
    expect(lookOf(h.stored(data, scout))?.hue).toBe(200);
    await h.click(h.button("Shuffle", profile()));
    await h.click(save());
    await h.settle(60);
    const look = lookOf(h.stored(data, scout));
    expect(look?.hue).toBe(botLook(look?.seed ?? "").hue);
    expect(look?.seed).toBeTruthy();
    expect(look?.seed).not.toBe(scout);
  });

  it("Discard puts the fields and the preview back as the bot is", async () => {
    const { c, data, scout } = await h.setup();
    await h.open(c, scout);
    await h.type(named("Name"), "Hawk");
    expect(preview()?.querySelector(".bot-welcome-name")?.textContent).toBe("Hawk");
    await h.click(discard());
    expect(named("Name").value).toBe("Scout");
    expect(preview()?.querySelector(".bot-welcome-name")?.textContent).toBe("Scout");
    expect(save()?.disabled).toBe(true);
    expect(h.stored(data, scout)?.title).toBe("Scout");
  });

  it("says why it cannot be saved, in words, and writes nothing", async () => {
    const { c, data, scout } = await h.setup();
    await h.open(c, scout);
    await h.type(named("Name"), "  ");
    await h.type(named("Tagline"), "Finds things out");
    await h.click(save());
    await h.settle(40);
    expect(said("alert")).toContain("Give your bot a name.");
    expect(h.stored(data, scout)?.title).toBe("Scout");
    expect(h.stored(data, scout)?.botIdentity).toBeUndefined();
    expect(named("Tagline").value).toBe("Finds things out"); // what was typed is still there to fix
  });

  it("never writes an older copy of a field it did not change", async () => {
    const { c, data, scout } = await h.setup();
    await h.open(c, scout);
    await h.type(named<HTMLTextAreaElement>("About"), "Reads the release notes.");
    // Another pane gives the bot a tagline while this one is still being edited.
    await h.patchBot(c, data, scout, { botIdentity: { tagline: "From elsewhere" } });
    expect(named("Tagline").value).toBe("From elsewhere");
    await h.click(save());
    await h.settle(60);
    expect(h.stored(data, scout)?.botIdentity).toMatchObject({ tagline: "From elsewhere", about: "Reads the release notes." });
  });

  it("cannot be saved while the bot is working, and says so", async () => {
    const { c, scout } = await h.setup();
    await h.open(c, scout);
    await h.type(named("Tagline"), "Finds things out");
    await act(async () => { c.set({ sessions: { ...c.state.sessions, [scout]: { ...c.state.sessions[scout], running: true } as never } }); });
    expect(save()?.disabled).toBe(true);
    expect(said("status").join(" ")).toMatch(/Scout is working\. Save when the run is done\./);
  });

  it("shows a chosen picture in the preview, keeps it on Save, and takes it away again", async () => {
    vi.stubGlobal("createImageBitmap", async () => ({ width: 400, height: 400, close: () => undefined }));
    class FakeCanvas {
      constructor(public width: number, public height: number) {}
      getContext() { return { fillStyle: "", fillRect() {}, drawImage() {} }; }
      async convertToBlob(o: { type: string }) { return new Blob([new Uint8Array(900)], { type: o.type }); }
    }
    vi.stubGlobal("OffscreenCanvas", FakeCanvas);
    const { c, data, scout } = await h.setup();
    await h.open(c, scout);
    const input = profile().querySelector(`input[type="file"]`) as HTMLInputElement;
    Object.defineProperty(input, "files", { configurable: true, value: [new File([new Uint8Array(2000)], "face.png", { type: "image/png" })] });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await h.settle(60);
    expect(preview()?.querySelector(".bot-welcome .mini-bot .mini-bot-pic")).not.toBeNull();
    expect(data.get(K.botPicture(scout))).toBeUndefined(); // not kept until Save
    expect(said("status")).toContain("Unsaved changes");
    await h.click(save());
    await h.settle(80);
    expect(String(data.get(K.botPicture(scout)))).toMatch(/^data:image\//);
    expect((await c.store.getConversation(scout))?.botIdentity?.look?.picture).toBe(true);
    expect(preview()?.querySelector(".bot-welcome .mini-bot .mini-bot-pic")).not.toBeNull();

    await h.click(h.button("Remove picture", profile()));
    expect(preview()?.querySelector(".bot-welcome .mini-bot .mini-bot-pic")).toBeNull();
    expect(String(data.get(K.botPicture(scout)))).toMatch(/^data:image\//); // still the bot's until Save
    await h.click(save());
    await h.settle(80);
    expect(data.get(K.botPicture(scout))).toBeUndefined();
    expect((await c.store.getConversation(scout))?.botIdentity?.look?.picture).toBeUndefined();
  });

  it("changes the icon to another of Mini's, and draws a new one that is kept only on Save", async () => {
    const { c, data, scout } = await h.setup({ reply: KETTLE });
    await h.open(c, scout);
    const face = () => preview()?.querySelector<HTMLElement>(".bot-welcome .mini-bot");
    const choice = (name: string) => profile().querySelector<HTMLElement>(`[data-bot-icon="${name}"]`);
    // Nobody chose one: it wears the one that goes with its name, and the grid says so.
    expect(face()?.dataset.icon).toBe("research");
    expect(choice("research")?.getAttribute("aria-checked")).toBe("true");
    await h.click(choice("garden"));
    expect(face()?.dataset.icon).toBe("garden");
    await h.click(save());
    await h.settle(60);
    expect(lookOf(h.stored(data, scout))?.icon).toBe("garden");

    await h.type(named("What the icon should be"), "a kettle");
    await h.click(h.button("Draw a new icon", profile()));
    await h.settle(200);
    expect(face()?.hasAttribute("data-drawn")).toBe(true);
    expect(data.get(K.botPicture(scout))).toBeUndefined(); // not kept until Save
    await h.click(save());
    await h.settle(80);
    expect(String(data.get(K.botPicture(scout)))).toMatch(/^data:image\/png;/);
    expect(lookOf(h.stored(data, scout))).toMatchObject({ icon: "garden", picture: true, drawn: true });

    // One of Mini's again: the drawing goes.
    await h.click(choice("mail"));
    await h.click(save());
    await h.settle(80);
    expect(data.get(K.botPicture(scout))).toBeUndefined();
    expect(lookOf(h.stored(data, scout))).toMatchObject({ icon: "mail" });
    expect(lookOf(h.stored(data, scout))?.drawn).toBeUndefined();
  });

  it("says why no icon was drawn and leaves the one it has", async () => {
    const { c, scout } = await h.setup();
    await h.open(c, scout);
    await h.click(h.button("Draw a new icon", profile()));
    await h.settle(200);
    expect(said("status").join(" ")).toContain("No drawing came out well enough");
    expect(preview()?.querySelector<HTMLElement>(".bot-welcome .mini-bot")?.dataset.icon).toBe("research");
  });

  it("keeps the newer avatar when the older file finishes reading last", async () => {
    const { c, scout } = await h.setup();
    await h.open(c, scout);
    const first = "data:image/png;base64,b2xk";
    const second = "data:image/png;base64,bmV3";
    let finish!: (src: string) => void;
    const read = vi.spyOn(images, "readBotPicture").mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; })).mockResolvedValueOnce(second);
    const input = profile().querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error("Missing avatar file input");
    const choose = (name: string) => act(async () => {
      Object.defineProperty(input, "files", { configurable: true, value: [new File(["fixture"], name, { type: "image/png" })] });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const source = () => preview()?.querySelector(".bot-welcome .mini-bot .mini-bot-pic")?.getAttribute("src");
    await choose("old.png");
    await choose("new.png");
    expect(read).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(source()).toBe(second));
    await act(async () => { finish(first); });
    expect(source()).toBe(second);
  });

  it.each(["complete", "discard"] as const)("waits for the selected avatar before saving the profile (%s)", async outcome => {
    const { c, data, scout } = await h.setup();
    await h.open(c, scout);
    await h.type(named("Tagline"), "Keep this exact tagline");
    const file = new File(["fixture"], "avatar.png", { type: "image/png" });
    const src = "data:image/png;base64,bmV3";
    let finish!: (value: string) => void;
    const held = new Promise<string>(resolve => { finish = resolve; });
    vi.spyOn(images, "readBotPicture").mockReturnValueOnce(held).mockResolvedValue(src);
    const writeProfile = vi.spyOn(c, "saveBotProfile");
    const writePicture = vi.spyOn(c, "setBotPicture");
    const input = profile().querySelector<HTMLInputElement>('input[type="file"]');
    const submit = save();
    if (!input || !submit) throw new Error("Missing Profile controls");
    try {
      await act(() => {
        Object.defineProperty(input, "files", { configurable: true, value: [file] });
        input.dispatchEvent(new Event("change", { bubbles: true }));
        submit.click();
      });
      await h.settle();
      expect(writeProfile).not.toHaveBeenCalled();
      expect(writePicture).not.toHaveBeenCalled();
      expect(save()?.disabled).toBe(true);
      expect(said("status")).toContain("Reading the selected picture…");
      expect(discard()?.disabled).toBe(false);

      if (outcome === "discard") {
        await h.click(discard());
        expect(said("status")).not.toContain("Reading the selected picture…");
        await h.type(named("Tagline"), "Keep replacement text only");
        expect(save()?.disabled).toBe(false);
      }
      await act(async () => { finish(src); await held; });
      const shown = () => preview()?.querySelector(".bot-welcome .mini-bot .mini-bot-pic")?.getAttribute("src");
      if (outcome === "complete") await vi.waitFor(() => expect(shown()).toBe(src));
      else expect(shown()).toBeUndefined();
      expect(said("status")).not.toContain("Reading the selected picture…");
      expect(writeProfile).not.toHaveBeenCalled();
      expect(writePicture).not.toHaveBeenCalled();

      await h.click(save());
      await vi.waitFor(() => expect(writeProfile).toHaveBeenCalledTimes(1));
      if (outcome === "complete") {
        expect(writePicture).toHaveBeenCalledExactlyOnceWith(scout, file);
        await vi.waitFor(() => expect(data.get(K.botPicture(scout))).toBe(src));
      } else {
        expect(writePicture).not.toHaveBeenCalled();
        expect(data.get(K.botPicture(scout))).toBeUndefined();
      }
      const tagline = outcome === "complete" ? "Keep this exact tagline" : "Keep replacement text only";
      expect((await c.store.getConversation(scout))?.botIdentity?.tagline).toBe(tagline);
    } finally { finish(src); }
  });

  it("accepts a rapid Profile Save once and keeps a newer avatar as a draft", async () => {
    const { c, data, scout } = await h.setup();
    await h.open(c, scout);
    const oldFile = new File(["old"], "old.png", { type: "image/png" });
    const newFile = new File(["new"], "new.png", { type: "image/png" });
    const oldSrc = "data:image/png;base64,b2xk";
    const newSrc = "data:image/png;base64,bmV3";
    vi.spyOn(images, "readBotPicture").mockImplementation(async (file) => file === oldFile ? oldSrc : newSrc);
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    const saveProfile = vi.spyOn(c, "saveBotProfile");
    const write = c.setBotPicture.bind(c);
    const savePicture = vi.spyOn(c, "setBotPicture").mockImplementationOnce(async (...args) => {
      await pending;
      await write(...args);
    });
    const choose = (file: File) => act(async () => {
      const input = profile().querySelector<HTMLInputElement>('input[type="file"]');
      if (!input) throw new Error("Missing avatar file input");
      Object.defineProperty(input, "files", { configurable: true, value: [file] });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const source = () => preview()?.querySelector(".bot-welcome .mini-bot .mini-bot-pic")?.getAttribute("src");

    try {
      await choose(oldFile);
      await vi.waitFor(() => expect(source()).toBe(oldSrc));
      const submit = save();
      if (!submit) throw new Error("Missing Profile Save button");
      await act(() => { submit.click(); submit.click(); });
      await vi.waitFor(() => expect(savePicture).toHaveBeenCalled());
      await h.settle();
      expect(saveProfile).toHaveBeenCalledTimes(1);
      expect(savePicture).toHaveBeenCalledExactlyOnceWith(scout, oldFile);
      await choose(newFile);
      await vi.waitFor(() => expect(source()).toBe(newSrc));

      await act(async () => { finish(); });
      await vi.waitFor(() => expect(data.get(K.botPicture(scout))).toBe(oldSrc));
      await h.settle();
      expect(source()).toBe(newSrc);
      expect(said("status")).toContain("Unsaved changes");
      expect(savePicture).toHaveBeenCalledTimes(1);

      await h.click(save());
      await vi.waitFor(() => expect(data.get(K.botPicture(scout))).toBe(newSrc));
      expect(savePicture.mock.calls).toEqual([[scout, oldFile], [scout, newFile]]);
      expect(saveProfile).toHaveBeenCalledTimes(2);
      expect(source()).toBe(newSrc);
    } finally { finish(); }
  });

  it("says why a picture cannot be used, and keeps the face it had", async () => {
    const { c, scout } = await h.setup();
    await h.open(c, scout);
    const input = profile().querySelector(`input[type="file"]`) as HTMLInputElement;
    Object.defineProperty(input, "files", { configurable: true, value: [new File(["x"], "notes.txt", { type: "text/plain" })] });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await h.settle(40);
    expect(said("alert").join(" ")).toMatch(/picture/i);
    expect(preview()?.querySelector(".bot-welcome .mini-bot .mini-bot-pic")).toBeNull();
    expect(save()?.disabled).toBe(true);
  });
});
