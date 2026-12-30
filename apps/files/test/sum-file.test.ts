import { expect, it, vi } from "vitest";
import { sumFile } from "../src/look/sumFile";

const disk = vi.hoisted(() => ({ bytes: "hello" }));
vi.mock("@mini/sdk", () => ({ mini: { context: { workspace: "w" }, fs: { read: async (_: string, { offset, length }: { offset: number; length: number }) => ({ data: btoa(disk.bytes.slice(offset, offset + length)) }) } } }));

const sum = (size: number) => sumFile("a.txt", size, "sha256", "w", new AbortController().signal, () => {});

it("gives the checksum of the whole file, or none", async () => {
  expect(await sum(5)).toBe("2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");
  // Listed with 5 bytes, and written to since.
  disk.bytes = "hello world";
  await expect(sum(5)).rejects.toThrow("changed while it was being read");
  disk.bytes = "hel";
  await expect(sum(5)).rejects.toThrow("changed while it was being read");
});
