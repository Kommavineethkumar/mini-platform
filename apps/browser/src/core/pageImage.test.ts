import { describe, expect, it } from "vitest";
import {
  IMAGE_UNREADABLE, canAddImageToChat, canOfferImageActions, dataImageSource, imageFailure, imageFileName, pageImageAsk, pageImageResult, pageImageScript,
} from "./pageImage";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";

describe("the file name of a saved page image", () => {
  it("image_file_name_uses_last_path_segment_and_forced_extension", () => {
    expect(imageFileName("https://cdn.example/a/b/harbour-door.jpg?w=800", "image/png")).toBe("harbour-door.png");
    expect(imageFileName("https://cdn.example/a/Harbour%20Door.JPEG", "image/png")).toBe("Harbour Door.png");
    expect(imageFileName("https://cdn.example/a/clip.webp", "image/gif")).toBe("clip.gif");
    expect(imageFileName("https://cdn.example/a/photo", "image/jpeg")).toBe("photo.jpg");
  });

  it("image_file_name_cleans_separators_dots_and_long_names", () => {
    expect(imageFileName("https://cdn.example/a/..%2F..%2Fetc%2Fpasswd.png", "image/png")).toBe("etc_passwd.png");
    expect(imageFileName("https://cdn.example/a/%E0%A4%A", "image/png")).toBe("image.png");
    expect(imageFileName("https://cdn.example/a/.hidden", "image/png")).toBe("hidden.png");
    expect(imageFileName("https://cdn.example/a/a%3Cb%3E%3A%22c%22.png", "image/png")).toBe("a_b_c.png");
    const long = imageFileName(`https://cdn.example/${"x".repeat(300)}.png`, "image/png");
    expect(long.length).toBeLessThanOrEqual(80);
    expect(long.endsWith(".png")).toBe(true);
    expect(imageFileName("https://cdn.example/....", "image/png")).toBe("image.png");
    expect(imageFileName("https://cdn.example/", "image/png")).toBe("image.png");
  });

  it("image_file_name_for_blob_and_data_sources", () => {
    expect(imageFileName("blob:https://harbourline.example/6c1f", "image/png")).toBe("image.png");
    expect(imageFileName(`data:image/gif;base64,${PNG}`, "image/gif")).toBe("image.gif");
    expect(imageFileName("", "image/webp")).toBe("image.webp");
  });
});

describe("what the page answers", () => {
  const ok = (data: string) => ({ ok: true, data });

  it("image_result_accepts_png_base64_and_strips_prefix", () => {
    expect(pageImageResult(ok(`data:image/png;base64,${PNG}`))).toEqual({ ok: true, picture: { mediaType: "image/png", data: PNG } });
    expect(pageImageResult(JSON.stringify(ok(`data:image/jpeg;base64,${PNG}`)))).toEqual({ ok: true, picture: { mediaType: "image/jpeg", data: PNG } });
  });

  it("image_result_rejects_wrong_shape_unknown_type_non_base64_and_oversize", () => {
    for (const bad of [null, undefined, 4, "not json", [], {}, { ok: true }, { ok: true, data: 5 }, { ok: "yes", data: PNG }]) {
      expect(pageImageResult(bad)).toEqual({ ok: false, reason: "unreadable" });
    }
    expect(pageImageResult(ok(`data:image/svg+xml;base64,${PNG}`))).toEqual({ ok: false, reason: "unreadable" });
    expect(pageImageResult(ok(`data:image/png;base64,${PNG}<script>`))).toEqual({ ok: false, reason: "unreadable" });
    expect(pageImageResult(ok(`image/png;base64,${PNG}`))).toEqual({ ok: false, reason: "unreadable" });
    expect(pageImageResult(ok(`data:image/png;base64,${"A".repeat(101)}`), 100)).toEqual({ ok: false, reason: "too-large" });
  });

  it("image_result_maps_tainted_unloaded_missing_reasons", () => {
    const rect = { x: 10, y: 20, w: 300, h: 200 };
    expect(pageImageResult({ ok: false, reason: "tainted", rect, visible: true })).toEqual({ ok: false, reason: "tainted", rect, visible: true });
    expect(pageImageResult({ ok: false, reason: "unloaded", rect, visible: false })).toEqual({ ok: false, reason: "unloaded", rect, visible: false });
    expect(pageImageResult({ ok: false, reason: "missing" })).toEqual({ ok: false, reason: "missing" });
    expect(pageImageResult({ ok: false, reason: "who knows", rect: { x: "a" } })).toEqual({ ok: false, reason: "unreadable" });
    expect(pageImageResult({ ok: false, reason: "tainted", rect: { x: 1, y: 2, w: Infinity, h: 3 }, visible: true })).toEqual({ ok: false, reason: "tainted", visible: false });
  });
});

