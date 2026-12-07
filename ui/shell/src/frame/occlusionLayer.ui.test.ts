// @vitest-environment happy-dom
// Pictures of the native pages while an overlay holds occlusion (CONTRACT § 5): one <img> per page, exactly where the page
// is, in the encoding the desktop says (JPEG or PNG; a desktop that names none sends PNG).
import { afterEach, describe, expect, it } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { OcclusionLayer } from "./Overlays";
import { parseOcclusionMsg, snapshots } from "../state/occlusion";

const root = document.createElement("div");
document.body.appendChild(root);

/** What the desktop's `__MINI_SHELL__.occlusion(...)` would leave in `snapshots`. */
function receive(raw: unknown): void {
  const msg = parseOcclusionMsg(raw);
  if (!msg) throw new Error("the test message was refused");
  act(() => { snapshots.value = { seq: msg.seq, pages: msg.pages }; });
}

const images = () => [...root.querySelectorAll<HTMLImageElement>(".occlusion-layer img")];

afterEach(() => {
  act(() => { snapshots.value = null; });
  act(() => render(null, root));
});

describe("OcclusionLayer", () => {
  it("renders nothing without pictures", () => {
    act(() => render(h(OcclusionLayer, {}), root));
    expect(root.querySelector(".occlusion-layer")).toBeNull();
    receive({ seq: 1, pages: [] });
    expect(root.querySelector(".occlusion-layer")).toBeNull();
  });

  it("paints JPEG pictures as JPEG, where the pages are", () => {
    act(() => render(h(OcclusionLayer, {}), root));
    receive({ seq: 2, format: "image/jpeg", pages: [{ id: "wv_1", x: 10, y: 20, w: 300, h: 200, png: "/9j/4AAQ" }, { id: "wv_2", x: 320, y: 20, w: 100, h: 50, png: "/9j/2wBD" }] });
    const [a, b] = images();
    expect(images()).toHaveLength(2);
    expect(a?.getAttribute("src")).toBe("data:image/jpeg;base64,/9j/4AAQ");
    expect(a?.dataset.occlusion).toBe("wv_1");
    expect(a?.style.left).toBe("10px");
    expect(a?.style.top).toBe("20px");
    expect(a?.style.width).toBe("300px");
    expect(a?.style.height).toBe("200px");
    expect(b?.getAttribute("src")).toBe("data:image/jpeg;base64,/9j/2wBD");
    expect(root.querySelector(".occlusion-layer")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("keeps a message without a format as PNG", () => {
    act(() => render(h(OcclusionLayer, {}), root));
    receive({ seq: 3, pages: [{ id: "wv_1", x: 0, y: 0, w: 1, h: 1, png: "iVBORw0KGgo=" }] });
    expect(images().map((i) => i.getAttribute("src"))).toEqual(["data:image/png;base64,iVBORw0KGgo="]);
  });
});
