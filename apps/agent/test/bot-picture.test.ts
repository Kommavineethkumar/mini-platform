// A bot's own picture: cut square and small in the browser, kept under the bot's picture key (never in the bot's
// record or a pack), drawn in place of the generated artwork, read back by another view, and deleted with the bot.
import { afterEach, describe, expect, it, vi } from "vitest";
import { K, convKeys } from "../src/core/store";
import type { BotIdentity } from "../src/core/types";
import { botAvatarOf } from "../src/ui/bot";
import { Controller } from "../src/ui/controller";
import { BOT_PICTURE_SIDE, IMAGE_ERRORS, MAX_BOT_PICTURE_BYTES, MAX_IMAGE_BYTES, base64Bytes, readBotPicture } from "../src/ui/images";

const IDENTITY: BotIdentity = { tagline: "Reads your pull requests", look: { seed: "s1", hue: 210 } };

type Listener = (v: unknown) => void;
type CasArg = { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } };

function stub() {
  const kv = new Map<string, unknown>();
  const listeners = new Map<string, Set<Listener>>();
  const mini = {
    context: { workspace: "local:w" },
    settings: {},
    on(ev: string, cb: Listener) {
      const set = listeners.get(ev) ?? new Set<Listener>();
      listeners.set(ev, set);
      set.add(cb);
      return () => set.delete(cb);
    },
    kv: {
      get: async (k: string) => kv.get(k),
      set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)),
      delete: async (k: string) => void kv.delete(k),
    },
    model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
    cap: async (c: string, op: string, arg: CasArg) => {
      if (c === "storage.kv" && op === "compareExchange") {
        const old = kv.get(arg.key);
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(old) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) kv.set(arg.key, structuredClone(arg.replacement.value)); else kv.delete(arg.key);
        return { swapped: true };
      }
      return c === "actions.invoke" && op === "list" ? { actions: [] } : {};
    },
    capStream: async function* () {
      yield { type: "text", text: "Sure." };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    },
    actions: { list: async () => [] },
    ui: { setTitle() {}, island() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  /** What the shell would say to this view (`visibility`, `context`). */
  const tell = (ev: string, v: unknown) => { for (const cb of listeners.get(ev) ?? []) cb(v); };
  return { mini, kv, tell };
}

