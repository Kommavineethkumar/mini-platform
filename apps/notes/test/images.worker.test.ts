// Images kept with a note, through the worker actions and the two exports, against the in-memory `storage.kv`.
import { describe, expect, it } from "vitest";
import { EXPORT_IMAGE_CHARS, MAX_IMAGE_BYTES, MAX_NOTE_IMAGES, base64Bytes, imageAlt, imageMarkdown, imagePlan, imageRefs, imageTallyWords, sniffImage } from "../src/images";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff, 0xe0];
const GIF = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61];
const WEBP = [0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50];
/** A file of `size` bytes that opens as `head` does. */
const file = (head: number[], size = 64) => Buffer.concat([Buffer.from(head), Buffer.alloc(Math.max(0, size - head.length), 7)]).toString("base64");
const imageKeys = (store: Map<string, unknown>) => [...store.keys()].filter((k) => k.startsWith("img:")).sort();

describe("images: the pure rules", () => {
  it("tells the kind from how the file opens, never from its name", () => {
    expect([PNG, JPEG, GIF, WEBP].map((h) => sniffImage(file(h)))).toEqual(["image/png", "image/jpeg", "image/gif", "image/webp"]);
    expect(sniffImage(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>x()</script></svg>").toString("base64"))).toBeNull();
    expect(sniffImage(Buffer.from("just text").toString("base64"))).toBeNull();
  });
  it("counts the bytes base64 holds and refuses what is not base64", () => {
    expect(base64Bytes(Buffer.alloc(10).toString("base64"))).toBe(10);
    expect(base64Bytes(Buffer.alloc(9).toString("base64"))).toBe(9);
    expect(base64Bytes("not base64!")).toBe(-1);
    expect(base64Bytes(7)).toBe(-1);
  });
  it("writes an image into a note as Markdown, with words that cannot break out of it", () => {
    expect(imageMarkdown("i_abc", "C:\\shots\\My [draft] (1).png")).toBe("![My draft 1](note-image:i_abc)");
    expect(imageAlt("")).toBe("Image");
    expect(imageRefs("a ![x](note-image:i_1) b ![y](note-image:i_2) ![again](note-image:i_1) ![web](https://example.com/a.png)")).toEqual(["i_1", "i_2"]);
  });
  it("an export carries images while its budget lasts and says what it left out", () => {
    const big = { mime: "image/png" as const, data: "A".repeat(EXPORT_IMAGE_CHARS - 10) };
    const small = { mime: "image/png" as const, data: "AAAA" };
    const plan = imagePlan("![a](note-image:i_big) ![b](note-image:i_two) ![c](note-image:i_small) ![d](note-image:i_gone)", (id) => (id === "i_big" || id === "i_two" ? big : id === "i_small" ? small : null));
    expect([...plan.use.keys()]).toEqual(["i_big", "i_small"]);
    expect(plan.tally).toEqual({ included: 2, missing: 1, tooLarge: 1 });
    expect(imageTallyWords(plan.tally)).toBe("2 images are not in the file: they were not found or the file would be too large.");
    expect(imageTallyWords({ included: 1, missing: 0, tooLarge: 0 })).toBe("");
    expect(imageTallyWords({ included: 0, missing: 1, tooLarge: 0 })).toBe("1 image is not in the file: it was not found.");
  });
});

describe("notes.images.add.v1 and notes.images.get.v1", () => {
  it("keeps an image with its note and answers the Markdown that shows it", async () => {
    const { ctx, store } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "# Trip" }, ctx);
    const data = file(PNG, 2000);
    const out = await worker["notes.images.add.v1"]({ id, data, name: "map.png" }, ctx);
    expect(out).toEqual({ imageId: expect.stringMatching(/^i_[a-z0-9]+$/), markdown: `![map](note-image:${out.imageId})`, mime: "image/png", bytes: 2000 });
    expect(imageKeys(store)).toEqual([`img:${id}:${out.imageId}`]);
    expect(store.get(`img:${id}:${out.imageId}`)).toEqual({ mime: "image/png", data, bytes: 2000, addedAt: expect.any(Number), name: "map" });
    // The note itself is not touched: its text names the image only once the person's edit is saved.
    expect((store.get(`note:${id}`) as { text: string }).text).toBe("# Trip");
    expect(await worker["notes.images.get.v1"]({ id, imageId: out.imageId }, ctx)).toEqual({ imageId: out.imageId, mime: "image/png", data, bytes: 2000, name: "map" });
    // It is not a note: lists and search never see it.
    expect((await worker["notes.list.v1"](undefined, ctx)).notes.map((n) => n.id)).toEqual([id]);
  });

  it("takes an id the view chose, once", async () => {
    const { ctx } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "x" }, ctx);
    expect((await worker["notes.images.add.v1"]({ id, imageId: "i_mine", data: file(JPEG), mime: "image/jpeg" }, ctx)).imageId).toBe("i_mine");
    await expect(worker["notes.images.add.v1"]({ id, imageId: "i_mine", data: file(GIF) }, ctx)).rejects.toThrow("That image is already kept.");
    await expect(worker["notes.images.add.v1"]({ id, imageId: "../x", data: file(GIF) }, ctx)).rejects.toThrow(/"imageId" must be an image id/);
  });

  it("refuses an image over the cap in plain words and keeps nothing", async () => {
    const { ctx, store } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "x" }, ctx);
    await expect(worker["notes.images.add.v1"]({ id, data: file(PNG, MAX_IMAGE_BYTES + 1) }, ctx)).rejects.toThrow("That image is 751 KB. A note keeps images up to 750 KB each.");
    await expect(worker["notes.images.add.v1"]({ id, data: file(PNG, 2_400_000) }, ctx)).rejects.toThrow("That image is 2.4 MB. A note keeps images up to 750 KB each.");
    expect(imageKeys(store)).toEqual([]);
    // Exactly at the cap fits one storage value (1 MiB of JSON).
    const out = await worker["notes.images.add.v1"]({ id, data: file(PNG, MAX_IMAGE_BYTES) }, ctx);
    expect(JSON.stringify(store.get(`img:${id}:${out.imageId}`)).length).toBeLessThan(1024 * 1024);
  });

  it("refuses what is not an image Notes keeps: text, SVG, a wrong label, bad base64, nothing", async () => {
    const { ctx, store } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "x" }, ctx);
    const svg = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>").toString("base64");
    await expect(worker["notes.images.add.v1"]({ id, data: svg, mime: "image/svg+xml" }, ctx)).rejects.toThrow("That file is not an image Notes can keep. Notes keeps PNG, JPEG, GIF and WebP images.");
    await expect(worker["notes.images.add.v1"]({ id, data: Buffer.from("hello").toString("base64") }, ctx)).rejects.toThrow(/not an image Notes can keep/);
    await expect(worker["notes.images.add.v1"]({ id, data: file(PNG), mime: "image/gif" }, ctx)).rejects.toThrow("That file says it is image/gif but it is not. Nothing was kept.");
    await expect(worker["notes.images.add.v1"]({ id, data: "@@@@" }, ctx)).rejects.toThrow('"data" must be the image file as base64');
    await expect(worker["notes.images.add.v1"]({ id, data: "" }, ctx)).rejects.toThrow("That image is empty.");
    expect(imageKeys(store)).toEqual([]);
  });

  it("refuses a note that is not there, one in Trash, and another workspace", async () => {
    const { ctx, store } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "x" }, ctx);
    await expect(worker["notes.images.add.v1"]({ id: "n_gone", data: file(PNG) }, ctx)).rejects.toThrow("No note with id n_gone");
    await expect(worker["notes.images.add.v1"]({ id, data: file(PNG), expectedWorkspace: "local:other" }, ctx)).rejects.toThrow("Workspace changed; return to the original workspace to save.");
    await worker["notes.delete.v1"]({ id }, ctx);
    await expect(worker["notes.images.add.v1"]({ id, data: file(PNG) }, ctx)).rejects.toThrow("That note is in Trash. Restore it to change it.");
    expect(imageKeys(store)).toEqual([]);
    await expect(worker["notes.images.get.v1"]({ id, imageId: "i_none" }, ctx)).rejects.toThrow("That image is no longer kept with this note.");
  });

  it("a note keeps at most 20 images; ones its text and versions no longer name make room", async () => {
    const { ctx, store } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "x" }, ctx);
    const ids: string[] = [];
    for (let i = 0; i < MAX_NOTE_IMAGES; i++) ids.push((await worker["notes.images.add.v1"]({ id, data: file(PNG) }, ctx)).imageId);
    // Every one is named by the text: no room.
    await worker["notes.update.v1"]({ id, text: ids.map((i) => `![a](note-image:${i})`).join("\n") }, ctx);
    await expect(worker["notes.images.add.v1"]({ id, data: file(PNG) }, ctx)).rejects.toThrow("This note already keeps 20 images. Take one out of the note first.");
    // Two are taken out of the text. The version kept from before still names them, so they stay…
    await worker["notes.update.v1"]({ id, text: ids.slice(2).map((i) => `![a](note-image:${i})`).join("\n") }, ctx);
    store.set(`rev:${id}`, [{ id: "r_1", text: ids.map((i) => `![a](note-image:${i})`).join("\n"), at: 1, savedAt: 1 }]);
    await expect(worker["notes.images.add.v1"]({ id, data: file(PNG) }, ctx)).rejects.toThrow(/already keeps 20 images/);
    // …until no version names them either.
    store.set(`rev:${id}`, []);
    const out = await worker["notes.images.add.v1"]({ id, data: file(PNG) }, ctx);
    expect(imageKeys(store)).toHaveLength(MAX_NOTE_IMAGES - 2 + 1);
    expect(imageKeys(store)).toContain(`img:${id}:${out.imageId}`);
    expect(imageKeys(store)).not.toContain(`img:${id}:${ids[0]}`);
  });

  it("the images go with the note when it is deleted for good, and not before", async () => {
    const { ctx, store } = fakeCtx();
    const a = await worker["notes.create.v1"]({ text: "a" }, ctx);
    const b = await worker["notes.create.v1"]({ text: "b" }, ctx);
    await worker["notes.images.add.v1"]({ id: a.id, data: file(PNG) }, ctx);
    await worker["notes.images.add.v1"]({ id: a.id, data: file(GIF) }, ctx);
    const kept = await worker["notes.images.add.v1"]({ id: b.id, data: file(WEBP) }, ctx);
    await worker["notes.delete.v1"]({ id: a.id }, ctx);
    expect(imageKeys(store)).toHaveLength(3);
    await worker["notes.delete.v1"]({ id: a.id, permanent: true }, ctx);
    expect(imageKeys(store)).toEqual([`img:${b.id}:${kept.imageId}`]);
    // The reviewed delete from Trash takes them too.
    await worker["notes.delete.v1"]({ id: b.id }, ctx);
    const trashedAt = (store.get(`note:${b.id}`) as { trashedAt: number }).trashedAt;
    expect(await worker["notes.delete.v1"]({ id: b.id, permanent: true, expectedTrashedAt: trashedAt, expectedWorkspace: "local:ws_1" }, ctx)).toEqual({ deleted: true });
    expect(imageKeys(store)).toEqual([]);
  });
});

