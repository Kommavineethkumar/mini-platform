// Join and split PDFs (Labs): one page of a PDF, drawn small. Files has no PDF engine of its own (Reader's is large and lives in
// that app), and a small page only has to be told from its neighbours: words, lines, colours and pictures stand where the page has
// them, in the letters this computer has. What can't be drawn is left out and said. No imports of the host.
import type { PDFDict, PDFObject } from "pdf-lib";
import { type Inline, isBytes, nameIn, Reader, type Token } from "./content";
import { type Font, readFont } from "./glyphs";
import { cmyk, pictureOf, type Rgb, ruleOf, type Screen, SPACES, type Space, spaceOf } from "./images";
import { arrayOf, dictOf, type Lib, nameOf, numberOf, numbersOf, type OpenPdf, seenSize, streamOf } from "./pdf";

type Matrix = [number, number, number, number, number, number];
const ONE: Matrix = [1, 0, 0, 1, 0, 0];
const times = (m: Matrix, n: Matrix): Matrix => [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3], m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]];
const matrixOf = (v: readonly number[]): Matrix => v.length === 6 && v.every(Number.isFinite) ? v as unknown as Matrix : ONE;

/** Steps drawn before a page is left as it is: a map can have millions of them. */
const MOST_STEPS = 80_000;
const MOST_BYTES = 12 * 1024 * 1024;
const WORDS = 200;
const PIECE = 16;

export interface Drawn { /** The first words on the page. */ words: string; /** Something on the page is not in the drawing. */ partial: boolean; /** Most of the page is a picture that can't be drawn here. */ blank?: true }
export interface PaintWatch { rest: () => Promise<void>; go: () => boolean }

interface State {
  ctm: Matrix; fill: string; stroke: string; fillRgb: Rgb; fillSpace: Space; strokeSpace: Space; fillAlpha: number; strokeAlpha: number; line: number;
  font: Font | undefined; size: number; gap: number; wordGap: number; wide: number; lead: number; rise: number; mode: number;
}
const css = ([r, g, b]: Rgb) => `rgb(${Math.round(r)} ${Math.round(g)} ${Math.round(b)})`; // style-ok: the page's own colours
const RTL = /[\u0590-\u08ff\ufb1d-\ufefc]/;