const INIT = { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never;

async function controller(s = stub()) {
  const c = new Controller(s.mini as never, INIT);
  await c.load({ openLast: false });
  return { c, s };
}


const file = (bytes = 2000, type = "image/png") => new File([new Uint8Array(bytes)], "face.png", { type });

/** A browser that decodes any file to a bitmap this big and encodes to `bytes(type, side)` bytes of `as(type)`. */
function browser(bitmap: { width: number; height: number }, bytes: (type: string, side: number) => number = () => 9000, as: (type: string) => string = (t) => t) {
  const draws: number[][] = [];
  const encoded: [number, string][] = [];
  vi.stubGlobal("createImageBitmap", async () => ({ ...bitmap, close: vi.fn() }));
  class FakeCanvas {
    constructor(public width: number, public height: number) {}
    getContext() {
      return { fillStyle: "", fillRect() {}, drawImage: (_bmp: unknown, ...rest: number[]) => void draws.push(rest) };
    }
    async convertToBlob(o: { type: string }) {
      encoded.push([this.width, o.type]);
      return new Blob([new Uint8Array(bytes(o.type, this.width))], { type: as(o.type) });
    }
  }
  vi.stubGlobal("OffscreenCanvas", FakeCanvas);
  return { draws, encoded };
}

afterEach(() => vi.unstubAllGlobals());

describe("readBotPicture", () => {
  it("cuts the middle square out of a picture and makes it the avatar's size", async () => {
    const { draws, encoded } = browser({ width: 800, height: 600 });
    const src = await readBotPicture(file());
    expect(draws).toEqual([[100, 0, 600, 600, 0, 0, BOT_PICTURE_SIDE, BOT_PICTURE_SIDE]]);
    expect(encoded).toEqual([[BOT_PICTURE_SIDE, "image/webp"]]);
    expect(src).toMatch(/^data:image\/webp;base64,/);
    expect(base64Bytes(src.slice(src.indexOf(",") + 1))).toBe(9000);
  });

  it("cuts a tall picture from the middle too", async () => {
    const { draws } = browser({ width: 300, height: 900 });
    await readBotPicture(file());
    expect(draws).toEqual([[0, 300, 300, 300, 0, 0, BOT_PICTURE_SIDE, BOT_PICTURE_SIDE]]);
  });

  it("never makes a small picture bigger", async () => {
    const { draws, encoded } = browser({ width: 64, height: 48 });
    await readBotPicture(file());
    expect(draws).toEqual([[8, 0, 48, 48, 0, 0, 48, 48]]);
    expect(encoded[0]?.[0]).toBe(48);
  });

  it("goes smaller and lighter until the picture fits its cap", async () => {
    const { encoded } = browser({ width: 2000, height: 2000 }, (type, side) => (type === "image/jpeg" && side < BOT_PICTURE_SIDE ? 20_000 : MAX_BOT_PICTURE_BYTES + 1));
    const src = await readBotPicture(file());
    expect(src).toMatch(/^data:image\/jpeg;base64,/);
    expect(base64Bytes(src.slice(src.indexOf(",") + 1))).toBeLessThanOrEqual(MAX_BOT_PICTURE_BYTES);
    expect(encoded.length).toBeGreaterThan(2);
    expect(encoded.at(-1)?.[0]).toBeLessThan(BOT_PICTURE_SIDE);
  });

  it("says what the browser really wrote when it cannot write WebP", async () => {
    browser({ width: 500, height: 500 }, () => 9000, (type) => (type === "image/webp" ? "image/png" : type));
    expect(await readBotPicture(file())).toMatch(/^data:image\/png;base64,/);
  });

  it("refuses a picture that never gets light enough", async () => {
    browser({ width: 500, height: 500 }, () => MAX_BOT_PICTURE_BYTES + 1);
    await expect(readBotPicture(file())).rejects.toThrow(IMAGE_ERRORS.pictureHeavy);
  });

  it("refuses what is not an image, what is too big to open, and what cannot be read", async () => {
    browser({ width: 500, height: 500 });
    await expect(readBotPicture(new File(["<svg/>"], "a.svg", { type: "image/svg+xml" }))).rejects.toThrow(IMAGE_ERRORS.pictureType);
    await expect(readBotPicture(file(MAX_IMAGE_BYTES + 1))).rejects.toThrow(IMAGE_ERRORS.pictureTooBig);
    vi.stubGlobal("createImageBitmap", async () => { throw new Error("bad data"); });
    await expect(readBotPicture(file())).rejects.toThrow(IMAGE_ERRORS.unreadable);
    vi.stubGlobal("createImageBitmap", undefined);
    await expect(readBotPicture(file())).rejects.toThrow(IMAGE_ERRORS.unreadable);
  });
});

describe("a bot's picture in the app", () => {
  async function bot(s = stub()) {
    const made = await controller(s);
    await made.c.createBot("Scout", "Reviewer", "Review code.", { identity: IDENTITY });
    const id = made.c.state.conv?.id ?? "";
    return { ...made, id };
  }
  const row = (c: Controller, id: string) => {
    const found = c.state.convs.find((x) => x.id === id);
    if (!found) throw new Error(`no row for ${id}`);
    return found;
  };

  it("is one of the keys a deleted chat takes with it", () => {
    expect(K.botPicture("b1")).toBe("bot-pic:b1");
    expect(convKeys("b1")).toContain("bot-pic:b1");
  });

  it("is kept under the bot's own key, marked on its record, and drawn", async () => {
    browser({ width: 800, height: 600 });
    const { c, s, id } = await bot();
    expect(botAvatarOf(c.state, row(c, id)).src).toBeUndefined();
    await c.setBotPicture(id, file());
    const stored = s.kv.get(K.botPicture(id));
    expect(stored).toMatch(/^data:image\/webp;base64,/);
    expect(c.state.conv?.botIdentity).toEqual({ ...IDENTITY, look: { ...IDENTITY.look, picture: true } });
    expect(row(c, id).botIdentity?.look).toEqual({ ...IDENTITY.look, picture: true });
    expect(botAvatarOf(c.state, row(c, id)).src).toBe(stored);
    // the picture is not in the bot's record: only the mark is
    expect(JSON.stringify(s.kv.get(K.conv(id)))).not.toContain("base64");
  });

  it("gives a bot that had no identity a look that says only that it has a picture", async () => {
    browser({ width: 100, height: 100 });
    const made = await controller();
    await made.c.createBot("Plain", "Helper", "Help.");
    const id = made.c.state.conv?.id ?? "";
    await made.c.setBotPicture(id, file());
    expect(made.c.state.conv?.botIdentity).toEqual({ look: { picture: true } });
  });

  it("is read back by another view along with the list", async () => {
    browser({ width: 800, height: 600 });
    const { s, id } = await bot();
    const first = await controller(s);
    await first.c.setBotPicture(id, file());
    const { c: other } = await controller(s);
    await vi.waitFor(() => expect(botAvatarOf(other.state, row(other, id)).src).toBe(s.kv.get(K.botPicture(id))));
  });

  it("is read again when a view comes back into sight, so a picture changed elsewhere shows", async () => {
    browser({ width: 800, height: 600 });
    const { c, s, id } = await bot();
    await c.setBotPicture(id, file());
    const { c: other } = await controller(s);
    await vi.waitFor(() => expect(botAvatarOf(other.state, row(other, id)).src).toBeDefined());
    browser({ width: 800, height: 600 }, () => 5000);
    await c.setBotPicture(id, file());
    const changed = s.kv.get(K.botPicture(id));
    expect(botAvatarOf(other.state, row(other, id)).src).not.toBe(changed);
    s.tell("visibility", true);
    await vi.waitFor(() => expect(botAvatarOf(other.state, row(other, id)).src).toBe(changed));
  });

  it("is not drawn when what is stored under its key is not a small image", async () => {
    browser({ width: 800, height: 600 });
    const { c, s, id } = await bot();
    await c.setBotPicture(id, file());
    for (const junk of ["javascript:alert(1)", { src: "x" }, `data:image/png;base64,${"A".repeat(4 * MAX_BOT_PICTURE_BYTES)}`]) {
      s.kv.set(K.botPicture(id), junk);
      const { c: other } = await controller(s);
      await vi.waitFor(() => expect(other.state.convs.some((x) => x.id === id)).toBe(true));
      await new Promise((r) => setTimeout(r, 10));
      expect(botAvatarOf(other.state, row(other, id)).src).toBeUndefined();
    }
  });

  it("is taken away again, leaving the rest of the look", async () => {
    browser({ width: 800, height: 600 });
    const { c, s, id } = await bot();
    await c.setBotPicture(id, file());
    await c.clearBotPicture(id);
    expect(s.kv.has(K.botPicture(id))).toBe(false);
    expect(c.state.conv?.botIdentity).toEqual(IDENTITY);
    expect(botAvatarOf(c.state, row(c, id)).src).toBeUndefined();
    expect(id in c.state.botPictures).toBe(false);
  });

  it("changes nothing when the picture is refused", async () => {
    browser({ width: 800, height: 600 });
    const { c, s, id } = await bot();
    await expect(c.setBotPicture(id, new File(["x"], "a.txt", { type: "text/plain" }))).rejects.toThrow(IMAGE_ERRORS.pictureType);
    expect(s.kv.has(K.botPicture(id))).toBe(false);
    expect(c.state.conv?.botIdentity).toEqual(IDENTITY);
  });

  it("is not given to a chat that is not a bot", async () => {
    browser({ width: 800, height: 600 });
    const { c, s } = await controller();
    await expect(c.setBotPicture("conv_nope", file())).rejects.toThrow(/bot/i);
    expect([...s.kv.keys()].filter((k) => k.startsWith("bot-pic:"))).toEqual([]);
  });

  it("is deleted with the bot, in storage and in the view", async () => {
    browser({ width: 800, height: 600 });
    const { c, s, id } = await bot();
    await c.setBotPicture(id, file());
    await c.remove(id);
    expect(s.kv.has(K.botPicture(id))).toBe(false);
    expect(id in c.state.botPictures).toBe(false);
  });

  it("is drawn only when the record says the bot has one and the view has read it", () => {
    const view = { sessions: {}, runs: {}, botPictures: { b: { src: "data:image/png;base64,AAAA" } } };
    const conv = { id: "b", lastStatus: undefined, botIdentity: { look: { seed: "s" } } } as never;
    expect(botAvatarOf(view, conv).src).toBeUndefined();
    const marked = { id: "b", botIdentity: { look: { seed: "s", picture: true } } } as never;
    expect(botAvatarOf(view, marked).src).toBe("data:image/png;base64,AAAA");
    expect(botAvatarOf({ sessions: {}, runs: {} }, marked).src).toBeUndefined();
  });
});
