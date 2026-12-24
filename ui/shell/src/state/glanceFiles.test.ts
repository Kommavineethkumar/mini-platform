import { describe, expect, it } from "vitest";
import { base64Of, GLANCE_FILES_B64, GLANCE_FILES_MAX, GLANCE_TEXT_FILE_MAX, markOf, parseGlanceFiles, textFile } from "./glanceFiles";
import { parseGlanceAct } from "./glanceModel";

const pic = (over: Record<string, unknown> = {}) => ({ name: "Copied picture", mimeType: "image/png", data: "iVBORw0K", ...over });
const back = (b64: string) => new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));

describe("files that go with a message from the menu bar", () => {
  it("takes pictures and plain text, and nothing that names a place to read from", () => {
    expect(parseGlanceFiles([pic(), { name: "Copied text", mimeType: "text/plain", data: base64Of(new TextEncoder().encode("hi")) }])?.length).toBe(2);
    expect(parseGlanceFiles([pic({ path: "/etc/passwd" })])).toEqual([pic()]);
  });

  it("refuses the lot when one is wrong", () => {
    const bad = [pic({ mimeType: "application/pdf" }), pic({ mimeType: "image/svg+xml" }), pic({ mimeType: "text/html" }), pic({ data: "" }), pic({ data: "abc" }), pic({ data: "data:image/png;base64,AAAA" }), pic({ name: "" }), pic({ name: "x".repeat(61) }), null, "x"];
    for (const b of bad) expect(parseGlanceFiles([pic(), b]), JSON.stringify(b)).toBeNull();
    for (const b of [[], {}, undefined, Array.from({ length: GLANCE_FILES_MAX + 1 }, () => pic())]) expect(parseGlanceFiles(b)).toBeNull();
    const half = "A".repeat(4 * Math.ceil(GLANCE_FILES_B64 / 7));
    expect(parseGlanceFiles([pic({ data: half })])).not.toBeNull();
    expect(parseGlanceFiles([pic({ data: half }), pic({ data: half })])).toBeNull();
  });

  it("goes to the Agent only, and a bad file refuses the press rather than sending the words alone", () => {
    expect(parseGlanceAct({ kind: "ask", to: "agent", text: "what is this?", files: [pic()] })).toEqual({ kind: "ask", to: "agent", text: "what is this?", files: [pic()] });
    expect(parseGlanceAct({ kind: "ask", to: "notes", text: "x", files: [pic()] })).toBeNull();
    expect(parseGlanceAct({ kind: "ask", to: "agent", text: "x", files: [pic({ data: "?" })] })).toBeNull();
    expect(parseGlanceAct({ kind: "ask", to: "agent", text: " ", files: [pic()] })).toBeNull();
  });

  it("makes copied text a file in any script, cut to what the Agent reads, never through an emoji", () => {
    expect(textFile("  \n ")).toBeNull();
    expect(back(textFile("வணக்கம் 🌻")?.data ?? "")).toBe("வணக்கம் 🌻");
    expect(back(textFile("a\0b")?.data ?? "")).toBe("ab");
    const long = textFile(`${"a".repeat(GLANCE_TEXT_FILE_MAX - 1)}🌻🌻`);
    expect(long).toMatchObject({ cut: true, chars: GLANCE_TEXT_FILE_MAX - 1 });
    expect(back(long?.data ?? "")).toBe("a".repeat(GLANCE_TEXT_FILE_MAX - 1));
  });

  it("the conversation keeps a name, never the bytes", () => {
    expect(markOf(pic())).toEqual({ name: "Copied picture", kind: "image" });
  });
});