describe("notes.export.v1 with images", () => {
  async function withImage() {
    const made = fakeCtx();
    const { ctx } = made;
    const { id } = await worker["notes.create.v1"]({ text: "# Trip" }, ctx);
    const data = file(PNG, 300);
    const img = await worker["notes.images.add.v1"]({ id, data, name: "map.png" }, ctx);
    await worker["notes.update.v1"]({ id, text: `# Trip\n\n${img.markdown}\n\nand ![lost <b>](note-image:i_gone) here` }, ctx);
    return { ...made, id, data, img };
  }

  it("Markdown carries the image inside the file, and says which one it could not", async () => {
    const { ctx, id, data } = await withImage();
    const out = await worker["notes.export.v1"]({ id }, ctx);
    expect(out.text).toContain(`![map](data:image/png;base64,${data})`);
    expect(out.text).toContain("and *(Image not included: lost <b>)* here");
    expect(out.text).not.toContain("note-image:");
    expect(out.images).toEqual({ included: 1, missing: 1, tooLarge: 0 });
  });

  it("the web page carries the image inside the file, escaped, and says which one it could not", async () => {
    const { ctx, id, data } = await withImage();
    const out = await worker["notes.export.v1"]({ id, format: "html" }, ctx);
    expect(out.text).toContain(`<img src="data:image/png;base64,${data}" alt="map">`);
    expect(out.text).toContain('<span class="left-out">[Image not included: lost &lt;b&gt;]</span>');
    expect(out.text).not.toContain("note-image:");
    expect(out.images).toEqual({ included: 1, missing: 1, tooLarge: 0 });
  });

  it("a note with no image exports exactly as before, with no image count", async () => {
    const { ctx } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "# Plain\n\n![web](https://example.com/a.png)" }, ctx);
    const out = await worker["notes.export.v1"]({ id }, ctx);
    expect(out.images).toBeUndefined();
    expect(out.text).toContain("![web](https://example.com/a.png)");
  });
});

