import { inflateSync } from "node:zlib";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { draw, drawIcon, iconInReply, type Kind } from "../src/core/draw/draw";
import { type IconArt, iconFaults, iconFiles, iconSheet, readIcon } from "../src/core/draw/iconArt";
import { applyArt, ART_TONES, artFaults, artIn, artWanted, FALLBACK_ART, readArt, withoutArt } from "../src/core/draw/pictureArt";
import { base64Of, png } from "../src/core/draw/png";
import { pathLines, rasterise } from "../src/core/draw/raster";
import { readShapes, writeShapes } from "../src/core/draw/shapes";
import { ICON_METHOD, PICTURE_METHOD } from "../src/core/draw/skills";
import { contrastOf, hueOf, rgbOf, TONES, tonesOf, usableHue } from "../src/core/draw/tones";

const TONE = [...TONES];
const wrong = (text: string) => { const r = readShapes(text, TONE, ["lit"]); return r.ok ? [] : r.problems; };
const PLANT: IconArt = {
  hue: 150, hue2: 14, layers: [
    { role: "back", shapes: '<path d="M32 36Q30 12 54 9Q58 34 32 40Z" fill="deep"/>' },
    { role: "body", shapes: '<path d="M33 42Q34 18 8 16Q7 40 33 46Z" fill="lit"/>' },
    { role: "accent", shapes: '<path d="M15 41H49Q53 41 52 45L48 57Q47 60 43 60H21Q17 60 16 57L12 45Q11 41 15 41Z" fill="lit2"/>' },
  ],
};

describe("what a drawing may hold", () => {
  it("lets plain shapes in and writes them again itself", () => {
    const r = readShapes('<svg viewBox="0 0 64 64"><title>x</title><!-- note --><g transform="rotate(8 32 32)"><rect class="a" x="4" y="4.12345" width="10" height="10" rx="2" fill="deep"/></g><path d="M1 1L5 5" stroke="light" stroke-width="5"/></svg>', TONE);
    expect(r.ok && writeShapes(r.shapes, (t) => `#${t}`)).toBe(
      '<g transform="rotate(8 32 32)"><rect x="4" y="4.12" width="10" height="10" rx="2" fill="#deep"/></g><path d="M1 1L5 5" stroke="#light" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
    );
  });
  it.each([
    ["a script", '<script>alert(1)</script>'],
    ["a script in another space", '<svg:script>alert(1)</svg:script>'],
    ["a handler", '<rect width="9" height="9" fill="deep" onload="alert(1)"/>'],
    ["a link", '<a href="https://example.com"><rect width="9" height="9" fill="deep"/></a>'],
    ["a picture from outside", '<image href="https://example.com/x.png" width="9" height="9"/>'],
    ["another file's shape", '<use href="https://example.com/x.svg#a"/>'],
    ["html", "<foreignObject><div>hi</div></foreignObject>"],
    ["a style element", "<style>@import url(https://example.com)</style>"],
    ["a style", '<rect width="9" height="9" fill="deep" style="background:url(https://example.com)"/>'],
    ["a fill from outside", '<rect width="9" height="9" fill="url(https://example.com/x.svg#a)"/>'],
    ["a colour of its own", '<rect width="9" height="9" fill="#ff0000"/>'],
    ["an animation", '<rect width="9" height="9" fill="deep"><animate attributeName="x" to="9"/></rect>'],
    ["text", '<text x="1" y="9">Hi</text>'],
    ["a filter", '<filter id="a"><feImage href="https://example.com"/></filter>'],
    ["an entity", '<!DOCTYPE svg [<!ENTITY x "y">]><rect width="9" height="9" fill="deep"/>'],
    ["an unquoted value", "<rect width=9 height=9 fill=deep />"],
    ["markup inside a value", '<path d="M0 0&quot;/><script>" fill="deep"/>'],
    ["a gradient nobody made", '<rect width="9" height="9" fill="url(#gone)"/>'],
    ["an unclosed group", '<g><rect width="9" height="9" fill="deep"/>'],
    ["nothing", ""],
  ])("refuses %s", (_, text) => expect(wrong(text).length).toBeGreaterThan(0));
  it("says what is wrong in words a model can act on", () => {
    expect(wrong('<rect width="9" height="9" fill="red"/>')[0]).toBe('fill="red" on <rect> is not a colour of this drawing. Use one of light, mid, strong, deep, shade, white, lit or none.');
    expect(wrong('<circle cx="9" cy="9" r="4"/>')[0]).toContain("no fill and no stroke");
    expect(wrong(`<path d="M0 0L9 9Z" fill="deep"/>`.repeat(60))[0]).toMatch(/More than 40 shapes/);
    expect(wrong(`<path d="M0 0L9 9Z" fill="deep"/>`.repeat(400))[0]).toMatch(/bytes of shapes/);
  });
});

