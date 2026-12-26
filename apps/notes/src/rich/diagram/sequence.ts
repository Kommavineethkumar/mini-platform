// Who says what to whom, in order (Mermaid's "sequenceDiagram"): a column for each one, and a row for each message. Pure.
import { CannotDraw, el, type El } from "../el";
import { unread, type Row } from "./flow";
import { FONT, LINE, head, headRoom, linesOf, path, plainOf, pt, rect, sheet, wide, widest, words, type Drawing, type Head } from "./shapes";

type Part = { k: "say"; from: string; to: string; text: string; start: Head; end: Head; dotted: boolean } | { k: "note"; over: string[]; side: "over" | "left" | "right"; text: string } | { k: "open"; name: string; text: string } | { k: "else"; text: string } | { k: "close" };
const ARROW = /^(.+?)\s*(<<-->>|<<->>|-->>|->>|--x|-x|--\)|-\)|-->|->)\s*([+-])?\s*([^:]+?)\s*(?::\s*(.*))?$/;
const NAMES: Record<string, string> = { loop: "Repeat", alt: "If", opt: "If wanted", par: "At the same time", critical: "Must", break: "Stop" };
const MOST = 200;

export function drawSequence(rows: readonly Row[]): Drawing {
  const who = new Map<string, { name: string; person: boolean }>(), parts: Part[] = [], add = (id: string) => { const k = id.trim(); if (!who.has(k)) who.set(k, { name: k, person: false }); return k; };
  let numbered = false, open = 0, title = "", boxes = 0;
  for (const r of rows.slice(1)) {
    const s = r.s.replace(/;$/, "");
    const person = /^(?:create\s+)?(participant|actor)\s+(.+?)(?:\s+as\s+(.+))?$/.exec(s);
    if (person) { const id = person[2]?.trim() ?? ""; who.set(id, { name: person[3] ?? id, person: person[1] === "actor" }); continue; }
    if (/^autonumber\b/.test(s)) { numbered = true; continue; }
    if (/^(?:activate|deactivate|destroy|link|links|accTitle|accDescr)\b/.test(s)) continue;
    const t = /^title\s*:?\s*(.+)$/.exec(s);
    if (t) { title = plainOf(t[1] ?? ""); continue; }
    if (/^box\b/.test(s)) { boxes++; continue; }
    const note = /^note\s+(over|left of|right of)\s+([^:]+):\s*(.*)$/i.exec(s);
    if (note) { parts.push({ k: "note", side: note[1]?.toLowerCase().startsWith("left") ? "left" : note[1]?.toLowerCase().startsWith("right") ? "right" : "over", over: (note[2] ?? "").split(",").map(add), text: note[3] ?? "" }); continue; }
    const frame = /^(loop|alt|opt|par|critical|break|rect)\b\s*(.*)$/.exec(s);
    if (frame) { open++; parts.push({ k: "open", name: frame[1] ?? "", text: frame[1] === "rect" ? "" : plainOf(frame[2] ?? "") }); continue; }
    const other = /^(?:else|and|option)\b\s*(.*)$/.exec(s);
    if (other) { if (!open) unread(r); parts.push({ k: "else", text: plainOf(other[1] ?? "") }); continue; }
    if (s === "end") { if (open) { open--; parts.push({ k: "close" }); } else if (boxes) boxes--; else unread(r); continue; }
    const m = ARROW.exec(s) ?? unread(r), a = m[2] ?? "";
    const end: Head = a.endsWith("x") ? "cross" : a.endsWith(")") ? "open" : a.endsWith(">>") ? "arrow" : "none";
    parts.push({ k: "say", from: add(m[1] ?? ""), to: add(m[4] ?? ""), text: m[5] ?? "", start: a.startsWith("<<") ? "arrow" : "none", end, dotted: a.includes("--") });
  }
  if (open) throw new CannotDraw("One of its frames has no “end”.");
  if (!who.size) throw new CannotDraw("Nobody is in it yet.");
  if (parts.length > MOST || who.size > 24) throw new CannotDraw(`It is too long to draw. Notes draws up to ${MOST} messages between 24 names.`);

  // ---- columns: as far apart as the words between them need
  const ids = [...who.keys()], col = new Map(ids.map((id, i) => [id, i])), names = ids.map((id) => linesOf(who.get(id)?.name ?? id, 130)), half = names.map((l) => Math.max(38, widest(l) / 2 + 14)), x: number[] = [];
  const room = ids.map((_, i) => (i ? (half[i - 1] ?? 0) + (half[i] ?? 0) + 24 : half[0] ?? 0)), said = parts.map((p) => ("text" in p ? linesOf(p.text, 220) : []));
  let extraRight = 0, extraLeft = 0;
  parts.forEach((p, k) => {
    if (p.k !== "say" && p.k !== "note") return;
    const w = widest(said[k] ?? [], FONT - 1) + 26 + (numbered && p.k === "say" ? 20 : 0), on = p.k === "say" ? [col.get(p.from) ?? 0, col.get(p.to) ?? 0] : p.over.map((o) => col.get(o) ?? 0), a = Math.min(...on), b = Math.max(...on);
    if (p.k === "note" && p.side === "left") { if (a) room[a] = Math.max(room[a] ?? 0, w + 24); else extraLeft = Math.max(extraLeft, w + 12 - (half[0] ?? 0)); return; }
    if (a === b) { const need = p.k === "note" && p.side === "over" ? w / 2 + 8 : w + 34; if (b + 1 < ids.length) room[b + 1] = Math.max(room[b + 1] ?? 0, need + (p.k === "note" && p.side === "over" ? 30 : 8)); else extraRight = Math.max(extraRight, need - (half[b] ?? 0)); if (p.k === "note" && p.side === "over") { if (a) room[a] = Math.max(room[a] ?? 0, need + 30); else extraLeft = Math.max(extraLeft, need - (half[0] ?? 0)); } return; }
    const more = w - room.slice(a + 1, b + 1).reduce((s, v) => s + v, 0);
    if (more > 0) for (let i = a + 1; i <= b; i++) room[i] = (room[i] ?? 0) + more / (b - a);
  });
  const deepest = parts.reduce((s, p) => { s.now += p.k === "open" ? 1 : p.k === "close" ? -1 : 0; s.most = Math.max(s.most, s.now); return s; }, { now: 0, most: 0 }).most, inset = 8, edge = deepest * inset + 2;
  ids.forEach((_, i) => { x[i] = (i ? x[i - 1] ?? 0 : edge + extraLeft) + (room[i] ?? 0); });
  const width = (x.at(-1) ?? 0) + (half.at(-1) ?? 0) + extraRight + edge, tall = Math.max(...names.map((l) => l.length)) * LINE + 18;

  // ---- rows
  const under: El[] = [], out: El[] = [], says: string[] = [], frames: { y: number; name: string; text: string; cuts: { y: number; text: string }[] }[] = [];
  let y = title ? 30 : 0, count = 0;
  if (title) { out.push(words([title], width / 2, 12, { "font-weight": 600, class: "dg-title" })); says.push(`${title}.`); }
  const top = y;
  y += tall + 14;
  const nameOf = (id: string) => plainOf(who.get(id)?.name ?? id);
  parts.forEach((p, k) => {
    const lines = said[k] ?? [], high = Math.max(1, lines.length) * LINE;
    if (p.k === "open") { frames.push({ y, name: p.name, text: p.text, cuts: [] }); y += p.name === "rect" ? 8 : 34; if (p.name !== "rect") says.push(`${NAMES[p.name] ?? p.name}${p.text ? ` ${p.text}` : ""}:`); return; }
    if (p.k === "else") { frames.at(-1)?.cuts.push({ y, text: p.text }); y += 32; says.push(`Otherwise${p.text ? ` ${p.text}` : ""}:`); return; }
    if (p.k === "close") {
      const f = frames.pop();
      if (!f) return;
      const in0 = frames.length * inset + 1, w = width - 2 * in0;
      under.push(rect(in0, f.y, w, y - f.y, { rx: 7, class: "dg-frame", fill: "currentColor", "fill-opacity": 0.025, "stroke-opacity": 0.35 }));
      if (f.name !== "rect") { const tag = NAMES[f.name] ?? f.name; out.push(words([tag], in0 + 10 + wide(tag, FONT - 1) / 2, f.y + 14, { "font-size": FONT - 1, "font-weight": 600, class: "dg-title" }), ...(f.text ? [words([f.text], in0 + 20 + wide(tag, FONT - 1) + wide(f.text, FONT - 1) / 2, f.y + 14, { "font-size": FONT - 1, class: "dg-said" })] : [])); }
      for (const c of f.cuts) { under.push(path(`M${pt(in0, c.y)}H${in0 + w}`, { class: "dg-frame", "stroke-dasharray": "4 4", "stroke-opacity": 0.35 })); const t = c.text || "Otherwise"; out.push(words([t], in0 + 10 + wide(t, FONT - 1) / 2, c.y + 14, { "font-size": FONT - 1, class: "dg-said" })); }
      y += 14;
      return;
    }
    if (p.k === "note") {
      const on = p.over.map((o) => x[col.get(o) ?? 0] ?? 0), w = Math.max(widest(lines, FONT - 1) + 20, p.over.length > 1 ? Math.max(...on) - Math.min(...on) + 40 : 60), mid = (Math.min(...on) + Math.max(...on)) / 2, cx = p.side === "left" ? mid - w / 2 - 10 : p.side === "right" ? mid + w / 2 + 10 : mid;
      out.push(rect(cx - w / 2, y, w, high + 10, { rx: 5, class: "dg-note", fill: "currentColor", "fill-opacity": 0.09, "stroke-opacity": 0.3 }), words(lines, cx, y + high / 2 + 5, { "font-size": FONT - 1, class: "dg-words" }));
      says.push(`Note at ${p.over.map(nameOf).join(", ")}: ${plainOf(p.text)}.`);
      y += high + 24;
      return;
    }
    const a = x[col.get(p.from) ?? 0] ?? 0, b = x[col.get(p.to) ?? 0] ?? 0, text = lines.some(Boolean) ? lines : [], no = numbered ? `${++count}. ` : "", shown = text.length ? [`${no}${text[0]}`, ...text.slice(1)] : no ? [no.trim()] : [], look = { class: "dg-line", ...(p.dotted ? { "stroke-dasharray": "3 3.5" } : {}) }, ink = { "font-size": FONT - 1, class: "dg-said" };
    if (a === b) {
      const w = widest(shown, FONT - 1), h = Math.max(26, shown.length * LINE);
      out.push(path(`M${pt(a, y + 2)}H${a + 20}Q${pt(a + 27, y + 2)} ${pt(a + 27, y + 9)}V${y + h - 5}Q${pt(a + 27, y + h + 2)} ${pt(a + 20, y + h + 2)}H${a + headRoom(p.end)}`, look), ...head(p.end, a, y + h + 2, -1, 0), ...(shown.length ? [words(shown, a + 34 + w / 2, y + h / 2 + 2, ink)] : []));
      y += h + 18;
    } else {
      const s = Math.sign(b - a), h = shown.length * LINE, at = y + h + 3;
      if (shown.length) out.push(words(shown, (a + b) / 2, y + h / 2 - 1, ink));
      out.push(path(`M${pt(a + s * headRoom(p.start), at)}H${b - s * headRoom(p.end)}`, look), ...head(p.start, a, at, -s, 0), ...head(p.end, b, at, s, 0));
      y = at + 17;
    }
    says.push(`${nameOf(p.from)} → ${nameOf(p.to)}${p.text ? `: ${plainOf(p.text)}` : ""}.`);
  });
  const columns = ids.map((id, i) => el("g", { class: "dg-step" }, rect((x[i] ?? 0) - (half[i] ?? 0), top, 2 * (half[i] ?? 0), tall, { rx: who.get(id)?.person ? tall / 2 : 5, class: "dg-box", fill: "currentColor", "fill-opacity": 0.05 }), words(names[i] ?? [], x[i] ?? 0, top + tall / 2, { class: "dg-words" })));
  const threads = ids.map((_, i) => path(`M${pt(x[i] ?? 0, top + tall)}V${y + 2}`, { class: "dg-thread", "stroke-opacity": 0.3 }));
  return sheet("Order of messages", says, width + 4, y + 8, [el("g", { transform: "translate(2 3)" }, ...under, ...threads, ...columns, ...out)]);
}