describe("a copy of a note (notes.create.v1 with forkOf) keeps its images", () => {
  const asNotes = (ctx: ReturnType<typeof fakeCtx>["ctx"]) => { ctx.actor = { kind: "app", appId: "dev.mini.notes" } as typeof ctx.actor; };

  it("copies each image the copy's text names to the copy's own keys; the original keeps its own", async () => {
    const { ctx, store } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "# Trip" }, ctx);
    const map = file(PNG, 2000), photo = file(JPEG, 3000);
    const a = await worker["notes.images.add.v1"]({ id, data: map, name: "map.png" }, ctx);
    const b = await worker["notes.images.add.v1"]({ id, data: photo }, ctx);
    const unused = await worker["notes.images.add.v1"]({ id, data: file(GIF) }, ctx);
    const text = `# Trip\n${a.markdown}\n${b.markdown}`;
    await worker["notes.update.v1"]({ id, text }, ctx);
    asNotes(ctx);
    const copy = await worker["notes.create.v1"]({ text: `# Copy of Trip\n${a.markdown}\n${b.markdown}`, forkOf: id }, ctx);
    expect(imageKeys(store)).toEqual([a, b, unused].map((i) => `img:${id}:${i.imageId}`).concat([a, b].map((i) => `img:${copy.id}:${i.imageId}`)).sort());
    expect(await worker["notes.images.get.v1"]({ id: copy.id, imageId: a.imageId }, ctx)).toMatchObject({ mime: "image/png", data: map, bytes: 2000, name: "map" });
    expect(await worker["notes.images.get.v1"]({ id: copy.id, imageId: b.imageId }, ctx)).toMatchObject({ mime: "image/jpeg", data: photo, bytes: 3000 });
    // deleting the original for good leaves the copy's images
    await worker["notes.delete.v1"]({ id }, ctx);
    await worker["notes.delete.v1"]({ id, permanent: true }, ctx);
    expect(imageKeys(store)).toEqual([a, b].map((i) => `img:${copy.id}:${i.imageId}`).sort());
    expect((await worker["notes.images.get.v1"]({ id: copy.id, imageId: a.imageId }, ctx)).data).toBe(map);
  });

  it("copies at most what a note keeps, skips what is not an image, and never fails the copy", async () => {
    const { ctx, store, logs } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "# Many" }, ctx);
    const ids = Array.from({ length: MAX_NOTE_IMAGES + 3 }, (_, i) => `i_x${i}`);
    for (const i of ids) store.set(`img:${id}:${i}`, { mime: "image/png", data: file(PNG), bytes: 64, addedAt: 1 });
    store.set(`img:${id}:i_bad`, { mime: "text/html", data: "PGI+" });
    store.set(`img:${id}:i_huge`, { mime: "image/png", data: file(PNG, MAX_IMAGE_BYTES + 1), bytes: MAX_IMAGE_BYTES + 1, addedAt: 1 });
    const text = `# Copy\n![bad](note-image:i_bad) ![gone](note-image:i_gone) ![huge](note-image:i_huge) ${ids.map((i) => `![x](note-image:${i})`).join(" ")}`;
    asNotes(ctx);
    const copy = await worker["notes.create.v1"]({ text, forkOf: id }, ctx);
    const copied = imageKeys(store).filter((k) => k.startsWith(`img:${copy.id}:`));
    expect(copied).toHaveLength(MAX_NOTE_IMAGES);
    expect(copied).not.toContain(`img:${copy.id}:i_bad`);
    expect(copied).not.toContain(`img:${copy.id}:i_huge`);
    expect(copied).toContain(`img:${copy.id}:i_x0`);
    // a storage failure while copying leaves the copy made, and is logged
    const cap = ctx.cap.bind(ctx);
    ctx.cap = (async (c: string, op: string, args: { key?: string }) => { if (op.startsWith("set") && args.key?.startsWith("img:")) throw new Error("disk full"); return cap(c, op, args); }) as typeof ctx.cap;
    const again = await worker["notes.create.v1"]({ text: "# Copy 2\n![x](note-image:i_x0)", forkOf: id }, ctx);
    expect(store.has(`note:${again.id}`)).toBe(true);
    expect(JSON.stringify(logs)).toContain("images not copied");
  });

  it("copies nothing for anyone but Notes itself (forkOf names no original then)", async () => {
    const { ctx, store } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "# Trip" }, ctx);
    const a = await worker["notes.images.add.v1"]({ id, data: file(PNG) }, ctx);
    const other = await worker["notes.create.v1"]({ text: `# Mine\n${a.markdown}`, forkOf: id }, ctx);
    expect(imageKeys(store).filter((k) => k.startsWith(`img:${other.id}:`))).toEqual([]);
  });
});
