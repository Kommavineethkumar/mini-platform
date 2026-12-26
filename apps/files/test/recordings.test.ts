import { describe, expect, it } from "vitest";
import { recordingName, recordingTypeOf } from "../src/recordings/keep";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const WEBM = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 1, 0x42, 0xf7, 0x81, 1, 0x42, 0xf2, 0x81, 4, 5]);
const M4A = Buffer.from("\0\0\0\x1cftypM4A \0\0\0\0M4A mp42", "latin1");
const keep = (f: ReturnType<typeof fakeCtx>, input: Record<string, unknown>) => worker["files.recording.keep.v1"]({ name: "Voice 3 May", mediaType: "audio/webm", data: WEBM.toString("base64"), ...input } as never, f.ctx);

describe("keeping a recording", () => {
  it("goes into Recordings under a free name, and is read back as it came", async () => {
    const f = fakeCtx();
    await expect(keep(f, {})).resolves.toEqual({ path: "Recordings/Voice 3 May.webm", name: "Voice 3 May.webm", bytes: WEBM.length });
    await expect(keep(f, {})).resolves.toMatchObject({ path: "Recordings/Voice 3 May 2.webm" });
    await expect(worker["files.recording.read.v1"]({ path: "Recordings/Voice 3 May.webm" }, f.ctx)).resolves.toMatchObject({ mediaType: "audio/webm", data: WEBM.toString("base64") });
    await expect(keep(f, { mediaType: "audio/mp4", data: M4A.toString("base64") })).resolves.toMatchObject({ path: "Recordings/Voice 3 May.m4a" });
  });
  it("refuses what is no recording, and reads nothing else", async () => {
    const f = fakeCtx({ "todo.md": "- [ ] Milk and bread" });
    await expect(keep(f, { mediaType: "audio/mp4" })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(keep(f, { mediaType: "video/mp4" })).rejects.toThrow("Files keeps WebM, Ogg and MP4");
    await expect(keep(f, { data: "%%%%" })).rejects.toThrow("arrived damaged");
    await expect(worker["files.recording.read.v1"]({ path: "todo.md" }, f.ctx)).rejects.toThrow("is not a WebM, Ogg or MP4 recording");
    expect([...f.files.keys()]).toEqual(["todo.md"]);
  });
  it("names it by its true kind", () => {
    expect([recordingName("a/b: c.mp3", "audio/ogg"), recordingName("  ", "audio/mp4"), recordingName("con", "audio/webm")]).toEqual(["a b c.ogg", "Recording.m4a", "con recording.webm"]);
    expect(recordingTypeOf([...Buffer.from("OggS\0")])).toBe("audio/ogg");
  });
});
