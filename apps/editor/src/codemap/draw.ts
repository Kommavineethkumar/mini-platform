// From what was read to a drawing: cards, frames for folders, and arrows from who uses to what is used. Pure.
import { layers, reading, type Item } from "./layers";
import { type Arrow, type Card, type CodeFile, type Drawing, type Frame, type Gathered, MAX_CARDS, type Tint, dirOf, many, nameOf } from "./model";

export const CARD_H = 54, OUTSIDE_H = 26;
const RING_WHOLE = 5, MIN_W = 148, MAX_W = 212, PAD = 20, GAP_X = 28, GAP_Y = 42, FRAME_X = 44, FRAME_Y = 64, LEAD = 24, OUT_GAP = 14;
/** One after another for each folder. Red is kept for circles. */
export const TINTS: readonly Tint[] = ["progress", "ok", "private", "neutral", "accent"];

/** "slotsFor, freeSlots, GAP and 4 more": as many names as there is room for, three at most. */
export function said(names: readonly string[], fits: (words: string) => boolean = () => true): string {
  for (let n = Math.min(3, names.length); n > 1; n--) { const words = names.length > n ? `${names.slice(0, n).join(", ")} and ${names.length - n} more` : names.join(", "); if (fits(words)) return words; }
  return names.length > 1 ? `${names[0]} and ${names.length - 1} more` : names[0] ?? "";
}
/** "express, 2 more". */
export const saidOutside = (names: readonly string[]): string => (names.length < 2 ? names.join("") : `${names[0]}, ${names.length - 1} more`);

/** The groups of files that use each other round and round (Tarjan), each of two or more. */
export function circles(n: number, edges: readonly (readonly [number, number])[]): number[][] {
  const out = Array.from({ length: n }, () => [] as number[]), num: number[] = [], low: number[] = [], stack: number[] = [], on = new Set<number>(), found: number[][] = [];
  for (const [a, b] of edges) if (a !== b) out[a]?.push(b);
  let count = 0;
  const open = (v: number) => { num[v] = low[v] = count++; stack.push(v); on.add(v); };
  for (let s = 0; s < n; s++) {
    if (num[s] !== undefined) continue;
    const walk: [number, number][] = [[s, 0]];
    open(s);
    for (let top = walk.at(-1); top; top = walk.at(-1)) {
      const [v, i] = top, u = out[v]?.[i];
      if (u !== undefined) { top[1]++; if (num[u] === undefined) { open(u); walk.push([u, 0]); } else if (on.has(u)) low[v] = Math.min(low[v] ?? 0, num[u] ?? 0); continue; }
      walk.pop();
      const back = walk.at(-1)?.[0];
      if (back !== undefined) low[back] = Math.min(low[back] ?? 0, low[v] ?? 0);
      if (low[v] === num[v]) { const group: number[] = []; for (let x = stack.pop(); x !== undefined; x = stack.pop()) { on.delete(x); group.push(x); if (x === v) break; } if (group.length > 1) found.push(group.sort((a, b) => a - b)); }
    }
  }
  return found;
}

interface Part { as: "file" | "folder"; path: string; title: string; sub: string; group: string; uses: Set<string>; outside: string[]; main?: boolean }

/** A card for each folder instead of each file, going up until they are few enough. `keep` stays a file of its own. */
function byFolder(files: readonly CodeFile[], keep: string | null, base: string, short: (names: readonly string[]) => string): Part[] {
  const deep = Math.max(1, ...files.map((f) => f.path.split("/").length - 1)), at = (path: string, most: number): string => (path === keep ? path : dirOf(path).split("/").slice(0, most).join("/"));
  let most = deep;
  while (most > 1 && new Set(files.map((f) => at(f.path, most))).size > MAX_CARDS) most--;
  const parts = new Map<string, Part & { count: number }>();
  for (const f of files) {
    const path = at(f.path, most), own = path === keep;
    let p = parts.get(path);
    if (!p) {
      p = { as: own ? "file" : "folder", path, title: own ? nameOf(path) : shortFolder(path, base), sub: own ? short(f.names) : "", group: "", uses: new Set(), outside: [], count: 0, ...(own ? { main: true } : {}) };
      parts.set(path, p);
    }
    p.count++;
    for (const u of f.uses) { const to = at(u, most); if (to !== path) p.uses.add(to); }
  }
  // Folders with the most files first, when even the top ones are too many.
  return [...parts.values()].sort((a, b) => Number(!!b.main) - Number(!!a.main) || b.count - a.count).slice(0, MAX_CARDS).sort((a, b) => (a.path < b.path ? -1 : 1)).map(({ count, ...p }) => ({ ...p, sub: p.sub || (p.as === "folder" ? many(count, "file") : "") }));
}