describe("the tones", () => {
  it("are Mini's own for the same hue", () => {
    expect(tonesOf(212)).toMatchObject({ mid: expect.stringMatching(/^#/), deep: expect.stringMatching(/^#/) });
    // Platform tools, drawn by hand in the Jelly pack: back #9A1D80, body #FC78E2 to #EC22C4.
    const t = tonesOf(313);
    for (const [ours, theirs] of [[t.deep, "#9A1D80"], [t.mid, "#FC78E2"], [t.strong, "#EC22C4"]]) rgbOf(ours).forEach((v, i) => { expect(Math.abs(v - rgbOf(theirs)[i])).toBeLessThan(5); });
  });
  it("keep out of Mini's orange", () => {
    for (let h = -20; h < 400; h++) expect(usableHue(h) > 22 && usableHue(h) < 44).toBe(false);
    expect(usableHue(25)).toBe(22);
    expect(usableHue(40)).toBe(44);
    expect(hueOf("#808080")).toBeNull();
    expect(hueOf("#2459d6")).toBe(222);
  });
  it("tell apart: deep shows on a lit face at every hue", () => {
    for (let h = 0; h < 360; h += 10) { const t = tonesOf(h); expect(contrastOf(rgbOf(t.deep), rgbOf(t.mid))).toBeGreaterThan(1.7); }
  });
});

describe("pixels", () => {
  const at = (p: { w: number; data: Uint8ClampedArray }, x: number, y: number) => [...p.data.slice((y * p.w + x) * 4, (y * p.w + x) * 4 + 4)];
  const shapes = (text: string) => { const r = readShapes(text, TONE); if (!r.ok) throw new Error(r.problems.join()); return r.shapes; };
  const black = () => "#000000";
  it("fills, cuts holes, strokes, turns and fades", () => {
    const p = rasterise(shapes('<path fill-rule="evenodd" d="M2 2H14V14H2ZM6 6H10V10H6Z" fill="deep"/>'), [16, 16], 16, black);
    expect(at(p, 3, 3)[3]).toBe(255); expect(at(p, 8, 8)[3]).toBe(0); expect(at(p, 0, 0)[3]).toBe(0);
    const line = rasterise(shapes('<path d="M4 8H12" stroke="deep" stroke-width="4"/>'), [16, 16], 16, black);
    expect(at(line, 8, 7)[3]).toBe(255); expect(at(line, 3, 7)[3]).toBeGreaterThan(100); expect(at(line, 8, 11)[3]).toBe(0);
    const turned = rasterise(shapes('<rect x="7" y="1" width="2" height="14" transform="rotate(90 8 8)" fill="deep"/>'), [16, 16], 16, black);
    expect(at(turned, 2, 8)[3]).toBe(255); expect(at(turned, 8, 2)[3]).toBe(0);
    expect(at(rasterise(shapes('<g opacity="0.5"><rect width="16" height="16" fill="deep"/></g>'), [16, 16], 16, black, "#ffffff"), 8, 8)[0]).toBe(128);
  });
  it("shades a gradient from one end to the other", () => {
    const p = rasterise(shapes('<defs><linearGradient id="a" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="light"/><stop offset="100%" stop-color="deep"/></linearGradient></defs><rect width="16" height="16" fill="url(#a)"/>'), [16, 16], 16, (t) => (t === "light" ? "#ffffff" : "#000000"));
    expect(at(p, 0, 8)[0]).toBeGreaterThan(240); expect(at(p, 15, 8)[0]).toBeLessThan(15);
  });
  it("reads paths written every which way", () => {
    expect(pathLines("m2 2h4v4h-4z")?.[0]).toEqual({ pts: [2, 2, 6, 2, 6, 6, 2, 6], closed: true });
    expect(pathLines("M0 0a5 5 0 01 5 5")?.[0].pts.slice(-2).map(Math.round)).toEqual([5, 5]);
    expect(pathLines("M0 0a5 5 0 015 5")?.[0].pts.slice(-2).map(Math.round)).toEqual([5, 5]);
    expect(pathLines("M0 0L5")).toBeUndefined();
  });
  it("makes a PNG that any reader opens to the same pixels", () => {
    const p = iconSheet(must(PLANT).shapes, PLANT), file = png(p), view = new DataView(file.buffer);
    expect([view.getUint32(16), view.getUint32(20)]).toEqual([p.w, p.h]);
    const raw = inflateSync(file.subarray(41, 41 + view.getUint32(33)));
    let same = raw.length === (p.w * 3 + 1) * p.h;
    for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w * 3; x++) if (raw[y * (p.w * 3 + 1) + 1 + x] !== p.data[(y * p.w + Math.floor(x / 3)) * 4 + (x % 3)]) same = false;
    expect(same).toBe(true);
    expect(base64Of(file)).toBe(Buffer.from(file).toString("base64"));
    expect(file.length).toBeLessThan(120_000);
  });
});

const must = (art: unknown) => { const r = readIcon(art); if (!r.ok) throw new Error(r.problems.join("\n")); return r; };

describe("an app's icon", () => {
  it("becomes one flat file and one file for each layer, all of them plain shapes", () => {
    const files = iconFiles(PLANT);
    expect(files?.layers.map((l) => l.path)).toEqual(["icon/1-back.svg", "icon/2-body.svg", "icon/3-accent.svg"]);
    for (const svg of [files?.flat ?? "", ...(files?.layers.map((l) => l.svg) ?? [])]) {
      expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">')).toBe(true);
      expect(svg).not.toMatch(/script|\son|style|class|href|https?:\/\/(?!www\.w3\.org)/);
      const ids = [...svg.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
      expect(new Set(ids).size).toBe(ids.length);
      for (const [, id] of svg.matchAll(/url\(#([^)]+)\)/g)) expect(ids).toContain(id);
    }
  });
  it("passes Mini's own check for an app's icon", async () => {
    const { checkLayers, APP_RULES } = (await import(/* @vite-ignore */ new URL("../../../tools/app-icons/layers.mjs", import.meta.url).href)) as { checkLayers: (label: string, layers: unknown[], rules: unknown) => string[]; APP_RULES: unknown };
    const layers = iconFiles(PLANT)?.layers.map((l, i) => ({ file: l.path.slice(5), number: i + 1, role: PLANT.layers[i].role, svg: l.svg })) ?? [];
    // The check wants the root tag and the shapes on lines of their own, as the tool writes them.
    expect(checkLayers("icon", layers, APP_RULES)).toEqual([]);
  });
  it("is what Mini's own icons are: each of them passes the same look", () => {
    const pack = new URL("../../../ui/shell/src/iconPacks/jelly/", import.meta.url), seen: string[] = [];
    for (const id of readdirSync(pack).filter((f) => !f.endsWith(".ts"))) {
      const files = readdirSync(new URL(`${id}/`, pack)).filter((f) => /^\d/.test(f)).sort(), texts = files.map((f) => readFileSync(new URL(`${id}/${f}`, pack), "utf8"));
      // One is a single line drawn once; one puts puffs of its own colour on itself as details.
      if (files.length < 2 || id === "dev.mini.recipes") continue;
      const hue = hueOf((texts.join().match(/#[0-9A-F]{6}\b/gi) ?? []).find((h) => hueOf(h) !== null) ?? "") ?? 0, tones = tonesOf(hue);
      const near = (hex: string) => [...TONES].sort((a, b) => far(tones[a], hex) - far(tones[b], hex))[0];
      const r = must({ hue, layers: files.map((f, i) => ({ role: /^\d+-([a-z]+)/.exec(f)?.[1], shapes: texts[i].replace(/#[0-9A-F]{6}/gi, near) })) });
      expect(iconFaults(r.shapes, r.art), id).toEqual([]);
      seen.push(id);
    }
    expect(seen.length).toBeGreaterThan(20);
  });
  it.each([
    ["a tile", '<rect x="0" y="0" width="64" height="64" fill="lit"/>', /full square/],
    ["something tiny", '<rect x="26" y="26" width="12" height="12" fill="lit"/>', /small/],
    ["something off to one side", '<rect x="1" y="4" width="34" height="56" rx="6" fill="lit"/>', /off centre/],
    ["something cut off", '<circle cx="32" cy="60" r="30" fill="lit"/>', /cut off/],
    ["something flat", '<circle cx="32" cy="32" r="26" fill="mid"/>', /Nothing is lit/],
    ["a hairline", '<circle cx="32" cy="32" r="26" fill="none" stroke="deep" stroke-width="1"/>', /thinner|thin/],
  ])("sees %s", (_, body, words) => {
    const r = must({ hue: 200, layers: [{ role: "back", shapes: '<circle cx="32" cy="32" r="2" fill="deep"/>' }, { role: "body", shapes: body }] });
    expect(iconFaults(r.shapes, r.art).join(" ")).toMatch(words);
  });
  it("sees a part nobody can see", () => {
    const r = must({ hue: 200, layers: [{ role: "body", shapes: '<circle cx="32" cy="32" r="26" fill="lit"/>' }, { role: "detail", shapes: '<circle cx="32" cy="32" r="8" fill="mid"/>' }, { role: "back", shapes: '<circle cx="90" cy="32" r="8" fill="deep"/>' }] });
    expect(iconFaults(r.shapes, r.art).join(" ")).toMatch(/layer 2 \(detail\) hardly shows.*layer 3 \(back\)|Nothing of layer 3/s);
  });
});
const far = (a: string, b: string) => rgbOf(a).reduce((n, v, i) => n + (v - rgbOf(b)[i]) ** 2, 0);

describe("asking for a drawing", () => {
  const REPLY = `@@IDEA a plant\n@@HUE 150\n@@HUE2 14\n${PLANT.layers.map((l) => `@@${l.role}\n${l.shapes}`).join("\n")}`;
  type Msg = { role: string; content: string | { type: string; text?: string }[] };
  const model = (replies: (string | Error)[]) => {
    const asked: Msg[][] = [];
    const m = async function* (messages: Msg[]) { asked.push(messages); const r = replies.shift(); if (r instanceof Error) throw r; yield { type: "text", text: r ?? "" }; };
    return { asked, m: m as unknown as Parameters<typeof drawIcon>[0] };
  };
  const ask = { name: "Pots", about: "Which plant needs water.", hue: 150 };
  const go = new AbortController().signal;
  const last = (asked: Msg[][]) => asked.at(-1)?.at(-1)?.content;

  it("reads the form it asks for, fences or not", () => {
    expect(iconInReply(`\`\`\`\n${REPLY}\n\`\`\``)).toEqual({ hue: 150, hue2: 14, layers: PLANT.layers });
    expect(iconInReply("Sure!").layers).toEqual([]);
  });
  it("teaches the method, shows the model its picture, and keeps the drawing when it is content", async () => {
    const { asked, m } = model([REPLY, "@@OK"]);
    expect(await drawIcon(m, ask, go)).toEqual(PLANT);
    expect(asked[0][0].content).toContain(ICON_METHOD);
    expect(ICON_METHOD).not.toMatch(/In a chat|builder\.|^---/m);
    expect((last(asked) as { type: string }[]).map((b) => b.type)).toEqual(["image", "text"]);
  });
  it("sends back what is wrong, in words, and takes the next drawing", async () => {
    const { asked, m } = model([REPLY.replace('fill="lit"', 'fill="#00ff00"'), REPLY, "@@OK"]);
    expect(await drawIcon(m, ask, go)).toEqual(PLANT);
    expect(asked[1].at(-1)?.content).toContain('fill="#00ff00" on <path> is not a colour of this drawing');
  });
  it("carries on in words with a model that cannot take a picture", async () => {
    const { m } = model([REPLY, new Error("no images")]);
    expect(await drawIcon(m, ask, go)).toEqual(PLANT);
    const small = REPLY.replaceAll(/<path[^>]*>/g, '<circle cx="32" cy="32" r="6" fill="deep"/>');
    const two = model([small, new Error("no images"), REPLY]);
    expect(await drawIcon(two.m, ask, go)).toEqual(PLANT);
    expect(last(two.asked)).toContain("It is small");
  });
  it("gives up quietly after a few tries, and never keeps a drawing with a fault", async () => {
    const bad = model(Array.from({ length: 9 }, () => "I cannot draw."));
    expect(await drawIcon(bad.m, ask, go)).toBeNull();
    expect(bad.asked.length).toBeLessThanOrEqual(4);
  });
  it("keeps the last good one when a later try is worse", async () => {
    const kind: Kind<string> = { system: "s", read: (r) => ({ value: r }), faults: (v) => (v === "good" ? [] : ["bad"]), sheet: () => ({ w: 1, h: 1, data: new Uint8ClampedArray(4) }), look: "" };
    expect(await draw(model(["good", "worse", "worse still"]).m, kind, "x", go)).toBe("good");
  });
  it("stops when the person stops, and says when Mini may not ask the model", async () => {
    const ctl = new AbortController(); ctl.abort();
    await expect(drawIcon(model([REPLY]).m, ask, ctl.signal)).rejects.toThrow();
    await expect(drawIcon(model([Object.assign(new Error("no"), { code: "capability_not_granted" })]).m, ask, go)).rejects.toThrow("no");
  });
});

describe("the pictures inside an app", () => {
  const page = (body: string, script = "") => `<!doctype html><html><head><title>x</title></head><body>\n${body}\n<script>${script}</script>\n</body></html>`;
  const USE = '<svg class="art" viewBox="0 0 240 160"><use href="#art-empty"></use></svg>';
  const ONE = '<circle cx="120" cy="80" r="60" fill="soft"/><rect x="80" y="40" width="80" height="80" rx="12" fill="accent"/>';

  it("puts one block at the end of a page that shows a picture, and none in a page that does not", () => {
    expect(applyArt(page("<main>hi</main>"))).toBe(page("<main>hi</main>"));
    const html = applyArt(page(USE), [{ id: "art-empty", shapes: ONE }]);
    expect(html.match(/data-mini-art/g)).toHaveLength(1);
    expect(html).toContain('fill="color-mix(in srgb,var(--accent) 14%,var(--card))"');
    expect(html.indexOf("data-mini-art")).toBeGreaterThan(html.indexOf("</script>"));
    expect(applyArt(html)).toBe(html);
    expect(artIn(html)).toEqual([{ id: "art-empty", shapes: ONE }]);
    expect(withoutArt(html)).toBe(page(USE));
  });
  it("finds pictures shown from the script, in any kind of string", () => {
    expect(artWanted(page("", "a.innerHTML = `<use href=\"#art-empty\">`; b.innerHTML = '<use href=\"#art-garden\">'; c = \"<use href=\\\"#art-tea-pot\\\">\""))).toEqual(["art-empty", "art-garden", "art-tea-pot"]);
  });
  it("has Mini's own picture when none was drawn, and it is a good one", () => {
    expect(applyArt(page(USE))).toContain('<symbol id="art-empty"');
    const own = readArt(FALLBACK_ART);
    expect(own.ok && artFaults(own.shapes, { light: "#2459d6", dark: "#7aa7ff" })).toEqual([]);
  });
  it("never believes the block: what an edit wrote into it is shapes or gone", () => {
    const evil = page(`${USE}<svg data-mini-art><symbol id="art-empty"><script>x()</script><rect width="9" height="9" fill="accent" onload="x()"/></symbol></svg>`);
    const html = applyArt(evil);
    expect(html).not.toMatch(/onload|x\(\)/);
    expect(applyArt(html)).toBe(html);
  });
  it("keeps gradients of two pictures apart", () => {
    const g = '<defs><linearGradient id="a"><stop offset="0" stop-color="light"/><stop offset="1" stop-color="accent"/></linearGradient></defs><rect x="40" y="20" width="160" height="120" fill="url(#a)"/>';
    const html = applyArt(page(`${USE}<svg><use href="#art-two"/></svg>`), [{ id: "art-empty", shapes: g }, { id: "art-two", shapes: g }]);
    expect(html).toContain('id="art-empty-a"');
    expect(html).toContain("url(#art-two-a)");
    expect(artIn(html).map((a) => a.shapes)).toEqual([g.replace("/>", "/>"), g].map((s) => { const r = readArt(s); return r.ok ? writeShapes(r.shapes, (t) => t) : ""; }));
  });
  it("sees a picture that is too small, too faint, or a sign", () => {
    const f = (text: string) => { const r = readArt(text); return r.ok ? artFaults(r.shapes, { light: "#2459d6", dark: "#7aa7ff" }).join(" ") : r.problems.join(" "); };
    expect(f('<circle cx="120" cy="80" r="20" fill="accent"/>')).toMatch(/sign, not a scene.*small/);
    expect(f('<rect x="0" y="0" width="240" height="160" fill="soft"/>')).toMatch(/cut off.*whole canvas.*too faint/);
  });
  it("names every colour it offers", () => { for (const t of ART_TONES) expect(PICTURE_METHOD).toContain(`\`${t}\``); });
});
