// Crop and resize a picture (Labs): the picture is read whole or not at all, so a copy is never made of half of one.
import { expect, it, vi } from "vitest";
const read = vi.hoisted(() => vi.fn());
vi.mock("@mini/sdk", () => ({ mini: { context: { workspace: "one" }, fs: { read } } }));
import { loadPicture } from "../src/pictureedit/load";

it("a picture that ends before its size is not opened, and can be read again", async () => {
  read.mockImplementation(async (_: string, { offset }: { offset: number }) => ({ data: offset ? "" : btoa("\xff\xd8\xff the first half"), size: 900, eof: offset > 0 }));
  await expect(loadPicture("Harbour.jpg", () => true, () => {})).rejects.toMatchObject({ message: "It changed while Files was reading it.", retry: true });
});
