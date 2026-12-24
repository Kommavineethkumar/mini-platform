import { afterEach, expect, it, vi } from "vitest";

const call = vi.hoisted(() => vi.fn());
vi.mock("@mini/sdk", () => ({ mini: { typed: () => ({ call }) } }));
import { api } from "../src/api";

afterEach(() => vi.unstubAllGlobals());
const names = async (platform: string, hidden = false) => {
  vi.stubGlobal("navigator", { platform, userAgent: "" });
  call.mockResolvedValue({ path: "", entries: ["desktop.ini", "Thumbs.db", "notes.md"].map((name) => ({ name, path: name, kind: "file" })) });
  return (await api.list("", hidden)).entries.map((e: { name: string }) => e.name);
};

it("leaves out what Explorer hides, on Windows only and unless hidden files are asked for", async () => {
  expect(await names("Win32")).toEqual(["notes.md"]);
  expect(await names("Win32", true)).toHaveLength(3);
  expect(await names("MacIntel")).toHaveLength(3);
});