const shortFolder = (dir: string, base: string): string => (dir === base ? (nameOf(dir) || "Top folder") : base && dir.startsWith(`${base}/`) ? `${nameOf(base)}/${dir.slice(base.length + 1)}` : dir || "Top folder");
/** Roughly how wide words are at a size, where nothing can measure them. */
export const roughly = (text: string, px: number, bold = false): number => { let w = 0; for (const c of text) w += /[ilj.,'|!()[\]{}/]/.test(c) ? 0.3 : /[mwMW@]/.test(c) ? 0.86 : /[A-Z]/.test(c) ? 0.66 : 0.54; return w * px * (bold ? 1.05 : 1); };
export type Measure = (text: string, px: number, bold?: boolean) => number;

/** The title of the map: what the sheet and the canvas both call it. */
export function titleOf({ ask, files }: Gathered): string {
  if (ask.kind === "file") return `${nameOf(ask.path)}, what it uses and what uses it`;
  return files.length === 1 ? `The one file in ${nameOf(ask.path) || "this folder"}` : `The ${files.length.toLocaleString("en-US")} files in ${nameOf(ask.path) || "this folder"}, and how they lean on each other`;
}

export function drawMap(got: Gathered, measure: Measure = roughly): Drawing {
  const { ask, files } = got, grouped = files.length > MAX_CARDS, title = titleOf(got), base = ask.kind === "folder" ? ask.path : "";
  const short = (names: readonly string[]): string => said(names, (words) => measure(words, 12) <= MAX_W - 28);
  const parts: Part[] = grouped ? byFolder(files, ask.kind === "file" ? ask.path : null, base, short)
    : files.map((f) => ({ as: "file", path: f.path, title: nameOf(f.path), sub: short(f.names), group: dirOf(f.path), uses: new Set(f.uses), outside: f.outside, ...(ask.kind === "file" && f.path === ask.path ? { main: true } : {}) }));
  const where = new Map(parts.map((p, i) => [p.path, i])), pairs = parts.flatMap((p, a) => [...p.uses].flatMap((u): [number, number][] => { const b = where.get(u); return b === undefined || b === a ? [] : [[a, b]]; }));
  const rings = circles(parts.length, pairs), ring = new Map(rings.flatMap((g, i) => g.map((v): [number, number] => [v, i])));
  // Two that use each other share one line with a head at both ends.
  const have = new Set(pairs.map(([a, b]) => `${a} ${b}`)), lines = pairs.filter(([a, b]) => a < b || !have.has(`${b} ${a}`));

  const folders = grouped ? [] : [...new Set(parts.map((p) => p.group))].sort(), framed = folders.length > 0;
  const tintOf = (g: string): Tint => TINTS[Math.max(0, folders.indexOf(g)) % TINTS.length] ?? "neutral";
  const widest = Math.max(MIN_W, ...parts.map((p) => Math.max(measure(p.title, 14, true), measure(p.sub, 12)) + 28)), cardW = Math.round(Math.min(MAX_W, widest) / 2) * 2;

  // The cards of each folder, then the packages its files use from outside.
  const cards: Card[] = parts.map((p) => ({ as: p.as, path: p.path, title: p.title, sub: p.sub, tint: grouped ? (p.main ? "accent" : "neutral") : tintOf(p.group), frame: framed ? folders.indexOf(p.group) : -1, x: 0, y: 0, w: cardW, h: CARD_H, ...(p.main ? { main: true } : {}) }));
  const inFrame = (framed ? folders : [""]).map((_, f) => cards.flatMap((c, i) => (framed && c.frame !== f ? [] : [i])));
  const outside = framed ? folders.map((g) => [...new Set(parts.filter((p) => p.group === g).flatMap((p) => p.outside))].sort((a, b) => parts.filter((p) => p.outside.includes(b)).length - parts.filter((p) => p.outside.includes(a)).length || (a < b ? -1 : 1))) : [];

  const cross = lines.flatMap(([a, b], i) => ((cards[a]?.frame ?? -1) !== (cards[b]?.frame ?? -1) ? [i] : [])), frameOf = (v: number) => Math.max(0, cards[v]?.frame ?? 0);
  // Which of two folders is above: by the lines between them all. Lines from one folder to the same card run as one between the two.
  const links = cross.map((i): [number, number] => { const [a, b] = lines[i] ?? [0, 0]; return [frameOf(a), frameOf(b)]; }), run = cross.map((i) => { const [a, b] = lines[i] ?? [0, 0]; return `${frameOf(a)} ${b}`; }), runs = [...new Set(run)], runLinks = runs.map((r) => links[run.indexOf(r)] ?? [0, 0] as [number, number]), inOrder = reading(inFrame.length, links), order = new Map(inOrder.map((f, i) => [f, i])), above = (a: number, b: number) => (order.get(a) ?? 0) < (order.get(b) ?? 0);
  type Laid = { /** Where the card of packages stands, clear of the lines that leave below. */ outX: number; outW: number; w: number; h: number; at: Map<number, { x: number; y: number }>; via: Map<number, [number, number][]>; ways: Map<number, { x: number; in: [number, number][] }>; up: Set<number> };
  const layFrame = (f: number, ahead: ((line: number) => number) | null): Laid => {
    const own = inFrame[f] ?? [], slot = new Map(own.map((v, i) => [v, i])), items: Item[] = own.map((v) => ({ w: cardW, h: cards[v]?.h ?? CARD_H })), edges: [number, number][] = [], ids: { line: number; port?: number }[] = [], gates = new Map<string, number>();
    lines.forEach(([a, b], i) => {
      const sa = slot.get(a), sb = slot.get(b);
      if (sa === undefined && sb === undefined) return;
      if (sa !== undefined && sb !== undefined) { edges.push([sa, sb]); ids.push({ line: i }); return; }
      const side = above(f, frameOf(sa === undefined ? a : b)) ? "bottom" : "top", key = `${side} ${b}`;
      let port = gates.get(key);
      if (port === undefined) { port = items.length; gates.set(key, port); items.push({ w: 0, h: 0, port: side, ...(ahead ? { key: ahead(i) } : {}) }); }
      edges.push(sa !== undefined ? [sa, port] : [port, sb ?? 0]); ids.push({ line: i, port });
    });
    const room = Math.max(own.length > 6 ? 4 : 3, Math.ceil(Math.sqrt(1.5 * own.length))), got = layers(items, edges, { gapX: GAP_X, gapY: GAP_Y, maxW: room * (cardW + GAP_X) });
    const names = outside[f] ?? [], outW = names.length ? Math.round(Math.min(MAX_W, measure(saidOutside(names), 12) + 44)) : 0;
    let outX = 0;
    if (outW) for (const x of items.flatMap((it, i) => (it.port === "bottom" ? [got.at[i]?.x ?? 0] : [])).sort((a, b) => a - b)) if (x > outX - 10 && x < outX + outW + 10) outX = x + 12;
    const out: Laid = { outX, outW, w: Math.max(got.w, outX + outW), h: got.h, at: new Map(own.map((v, i) => [v, got.at[i] ?? { x: 0, y: 0 }])), via: new Map(), ways: new Map(), up: new Set() };
    ids.forEach(({ line, port }, e) => { const via = got.via[e] ?? []; if (port === undefined) { out.via.set(line, via); if (got.up[e]) out.up.add(line); } else out.ways.set(line, { x: got.at[port]?.x ?? 0, in: via }); });
    return out;
  };
  const head = (f: number) => ((outside[f]?.length ?? 0) > 0 ? OUTSIDE_H + OUT_GAP : 0);
  const layAll = (laid: readonly Laid[]) => {
    const items = laid.map((l) => ({ w: l.w + PAD * 2, h: l.h + PAD * 2 })), area = items.reduce((s, i, f) => s + (i.w + FRAME_X) * (i.h + head(f) + FRAME_Y), 0);
    return layers(items.map((i, f) => ({ ...i, h: i.h + head(f) })), runLinks, { gapX: FRAME_X, gapY: FRAME_Y, maxW: Math.max(...items.map((i) => i.w), Math.sqrt(area * 1.7)), lead: LEAD }, inOrder);
  };
  let laid = inFrame.map((_, f) => layFrame(f, null)), all = layAll(laid);
  // Again with the ways in and out in the order of where they lead, so lines don't cross between two folders.
  if (cross.length) for (let turn = 0; turn < 2; turn++) {
    const was = laid, had = all;
    const ends = (f: number) => (line: number): number => { const [a, b] = lines[line] ?? [0, 0], v = frameOf(a) === f ? b : a, o = frameOf(v), x = had.via[runs.indexOf(run[cross.indexOf(line)] ?? "")], near = x?.length ? (frameOf(a) === f ? x[0] : x.at(-1)) : undefined; return near ? near[0] : (had.at[o]?.x ?? 0) + PAD + (was[o]?.at.get(v)?.x ?? 0) + cardW / 2; };
    laid = inFrame.map((_, f) => layFrame(f, ends(f)));
    all = layAll(laid);
  }

  const pad = framed ? PAD : 0, origin = (f: number) => ({ x: (all.at[f]?.x ?? 0) + pad, y: (all.at[f]?.y ?? 0) + pad }), frames: Frame[] = [];
  laid.forEach((l, f) => {
    const o = origin(f);
    for (const [v, p] of l.at) { const c = cards[v]; if (c) { c.x = o.x + p.x; c.y = o.y + p.y; } }
    if (!framed) return;
    const g = folders[f] ?? "", names = outside[f] ?? [], w = l.w + PAD * 2;
    frames.push({ path: g, title: shortFolder(g, base), tint: tintOf(g), x: o.x - PAD, y: o.y - PAD, w, h: l.h + PAD * 2 + head(f) });
    if (names.length) cards.push({ as: "outside", path: "", title: saidOutside(names), sub: "", tint: "neutral", frame: f, x: o.x + l.outX, y: o.y + l.h + OUT_GAP, w: l.outW, h: OUTSIDE_H });
  });
  const arrows = lines.map(([a, b], i): Arrow => {
    const fa = frameOf(a), fb = frameOf(b), both = have.has(`${b} ${a}`), k = cross.indexOf(i), move = (pts: readonly [number, number][], f: number) => pts.map(([x, y]): [number, number] => [x + origin(f).x, y + origin(f).y]);
    // Every line of a small circle is part of it. Of a large one only those that lead back, or half the map would be red.
    const same = ring.get(a), circle = !grouped && same !== undefined && same === ring.get(b) && (both || (rings[same]?.length ?? 0) <= RING_WHOLE || (k < 0 ? !!laid[fa]?.up.has(i) : !above(fa, fb)));
    let via: [number, number][];
    if (k < 0) via = move(laid[fa]?.via.get(i) ?? [], fa);
    else {
      const wa = laid[fa]?.ways.get(i), wb = laid[fb]?.ways.get(i), A = all.at[fa] ?? { x: 0, y: 0 }, B = all.at[fb] ?? { x: 0, y: 0 }, d = above(fa, fb), hA = (laid[fa]?.h ?? 0) + PAD * 2 + head(fa), hB = (laid[fb]?.h ?? 0) + PAD * 2 + head(fb);
      const ax = A.x + PAD + (wa?.x ?? 0), bx = B.x + PAD + (wb?.x ?? 0);
      // Out of the one frame at its edge, down the lanes between, in at the edge of the other.
      via = [...move(wa?.in ?? [], fa), [ax, d ? A.y + PAD + (laid[fa]?.h ?? 0) : A.y + PAD], [ax, d ? A.y + hA : A.y - LEAD], ...(all.via[runs.indexOf(run[k] ?? "")] ?? []), [bx, d ? B.y - LEAD : B.y + hB], [bx, d ? B.y + PAD : B.y + PAD + (laid[fb]?.h ?? 0)], ...move(wb?.in ?? [], fb)];
    }
    return { from: a, to: b, ...(circle ? { circle } : {}), ...(both ? { both } : {}), via: thinned(via) };
  });
  const note = [grouped ? `${many(files.length, "file")} are too many for one drawing, so each card is a folder.` : null, got.note].filter(Boolean).join(" ") || null;
  return { title, files: files.length, cards, frames, arrows, circles: grouped ? 0 : rings.length, w: Math.max(all.w, 1), h: Math.max(all.h, 1), byFolder: grouped, note };
}


/** Without points that add nothing: twice the same, or between two others straight above and below. */
export function thinned(via: readonly [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const p of via) {
    const a = out.at(-2), b = out.at(-1);
    if (b && Math.abs(b[0] - p[0]) < 1 && Math.abs(b[1] - p[1]) < 1) continue;
    if (a && b && Math.abs(a[0] - b[0]) < 1 && Math.abs(b[0] - p[0]) < 1) out.pop();
    out.push(p);
  }
  return out;
}
