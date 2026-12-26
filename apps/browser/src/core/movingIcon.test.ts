import { describe, expect, it } from "vitest";
import { MAX_MOVING_ICON, movingIcon } from "./movingIcon";

// Red, then blue, on 4 by 4 pixels, and the same red alone.
const GIF = "R0lGODlhBAAEAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAFAAAACwAAAAABAAEAAAICQABCBxIsCCAgAAh+QQBFAABACwAAAAABAAEAIEAAP8AAAAAAAAAAAAICQABCBxIsCCAgAA7";
const APNG = "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAACGFjVEwAAAACAAAAAPONk3AAAAAaZmNUTAAAAAAAAAAEAAAABAAAAAAAAAAAAAEABQAAXC5E3AAAABBJREFUeJxj/M+AAEwMRHEAM9EBBzqEPrgAAAAaZmNUTAAAAAEAAAAEAAAABAAAAAAAAAAAAAEABQAAx12uCAAAABhmZEFUAAAAAnicY2Rg+M8AA0wMSAA3BwAx0wEHhrHizAAAAABJRU5ErkJggg==";
const WEBP = "UklGRoQAAABXRUJQVlA4WAoAAAACAAAAAwAAAwAAQU5JTQYAAAAAAAAAAABBTk1GKAAAAAAAAAAAAAMAAAMAAMgAAAJWUDhMDwAAAC8DwAAABxD9j/4HIqL/AQBBTk1GKAAAAAAAAAAAAAMAAAMAAMgAAABWUDhMDwAAAC8DwAAABxDR//4HIqL/AQA=";
const STILL = {
  gif: "R0lGODdhBAAEAIEAAP8AAAAAAAAAAAAAACwAAAAABAAEAAAICQABCBxIsCCAgAA7",
  png: "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGP8z4AATAxEcQAz0QEHOoQ+uAAAAABJRU5ErkJggg==",
  webp: "UklGRhwAAABXRUJQVlA4TA8AAAAvA8AAAAcQ/Y/+ByKi/wEA",
};
const url = (type: string, b64: string) => `data:image/${type};base64,${b64}`;
const svg = (body: string) => url("svg+xml", btoa(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">${body}</svg>`));
const bytes = (b64: string, at: number, ...to: number[]) => { const b = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); b.set(to, at); return btoa(String.fromCharCode(...b)); };
const SPIN = '<circle r="4"><animate attributeName="r" values="2;6;2" dur="1s" repeatCount="indefinite"/></circle>';

describe("movingIcon", () => {
  it("takes a file of each kind that has more than one frame, and an SVG with an animation", () => {
    for (const u of [url("gif", GIF), url("png", APNG), url("webp", WEBP), svg(SPIN), svg("<style>@keyframes a{to{opacity:0}}circle{animation:a 1s infinite}</style><circle r='4'/>")]) expect(movingIcon(u), u.slice(0, 40)).toBe(true);
  });

  it("leaves a still of each kind alone", () => {
    for (const [type, b64] of Object.entries(STILL)) expect(movingIcon(url(type, b64)), type).toBe(false);
    expect(movingIcon(svg("<style>@media (prefers-color-scheme:dark){circle{fill:#fff}}</style><circle r='4'/>"))).toBe(false);
  });

  it("reads the bytes and not what the page calls them", () => {
    expect(movingIcon(url("png", GIF))).toBe(false);
    expect(movingIcon(url("gif", APNG))).toBe(false);
    expect(movingIcon(url("webp", STILL.gif))).toBe(false);
    for (const cut of [APNG.slice(0, 60), GIF.slice(0, 80), WEBP.slice(0, 80)]) for (const type of ["gif", "png", "webp"]) expect(typeof movingIcon(url(type, cut))).toBe("boolean");
  });

  it("refuses a picture larger than 512 pixels a side, whatever its file weighs", () => {
    expect(movingIcon(url("gif", bytes(GIF, 6, 0, 2, 0, 2)))).toBe(true); // 512
    expect(movingIcon(url("gif", bytes(GIF, 6, 1, 2)))).toBe(false); // 513
    expect(movingIcon(url("png", bytes(APNG, 18, 0x20)))).toBe(false); // 8196
    expect(movingIcon(url("webp", bytes(WEBP, 25, 0x20)))).toBe(false); // 8196
    expect(movingIcon(url("gif", bytes(GIF, 6, 0, 0)))).toBe(false);
  });

  it("refuses a file that is too long, an SVG that brings more than a drawing, and anything that is no such data: URL", () => {
    const long = svg(SPIN + " ".repeat(MAX_MOVING_ICON));
    expect(movingIcon(long)).toBe(false);
    for (const more of ["<script>1</script>", "<foreignObject/>"]) expect(movingIcon(svg(SPIN + more)), more).toBe(false);
    expect(movingIcon(url("svg+xml", btoa(`<!DOCTYPE svg [<!ENTITY a "aa">]><svg>${SPIN}</svg>`)))).toBe(false);
    for (const u of [null, 4, "", "https://a.example/x.gif", `data:text/html;base64,${GIF}`, `data:image/gif,${GIF}`, `${url("gif", GIF)}" onload="x`]) expect(movingIcon(u)).toBe(false);
  });
});