/** Draws page `at` on `ctx`, which is `width` dots wide, upright as the file has it. */
export async function paintPage(l: Lib, pdf: OpenPdf, at: number, ctx: CanvasRenderingContext2D, width: number, screen: Screen, watch: PaintWatch): Promise<Drawn> {
  const { doc } = pdf, leaf = pdf.leaves[at], shape = pdf.shapes[at], N = (key: string) => l.PDFName.of(key);
  let words = "", partial = false, unseen = 0, steps = 0, since = Date.now(), lastLine = Number.NaN, lastEnd = 0;
  if (!leaf || !shape) return { words, partial: true };
  const seen = seenSize(shape), k = width / seen.w, { x, y, w, h } = shape.box;
  // The page's own ground: from its lower left, upwards, to the canvas's upper left, downwards; then the file's own turn.
  const base: Matrix = shape.rotate === 90 ? [0, k, k, 0, -y * k, -x * k] : shape.rotate === 180 ? [-k, 0, 0, k, (x + w) * k, -y * k] : shape.rotate === 270 ? [0, -k, -k, 0, (y + h) * k, (x + w) * k] : [k, 0, 0, -k, -x * k, (y + h) * k];
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, seen.w * k, seen.h * k);
  const fonts = new Map<PDFObject, Font>();
  const pause = async () => { if (Date.now() - since > PIECE) { await watch.rest(); since = Date.now(); } return watch.go(); };

  const run = async (content: Uint8Array, resources: PDFDict | undefined, start: State, deep: number): Promise<void> => {
    const list = (key: string) => dictOf(l, doc, resources?.get(N(key))), read = new Reader(content), args: Token[] = [], stack: State[] = [];
    let now = start, text = ONE, row = ONE, clip: CanvasFillRule | undefined, open = false, at: [number, number] = [0, 0];
    const number = (i: number) => { const v = args[i]; return typeof v === "number" ? v : 0; };
    const six = (): Matrix => [number(0), number(1), number(2), number(3), number(4), number(5)];
    const path = () => { if (!open) { ctx.beginPath(); open = true; } };
    const fill = (rule: CanvasFillRule) => { path(); ctx.globalAlpha = now.fillAlpha; ctx.fillStyle = now.fill; ctx.fill(rule); };
    const stroke = () => {
      path();
      const scale = Math.sqrt(Math.abs(now.ctm[0] * now.ctm[3] - now.ctm[1] * now.ctm[2])) || 1;
      ctx.globalAlpha = now.strokeAlpha; ctx.strokeStyle = now.stroke; ctx.lineWidth = Math.max(now.line, .6 / scale); ctx.stroke();
    };
    const done = () => { if (clip) { path(); ctx.clip(clip); clip = undefined; } open = false; };
    const colour = (side: "fill" | "stroke", space: Space, values: readonly number[]) => {
      const rgb = space.seen(values);
      now = side === "fill" ? { ...now, fillSpace: space, fillRgb: rgb, fill: css(rgb) } : { ...now, strokeSpace: space, stroke: css(rgb) };
    };
    /** One colour for a shade or a pattern: the middle of it. */
    const shade = (dict: PDFDict | undefined): Rgb | undefined => {
      const held = dict?.get(N("Function")), several = arrayOf(l, doc, held), space = spaceOf(l, doc, dict?.get(N("ColorSpace")), list("ColorSpace"));
      if (!dict || !held) return undefined;
      const rules = (several ? several.asArray() : [held]).map((one) => ruleOf(l, doc, one));
      return rules.every((rule) => !!rule) ? space.seen(rules.flatMap((rule) => rule?.(.5) ?? [])) : undefined;
    };
    const paint = (side: "fill" | "stroke") => {
      const name = nameIn(args.at(-1));
      if (name === undefined) { colour(side, side === "fill" ? now.fillSpace : now.strokeSpace, args.filter((v): v is number => typeof v === "number")); return; }
      const pattern = dictOf(l, doc, list("Pattern")?.get(N(name)));
      colour(side, SPACES.rgb, (shade(dictOf(l, doc, pattern?.get(N("Shading")))) ?? [205, 205, 205]).map((v) => v / 255));
    };
    const show = (bytes: Uint8Array) => {
      const { font, size } = now;
      if (!font || !size) return;
      const glyphs = font.read(bytes);
      let written = "", known = 0, total = 0, unknown = 0;
      const wide = now.wide / 100, plain = `${font.italic ? "italic " : ""}${font.bold ? "bold " : ""}20px ${font.family}`;
      ctx.font = plain;
      for (const one of glyphs) {
        const width = one.width ?? ctx.measureText(one.text).width * 50, extra = now.gap + (one.space ? now.wordGap : 0);
        total += (width / 1000 * size + extra) * wide;
        written += one.text;
        if (one.text) known++; else if (width) unknown++;
      }
      const place = times([size, 0, 0, size, 0, now.rise], times(text, now.ctm));
      if (written.trim()) {
        const dx = place[4], dy = place[5], em = Math.hypot(place[2], place[3]);
        if (words.length < WORDS) {
          const apart = !words || /\s$/.test(words) || /^\s/.test(written) ? "" : Math.abs(dy - lastLine) > em * .4 || dx - lastEnd > em * .18 ? " " : "";
          words += apart + written;
        }
        lastLine = dy; lastEnd = dx + total * Math.hypot(times(text, now.ctm)[0], times(text, now.ctm)[1]);
      }
      if (now.mode !== 3 && now.mode !== 7 && total) {
        ctx.save();
        const [a, b, c, d, e, f] = times(text, now.ctm);
        ctx.setTransform(a, b, c, d, e, f);
        ctx.transform(1, 0, 0, -1, 0, now.rise);
        ctx.globalAlpha = now.fillAlpha; ctx.fillStyle = now.mode === 1 ? now.stroke : now.fill;
        if (known >= unknown && written.trim()) {
          // Letters this computer has are a little wider or narrower than the page's own: the line keeps the page's length.
          const line = RTL.test(written) ? [...written].reverse().join("") : written, natural = ctx.measureText(line).width;
          if (natural > 0) { ctx.scale(total / natural, size / 20); ctx.fillText(line, 0, 0); }
        } else if (unknown) { partial = true; ctx.globalAlpha *= .35; ctx.fillRect(0, -size * .5, total, size * .42); }
        ctx.restore();
      }
      text = times([1, 0, 0, 1, total, 0], text);
    };
    const nextRow = (tx: number, ty: number) => { row = times([1, 0, 0, 1, tx, ty], row); text = row; };
    const picture = async (value: PDFObject | undefined) => {
      const image = await pictureOf(l, doc, value, list("ColorSpace"), now.fillRgb, screen).catch(() => undefined);
      ctx.save();
      ctx.globalAlpha = now.fillAlpha;
      ctx.transform(1, 0, 0, -1, 0, 1);
      if (image) { ctx.imageSmoothingQuality = "high"; ctx.drawImage(image, 0, 0, 1, 1); if ("close" in image) image.close(); }
      else { partial = true; unseen += Math.abs(now.ctm[0] * now.ctm[3] - now.ctm[1] * now.ctm[2]); ctx.fillStyle = css([236, 236, 236]); ctx.fillRect(0, 0, 1, 1); }
      ctx.restore();
    };
    const inline = async ({ dict, bytes }: Inline) => {
      const value = (token: Token): PDFObject => typeof token === "number" ? l.PDFNumber.of(token) : typeof token === "boolean" ? token ? l.PDFBool.True : l.PDFBool.False : token instanceof Uint8Array ? l.PDFHexString.of([...token].map((b) => b.toString(16).padStart(2, "0")).join(""))
        : Array.isArray(token) ? doc.context.obj(token.map(value)) : token instanceof Map ? made(token) : token && "name" in token ? N(token.name) : l.PDFNull;
      const made = (map: Map<string, Token>) => { const out = l.PDFDict.withContext(doc.context); for (const [key, one] of map) out.set(N(key), value(one)); return out; };
      await picture(l.PDFRawStream.of(made(dict), bytes));
    };

    for (let token = read.next(); token !== undefined; token = read.next()) {
      if (typeof token !== "object" || !token || !("op" in token)) { args.push(token); if (args.length > 64) args.shift(); continue; }
      const { op } = token;
      if (++steps > MOST_STEPS) { partial = true; break; }
      if (steps % 200 === 0 && !await pause()) return;
      switch (op) {
        case "q": stack.push(now); ctx.save(); break;
        case "Q": { const last = stack.pop(); if (last) { now = last; ctx.restore(); } break; }
        case "cm": { const m = six(); now = { ...now, ctm: times(m, now.ctm) }; ctx.transform(...m); break; }
        case "w": now = { ...now, line: Math.abs(number(0)) }; break;
        case "J": ctx.lineCap = (["butt", "round", "square"] as const)[number(0)] ?? "butt"; break;
        case "j": ctx.lineJoin = (["miter", "round", "bevel"] as const)[number(0)] ?? "miter"; break;
        case "d": { const dash = args[0]; ctx.setLineDash(Array.isArray(dash) ? dash.filter((v): v is number => typeof v === "number" && v >= 0) : []); break; }
        case "gs": {
          const more = dictOf(l, doc, list("ExtGState")?.get(N(nameIn(args[0]) ?? ""))), font = arrayOf(l, doc, more?.get(N("Font")));
          now = { ...now, fillAlpha: numberOf(l, doc, more?.get(N("ca"))) ?? now.fillAlpha, strokeAlpha: numberOf(l, doc, more?.get(N("CA"))) ?? now.strokeAlpha, line: numberOf(l, doc, more?.get(N("LW"))) ?? now.line, size: font ? numberOf(l, doc, font.get(1)) ?? now.size : now.size };
          const blend = nameOf(l, doc, more?.get(N("BM")));
          if (blend) ctx.globalCompositeOperation = blend === "Multiply" || blend === "Darken" ? "multiply" : "source-over";
          break;
        }
        case "m": path(); at = [number(0), number(1)]; ctx.moveTo(...at); break;
        case "l": path(); at = [number(0), number(1)]; ctx.lineTo(...at); break;
        case "c": path(); at = [number(4), number(5)]; ctx.bezierCurveTo(number(0), number(1), number(2), number(3), ...at); break;
        case "v": path(); ctx.bezierCurveTo(...at, number(0), number(1), number(2), number(3)); at = [number(2), number(3)]; break;
        case "y": path(); at = [number(2), number(3)]; ctx.bezierCurveTo(number(0), number(1), ...at, ...at); break;
        case "h": path(); ctx.closePath(); break;
        case "re": path(); ctx.rect(number(0), number(1), number(2), number(3)); at = [number(0), number(1)]; break;
        case "S": stroke(); done(); break;
        case "s": path(); ctx.closePath(); stroke(); done(); break;
        case "f": case "F": fill("nonzero"); done(); break;
        case "f*": fill("evenodd"); done(); break;
        case "B": fill("nonzero"); stroke(); done(); break;
        case "B*": fill("evenodd"); stroke(); done(); break;
        case "b": path(); ctx.closePath(); fill("nonzero"); stroke(); done(); break;
        case "b*": path(); ctx.closePath(); fill("evenodd"); stroke(); done(); break;
        case "n": done(); break;
        case "W": clip = "nonzero"; break;
        case "W*": clip = "evenodd"; break;
        case "g": colour("fill", SPACES.gray, [number(0)]); break;
        case "G": colour("stroke", SPACES.gray, [number(0)]); break;
        case "rg": colour("fill", SPACES.rgb, [number(0), number(1), number(2)]); break;
        case "RG": colour("stroke", SPACES.rgb, [number(0), number(1), number(2)]); break;
        case "k": colour("fill", SPACES.rgb, cmyk(number(0), number(1), number(2), number(3)).map((v) => v / 255)); break;
        case "K": colour("stroke", SPACES.rgb, cmyk(number(0), number(1), number(2), number(3)).map((v) => v / 255)); break;
        case "cs": case "CS": { const space = spaceOf(l, doc, N(nameIn(args[0]) ?? "DeviceGray"), list("ColorSpace")); colour(op === "cs" ? "fill" : "stroke", space, space.start); break; }
        case "sc": case "scn": paint("fill"); break;
        case "SC": case "SCN": paint("stroke"); break;
        case "sh": {
          const rgb = shade(dictOf(l, doc, list("Shading")?.get(N(nameIn(args[0]) ?? ""))));
          if (rgb) { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = now.fillAlpha; ctx.fillStyle = css(rgb); ctx.fillRect(0, 0, seen.w * k, seen.h * k); ctx.restore(); }
          break;
        }
        case "BT": text = row = ONE; break;
        case "Tf": {
          const held = list("Font")?.get(N(nameIn(args[0]) ?? ""));
          let font = held && fonts.get(held);
          if (held && !font) { font = readFont(l, doc, held); fonts.set(held, font); }
          now = { ...now, font, size: number(1) };
          break;
        }
        case "Tc": now = { ...now, gap: number(0) }; break;
        case "Tw": now = { ...now, wordGap: number(0) }; break;
        case "Tz": now = { ...now, wide: number(0) }; break;
        case "TL": now = { ...now, lead: number(0) }; break;
        case "Ts": now = { ...now, rise: number(0) }; break;
        case "Tr": now = { ...now, mode: number(0) }; break;
        case "Td": nextRow(number(0), number(1)); break;
        case "TD": now = { ...now, lead: -number(1) }; nextRow(number(0), number(1)); break;
        case "Tm": text = row = six(); break;
        case "T*": nextRow(0, -now.lead); break;
        case "Tj": if (isBytes(args[0])) show(args[0]); break;
        case "'": nextRow(0, -now.lead); if (isBytes(args[0])) show(args[0]); break;
        case "\"": now = { ...now, wordGap: number(0), gap: number(1) }; nextRow(0, -now.lead); if (isBytes(args[2])) show(args[2]); break;
        case "TJ":
          for (const one of Array.isArray(args[0]) ? args[0] : []) {
            if (isBytes(one)) show(one);
            else if (typeof one === "number") text = times([1, 0, 0, 1, -one / 1000 * now.size * now.wide / 100, 0], text);
          }
          break;
        case "BI": await inline(read.inline()); break;
        case "Do": {
          const value = list("XObject")?.get(N(nameIn(args[0]) ?? "")), stream = streamOf(l, doc, value), kind = nameOf(l, doc, stream?.dict.get(N("Subtype")));
          if (kind === "Image") await picture(value);
          else if (kind === "Form") await form(value, now, resources, deep);
          if (!await pause()) return;
          break;
        }
        default:
      }
      args.length = 0;
    }
    for (const _ of stack) ctx.restore();
  };
  const form = async (value: PDFObject | undefined, state: State, resources: PDFDict | undefined, deep: number, onto = ONE) => {
    const stream = streamOf(l, doc, value);
    if (deep > 10 || !(stream instanceof l.PDFRawStream)) return;
    const m = times(matrixOf(numbersOf(l, doc, stream.dict.get(N("Matrix")))), onto), [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = numbersOf(l, doc, stream.dict.get(N("BBox")));
    ctx.save();
    ctx.transform(...m);
    if (x1 !== x0 && y1 !== y0) { ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip(); }
    try { await run(l.decodePDFRawStream(stream).decode(), dictOf(l, doc, stream.dict.get(N("Resources"))) ?? resources, { ...state, ctm: times(m, state.ctm) }, deep + 1); } catch { partial = true; }
    ctx.restore();
  };

  const fresh: State = { ctm: base, fill: css([0, 0, 0]), stroke: css([0, 0, 0]), fillRgb: [0, 0, 0], fillSpace: SPACES.gray, strokeSpace: SPACES.gray, fillAlpha: 1, strokeAlpha: 1, line: 1, font: undefined, size: 0, gap: 0, wordGap: 0, wide: 100, lead: 0, rise: 0, mode: 0 };
  ctx.save();
  ctx.setTransform(...base);
  const value = leaf.dict.get(N("Contents")), several = arrayOf(l, doc, value), pieces: Uint8Array[] = [];
  let size = 0;
  for (const one of several ? several.asArray() : value ? [value] : []) {
    const stream = streamOf(l, doc, one);
    if (!(stream instanceof l.PDFRawStream) || size > MOST_BYTES) { partial = true; continue; }
    // A page's text may break off in one part and go on in the next, but never inside a word.
    try { const piece = l.decodePDFRawStream(stream).decode(); pieces.push(piece, Uint8Array.of(10)); size += piece.length + 1; } catch { partial = true; }
    if (!await pause()) return { words, partial: true };
  }
  const whole = new Uint8Array(size);
  let filled = 0;
  for (const piece of pieces) { whole.set(piece, filled); filled += piece.length; }
  const own = dictOf(l, doc, leaf.get("Resources"));
  await run(whole, own, fresh, 0);
  ctx.restore();

  // What stands on top of the page: filled-in fields, stamps, marks.
  for (const one of arrayOf(l, doc, leaf.dict.get(N("Annots")))?.asArray() ?? []) {
    if (!watch.go()) break;
    const annot = dictOf(l, doc, one), flags = numberOf(l, doc, annot?.get(N("F"))) ?? 0, kind = nameOf(l, doc, annot?.get(N("Subtype")));
    if (!annot || flags & 0x22 || kind === "Popup" || kind === "Link") continue;
    const looks = dictOf(l, doc, annot.get(N("AP"))), state = nameOf(l, doc, annot.get(N("AS"))), held = looks?.get(N("N"));
    const look = streamOf(l, doc, held) ? held : state === undefined ? undefined : dictOf(l, doc, held)?.get(N(state)), stream = streamOf(l, doc, look);
    const [a = 0, b = 0, c = 0, d = 0] = numbersOf(l, doc, annot.get(N("Rect"))), [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = numbersOf(l, doc, stream?.dict.get(N("BBox")));
    if (!stream || x1 === x0 || y1 === y0) continue;
    // The drawing's own box, as its matrix turns it, is laid over the place it has on the page.
    const m = matrixOf(numbersOf(l, doc, stream.dict.get(N("Matrix")))), corners = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([px = 0, py = 0]) => [px * m[0] + py * m[2] + m[4], px * m[1] + py * m[3] + m[5]] as const);
    const left = Math.min(...corners.map((p) => p[0])), low = Math.min(...corners.map((p) => p[1])), sx = Math.abs(c - a) / (Math.max(...corners.map((p) => p[0])) - left), sy = Math.abs(d - b) / (Math.max(...corners.map((p) => p[1])) - low);
    const onto: Matrix = [sx, 0, 0, sy, Math.min(a, c) - left * sx, Math.min(b, d) - low * sy];
    if (!onto.every(Number.isFinite)) continue;
    ctx.save();
    ctx.setTransform(...base);
    if (kind === "Highlight") ctx.globalCompositeOperation = "multiply";
    await form(look, fresh, own, 1, onto);
    ctx.restore();
  }
  return { words: words.replace(/\s+/g, " ").trim(), partial, ...(unseen > seen.w * seen.h * k * k * .5 ? { blank: true as const } : {}) };
}
