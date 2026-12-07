import { describe, expect, it } from "vitest";
import { MAX_LAUNCH_IMAGE_B64, parseLaunch } from "../src/core/launch";
import { imageAttachment } from "../src/core/vision";

// Lasso hands a captured area to the Agent as an `ask.agent` attachment of kind "image". It comes from another view, so it is checked like the rest.
const ask = (attachments: unknown[]) => parseLaunch({ intent: "ask.agent", data: { prompt: "What is this?", attachments }, from: "shell" });

describe("a picture handed to the Agent", () => {
  it("arrives as an image the model is sent", () => {
    const l = ask([{ kind: "image", title: "Selected region", mediaType: "image/png", data: "iVBORw0KGgo=" }]);
    expect(l.prefill).toBe("What is this?");
    expect(l.attachments).toEqual([{ kind: "image", label: "Selected region", text: "", mediaType: "image/png", data: "iVBORw0KGgo=" }]);
    const [first] = l.attachments;
    expect(first && imageAttachment(first)).toEqual({ type: "image", mediaType: "image/png", data: "iVBORw0KGgo=" });
  });

  it("reads image/jpg as jpeg and names an unlabelled picture", () => {
    expect(ask([{ kind: "image", mediaType: "image/JPG", data: "AAAA" }]).attachments[0]).toMatchObject({ mediaType: "image/jpeg", label: "Image" });
  });

  it("drops a type that is not an image, text that is not base64, a data: URL, and one that is too large", () => {
    expect(ask([{ kind: "image", mediaType: "image/svg+xml", data: "AAAA" }]).attachments).toEqual([]);
    expect(ask([{ kind: "image", mediaType: "text/html", data: "AAAA" }]).attachments).toEqual([]);
    expect(ask([{ kind: "image", mediaType: "image/png", data: "<script>" }]).attachments).toEqual([]);
    expect(ask([{ kind: "image", mediaType: "image/png", data: "data:image/png;base64,AAAA" }]).attachments).toEqual([]);
    expect(ask([{ kind: "image", mediaType: "image/png", data: "" }]).attachments).toEqual([]);
    expect(ask([{ kind: "image", mediaType: "image/png", data: 7 }]).attachments).toEqual([]);
    expect(ask([{ kind: "image", mediaType: "image/png", data: "A".repeat(MAX_LAUNCH_IMAGE_B64 + 4) }]).attachments).toEqual([]);
  });

  it("never falls back to treating a bad picture as text", () => {
    expect(ask([{ kind: "image", mediaType: "image/svg+xml", data: "AAAA", text: "hello" }]).attachments).toEqual([]);
  });
});