describe("a picture that is already in the address", () => {
  it("data_url_source_keeps_original_type_within_cap", () => {
    expect(dataImageSource(`data:image/gif;base64,${PNG}`, 1000)).toEqual({ ok: true, picture: { mediaType: "image/gif", data: PNG } });
    expect(dataImageSource(`data:image/png;base64,${"A".repeat(50)}`, 10)).toEqual({ ok: false, reason: "too-large" });
    expect(dataImageSource("data:image/svg+xml;base64,PHN2Zz4=", 1000)).toBeNull();
    expect(dataImageSource("https://cdn.example/a.png", 1000)).toBeNull();
    expect(dataImageSource("data:image/png,raw", 1000)).toBeNull();
  });
});

describe("which rows an image gets", () => {
  const hit = { srcUrl: "https://cdn.example/a.png", mediaType: "image" };
  it("can_offer_image_actions_needs_image_hit_and_page", () => {
    expect(canOfferImageActions(hit, "wv1")).toBe(true);
    expect(canOfferImageActions({ srcUrl: "blob:https://x.example/1", mediaType: "image" }, "wv1")).toBe(true);
    expect(canOfferImageActions({ srcUrl: `data:image/png;base64,${PNG}`, mediaType: "image" }, "wv1")).toBe(true);
    expect(canOfferImageActions(hit, undefined)).toBe(false);
    expect(canOfferImageActions({ srcUrl: hit.srcUrl, mediaType: "video" }, "wv1")).toBe(false);
    expect(canOfferImageActions({ mediaType: "image" }, "wv1")).toBe(false);
    expect(canOfferImageActions({ srcUrl: "file:///etc/hosts", mediaType: "image" }, "wv1")).toBe(false);
    expect(canOfferImageActions({ srcUrl: "javascript:alert(1)", mediaType: "image" }, "wv1")).toBe(false);
  });

  it("can_add_to_chat_refuses_private_agent_and_non_web_tabs", () => {
    expect(canAddImageToChat({ url: "https://harbourline.example/", private: false, agent: false })).toBe(true);
    expect(canAddImageToChat({ url: "https://harbourline.example/", private: true })).toBe(false);
    expect(canAddImageToChat({ url: "https://harbourline.example/", agent: true })).toBe(false);
    expect(canAddImageToChat({ url: "about:blank" })).toBe(false);
    expect(canAddImageToChat(undefined)).toBe(false);
  });
});

describe("handing a page image to the Agent", () => {
  it("page_image_ask_carries_image_and_page_citation_with_empty_prompt", () => {
    const ask = pageImageAsk({ url: "https://harbourline.example/news", title: "Harbour news" }, { mediaType: "image/jpeg", data: PNG }, false);
    expect(ask.prompt).toBe("");
    expect(ask.attachments[0]).toEqual({ kind: "image", title: "Image · harbourline.example", mediaType: "image/jpeg", data: PNG });
    expect(ask.attachments[1]).toMatchObject({ kind: "text", url: "https://harbourline.example/news" });
    expect((ask.attachments[1] as { text: string }).text).toContain("Harbour news");
    expect((ask.attachments[1] as { text: string }).text).not.toContain("as the person sees it");
    const shown = pageImageAsk({ url: "https://harbourline.example/news", title: "" }, { mediaType: "image/png", data: PNG }, true);
    expect((shown.attachments[1] as { text: string }).text).toContain("as the person sees it");
  });
});

describe("the script that reads the image in the page", () => {
  const script = pageImageScript({ x: 12.5, y: 40, src: 'https://a.example/x.png"); alert(1); ("', maxSide: 8192, cap: 0 });

  it("script_embeds_values_as_literals", () => {
    expect(script).toContain(JSON.stringify('https://a.example/x.png"); alert(1); ("'));
    expect(script).toContain("12.5");
    expect(script).toContain("8192");
    expect(pageImageScript({ x: NaN, y: Infinity, src: "", maxSide: -4, cap: NaN })).not.toMatch(/NaN|Infinity/);
  });

  it("script_is_synchronous_and_returns_json_serialisable_data", () => {
    expect(script).not.toMatch(/\bawait\b|\bfetch\(|\.decode\(|\bPromise\b|\basync\b/);
    expect(typeof new Function(`return ${script}`)).toBe("function");
  });

  it("failure_lines_are_plain", () => {
    for (const r of ["tainted", "unloaded", "missing", "unreadable", "too-large"] as const) {
      expect(imageFailure(r, "copy")).not.toMatch(/tainted|canvas|CORS|wvId|undefined/i);
    }
    expect(imageFailure("unloaded", "save")).toBe("This image hasn't loaded yet. Wait a moment and try again.");
    expect(imageFailure("unreadable", "save")).toBe(IMAGE_UNREADABLE);
  });
});
