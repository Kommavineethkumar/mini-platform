// What each layout to start from is made of (starters.ts puts one on the board). Everything here is ours: composed from the board's
// ordinary shapes, with words that say what goes where, short enough to write over. A layout is a list of parts in a space of its
// own; the parts of a frame are placed from its corner.
//
// Adding one: give it an id that never changes (a link and the command menu use it), a plain name, a short line, its group, and other
// words people look for it by. Words have to fit their shape: test/starters.test.ts measures them.
import type { TextSize } from "./textLayout";
import type { BoxKind, Fill, Line, Side } from "./model";
import { layoutTable, makeTable, parseTable, withFill, type StoredTable } from "./table";
import type { TextMarks } from "./wordStyle";

/** One box of a layout, in the layout's own space; `in` names the frame (by its index in the list) it sits inside. */
export interface Part {
  kind: BoxKind; x: number; y: number; w: number; h: number; text?: string; fill?: Fill; stroke?: Fill; in?: number;
  textSize?: TextSize; textMarks?: TextMarks; textAlign?: "left" | "center" | "right"; textPlace?: "top" | "middle" | "bottom"; textFont?: "serif" | "hand" | "mono"; table?: StoredTable; corners?: "soft";
}
/** One connector of a layout, between two boxes by index, leaving and entering by the given sides. */
export interface Link { from: number; to: number; sides: [Side, Side]; text?: string; line?: Line; plain?: boolean }
export interface Sheet { parts: Part[]; links: Link[] }

export const STARTER_GROUPS = [["planning", "Planning"], ["workshops", "Workshops"], ["diagrams", "Diagrams"], ["research", "Research"], ["team", "Team rituals"]] as const;
export type StarterGroup = (typeof STARTER_GROUPS)[number][0];

interface Made { label: string; blurb: string; group: StarterGroup; keywords: readonly string[]; make: () => Sheet }

const STICKY = 160, GAP = 24;
type More = Omit<Partial<Part>, "kind" | "x" | "y" | "w" | "h" | "text">;

/** A sheet to put parts on, one after another; each gives back its place in the list. */
function sheet() {
  const parts: Part[] = [], links: Link[] = [];
  const add = (p: Part): number => parts.push(p) - 1;
  const box = (kind: BoxKind, x: number, y: number, w: number, h: number, text = "", more: More = {}) => add({ kind, x, y, w, h, ...(text ? { text } : {}), ...more });
  return {
    done: (): Sheet => ({ parts, links }), box,
    /** The heading of the whole, and one line under it. What follows starts at 100. */
    title(text: string, sub?: string, w = 560) {
      box("text", 0, 0, w, 44, text, { textSize: "large", textMarks: ["all", "b"] });
      if (sub) box("text", 0, 44, w, 30, sub, { textMarks: ["all", "", "muted"] });
    },
    note: (x: number, y: number, text = "", fill: Fill = "progress", more: More = {}) => box("sticky", x, y, STICKY, STICKY, text, { fill, ...more }),
    frame: (x: number, y: number, w: number, h: number, name: string) => box("frame", x, y, w, h, name),
    /** A box to write in: what it is for in bold, and what to say there under it. */
    lead(x: number, y: number, w: number, h: number, head: string, ask: string, fill: Fill = "neutral", more: More = {}) {
      const text = `${head}\n${ask}`;
      return box("rect", x, y, w, h, text, { fill, stroke: fill, corners: "soft", textAlign: "left", textPlace: "top", textMarks: ["words", text, [0, head.length, "b"], [head.length + 1, text.length, "", "muted"]], ...more });
    },
    /** A table of these rows, its columns this wide. `tall` is the least height of its rows, `fills` colours cells by [row, column]. */
    table(x: number, y: number, widths: readonly number[], rows: readonly (readonly string[])[], o: { side?: boolean; tall?: number; fills?: readonly (readonly [number, number, Fill])[] } = {}) {
      let t = makeTable(rows, { head: true });
      const cols = Object.keys(t.cols), ids = Object.keys(t.rows);
      t = { ...t, ...(o.side ? { side: true } : {}), cols: Object.fromEntries(cols.map((c, i) => [c, { p: t.cols[c]?.p ?? "V", w: widths[i] ?? 140 }])), rows: Object.fromEntries(ids.map((r, i) => [r, { p: t.rows[r]?.p ?? "V", ...(i && o.tall ? { h: o.tall } : {}) }])) } as StoredTable;
      for (const [r, c, fill] of o.fills ?? []) { const read = parseTable(t); if (read) t = withFill(read, { r0: r, c0: c, r1: r, c1: c }, fill); }
      const read = parseTable(t), size = read ? layoutTable(read, 14, false) : { w: 0, h: 0 };
      return add({ kind: "table", x, y, w: size.w, h: size.h, table: t });
    },
    link(from: number, to: number, sides: [Side, Side] = ["right", "left"], text?: string, more: Partial<Link> = {}) { links.push({ from, to, sides, ...(text ? { text } : {}), ...more }); },
  };
}

function brainstorm(): Sheet {
  const s = sheet();
  s.title("Brainstorm", undefined, 3 * STICKY + 2 * GAP);
  for (let i = 0; i < 6; i++) s.note((i % 3) * (STICKY + GAP), 64 + Math.floor(i / 3) * (STICKY + GAP));
  return s.done();
}

function retro(): Sheet {
  const s = sheet(), cols: [string, Fill][] = [["Went well", "ok"], ["To improve", "progress"], ["Next steps", "private"]], w = STICKY + 2 * GAP + 40, h = 2 * STICKY + 3 * GAP;
  const at = cols.map(([name], i) => s.frame(i * (w + 32), 0, w, h, name));
  cols.forEach(([, fill], i) => { for (let r = 0; r < 2; r++) s.note((w - STICKY) / 2, GAP + r * (STICKY + GAP), "", fill, { in: at[i] as number }); });
  return s.done();
}

function flow(): Sheet {
  const s = sheet(), row = 140, gap = 84, mid = 50, at = (i: number) => i * (row + gap);
  const start = s.box("pill", at(0), mid - 28, row, 56, "Start"), first = s.box("rect", at(1), mid - 40, row, 80, "First step"), ask = s.box("diamond", at(2), mid - 56, row, 112, "Decision", { fill: "progress", stroke: "progress" });
  const next = s.box("rect", at(3), mid - 40, row, 80, "Next step"), done = s.box("pill", at(4), mid - 28, row, 56, "Done", { fill: "ok", stroke: "ok" }), other = s.box("rect", at(2), 200, row, 80, "Another way");
  s.link(start, first); s.link(first, ask); s.link(ask, next, undefined, "Yes"); s.link(next, done); s.link(ask, other, ["bottom", "top"], "No"); s.link(other, next, ["right", "bottom"]);
  return s.done();
}

function journey(): Sheet {
  const s = sheet(), stages = ["Discover", "Try", "Buy", "Use"], lanes = ["Doing", "Thinking", "Feeling"], fills: Fill[] = ["accent", "progress", "private"];
  const cell = 140, cellH = 100, laneW = stages.length * (cell + GAP) + GAP, laneH = cellH + 2 * GAP;
  stages.forEach((text, i) => { s.box("text", GAP + i * (cell + GAP), 0, cell, 40, text, { textMarks: ["all", "b"], textAlign: "center" }); });
  const at = lanes.map((name, l) => s.frame(0, 80 + l * (laneH + 32), laneW, laneH, name));
  at.forEach((f, l) => { for (let i = 0; i < stages.length; i++) s.box("sticky", GAP + i * (cell + GAP), GAP, cell, cellH, "", { fill: fills[l] as Fill, in: f }); });
  return s.done();
}

function week(): Sheet {
  const s = sheet();
  s.title("This week", "What has to happen, and when there is time for it");
  s.table(0, 100, [128, 136, 136, 136, 136, 136], [["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday"], ["Must do"], ["Meetings"], ["If there is time"]], { side: true, tall: 104 });
  const f = s.frame(0, 508, 808, 208, "Not this week");
  for (let i = 0; i < 4; i++) s.note(48 + i * 184, GAP, "", "private", { in: f });
  return s.done();
}

function roadmap(): Sheet {
  const s = sheet(), cols: [string, string, Fill][] = [["Now", "What we are making", "ok"], ["Next", "What comes after it", "progress"], ["Later", "What can wait", "private"]], w = 2 * STICKY + 3 * GAP;
  s.title("Roadmap", "What comes first, and what can wait");
  cols.forEach(([name, ask, fill], i) => {
    const f = s.frame(i * (w + 32), 128, w, w, name);
    for (let k = 0; k < 4; k++) s.note(GAP + (k % 2) * (STICKY + GAP), GAP + Math.floor(k / 2) * (STICKY + GAP), k ? "" : ask, fill, { in: f });
  });
  return s.done();
}

function brief(): Sheet {
  const s = sheet();
  s.title("Project brief", "One page that everyone can agree on");
  s.lead(0, 100, 340, 132, "Goal", "What will be different when this is done?", "accent");
  s.lead(364, 100, 340, 132, "Who it is for", "Who has the problem today, and how often?");
  s.lead(0, 256, 340, 132, "What we will do", "The few things this project covers.", "ok");
  s.lead(364, 256, 340, 132, "What we leave out", "What people may expect, and will not get now.", "danger");
  s.lead(0, 412, 704, 104, "How we will know it worked", "A number, a date, or something people say.");
  s.table(0, 540, [376, 164, 164], [["Step", "Who", "By when"], ["First version to try"], ["Ready for everyone"], ["Look back"]], { tall: 44 });
  return s.done();
}

function priorities(): Sheet {
  const s = sheet(), w = 380, h = 300, x = 0;
  s.title("What to do first", "Put each idea where it belongs, then start at the top left");
  const area = (cx: number, cy: number, head: string, ask: string, fill: Fill) => s.lead(x + cx * (w + 12), 132 + cy * (h + 12), w, h, head, ask, "neutral", { stroke: fill });
  s.box("text", x, 96, w, 30, "Little work", { textMarks: ["all", "", "muted"], textAlign: "center" });
  s.box("text", x + w + 12, 96, w, 30, "A lot of work", { textMarks: ["all", "", "muted"], textAlign: "center" });
  area(0, 0, "Do first", "Helps a lot, and is quick", "ok"); area(1, 0, "Plan it", "Helps a lot, and takes time", "accent");
  area(0, 1, "If there is time", "Quick, and helps a little", "neutral"); area(1, 1, "Leave it", "A lot of work for little", "danger");
  s.note(x + 24, 236); s.note(x + 200, 236);
  s.note(x + w + 36, 236); s.note(x + 24, 548);
  return s.done();
}

function risks(): Sheet {
  const s = sheet();
  s.title("What could go wrong", "Name it early, and decide who watches it");
  s.table(0, 100, [250, 110, 110, 130, 270], [["What could happen", "How likely", "How bad", "Who watches", "What we do about it"], ["A supplier is late", "Likely", "Bad", "", "Order two weeks earlier"], ["Fewer people join than planned", "Maybe", "Some harm", "", "Ask ten people this week"], ["The one person who knows it is away", "Unlikely", "Bad", "", "Write it down, show a second person"], [""], [""]],
    { tall: 52, fills: [[1, 1, "danger"], [1, 2, "danger"], [2, 1, "progress"], [2, 2, "progress"], [3, 1, "ok"], [3, 2, "danger"]] });
  return s.done();
}

function goals(): Sheet {
  const s = sheet(), w = 200, col = 480;
  s.title("Goals", "One goal, how we measure it, and what we do for it", 720);
  const top = s.box("rect", col, 100, 2 * w + 20, 80, "The goal for this year", { fill: "accent", stroke: "accent", textSize: "large", textMarks: ["all", "b"] });
  for (let i = 0; i < 3; i++) {
    const x = i * col + 60, r = s.box("rect", x, 260, 300, 80, `Result ${i + 1}: a number we can check`, { fill: "ok", stroke: "ok" });
    s.link(top, r, ["bottom", "top"], undefined, { plain: true });
    for (let k = 0; k < 2; k++) { const a = s.box("rect", x - 60 + k * (w + 20), 420, w, 72, k ? "And something else" : "Something we do"); s.link(r, a, ["bottom", "top"], undefined, { plain: true }); }
  }
  return s.done();
}

function sort(): Sheet {
  const s = sheet(), side = 3 * STICKY + 4 * GAP;
  s.title("Sort the ideas", "Write one idea on each note, then move the ones that belong together");
  const all = s.frame(0, 128, side, side, "All the ideas");
  for (let i = 0; i < 9; i++) s.note(GAP + (i % 3) * (STICKY + GAP), GAP + Math.floor(i / 3) * (STICKY + GAP), "", "progress", { in: all });
  for (let i = 0; i < 3; i++) s.frame(side + 48 + i * 240, 128, 208, 408, `Group ${i + 1}`);
  s.lead(side + 48, 568, 688, 136, "What stands out", "Which group is the largest? What is missing?", "accent");
  return s.done();
}

function problem(): Sheet {
  const s = sheet(), h = 2 * STICKY + 3 * GAP;
  s.title("From a problem to ideas", "Work from left to right, and stay a while in each step");
  const a = s.lead(0, 128, 260, h, "The problem", "What happens, to whom, and why does it matter?", "danger");
  const b = s.frame(340, 128, 2 * STICKY + 3 * GAP, h, "Questions that open it up"), c = s.frame(340 + 472, 128, 3 * STICKY + 4 * GAP, h, "Ideas");
  for (let i = 0; i < 4; i++) s.note(GAP + (i % 2) * (STICKY + GAP), GAP + Math.floor(i / 2) * (STICKY + GAP), i ? "" : "What if they never had to…?", "private", { in: b });
  for (let i = 0; i < 6; i++) s.note(GAP + (i % 3) * (STICKY + GAP), GAP + Math.floor(i / 3) * (STICKY + GAP), "", "progress", { in: c });
  s.link(a, b); s.link(b, c);
  return s.done();
}

function quadrants(): Sheet {
  const s = sheet(), w = 3 * STICKY + 4 * GAP, h = STICKY + 2 * GAP;
  s.title("Where we stand", "Two sides we can change, and two that come from outside");
  const areas: [string, string, Fill][] = [["Strong points", "What do people thank us for?", "ok"], ["Weak points", "What slows us down?", "danger"], ["Chances", "What is changing in our favour?", "accent"], ["Threats", "What could take this away?", "private"]];
  areas.forEach(([name, ask, fill], i) => {
    const f = s.frame((i % 2) * (w + 32), 128 + Math.floor(i / 2) * (h + 48), w, h, name);
    for (let k = 0; k < 3; k++) s.note(GAP + k * (STICKY + GAP), GAP, k ? "" : ask, fill, { in: f });
  });
  return s.done();
}

function choose(): Sheet {
  const s = sheet();
  s.title("Choose together", "Give each option 1 to 5 points for what matters to you");
  s.table(0, 100, [200, 120, 120, 120, 120], [["What matters", "Option A", "Option B", "Option C", "Option D"], ["Helps people most"], ["We can do it soon"], ["Costs little"], ["Easy to undo"], ["Together"]], { side: true, tall: 48, fills: [1, 2, 3, 4].map((c) => [5, c, "accent"] as const) });
  s.lead(0, 408, 328, 132, "What we chose, and why", "One or two sentences for people who were not here.", "ok");
  s.lead(352, 408, 328, 132, "What would change our mind", "When do we look at this again?");
  return s.done();
}

function workshop(): Sheet {
  const s = sheet(), side = STICKY + 2 * GAP;
  s.title("Workshop plan", "What happens when, and what to come back to");
  s.table(0, 128, [90, 230, 270, 120], [["Minutes", "What", "How", "Who leads"], ["10", "Say hello", "Everyone says why they came"], ["15", "The question for today", "One person tells, all ask"], ["25", "Ideas", "Alone first, then in pairs"], ["10", "Break"], ["20", "Choose", "Three votes each"], ["10", "Who does what next", "Name and date for each step"]], { tall: 52 });
  const f = s.frame(750, 128, side, 2 * STICKY + 3 * GAP, "For another day");
  for (let i = 0; i < 2; i++) s.note(GAP, GAP + i * (STICKY + GAP), "", "private", { in: f });
  return s.done();
}

function lanes(): Sheet {
  const s = sheet(), w = 1000, h = 128;
  const f = ["Customer", "Our team", "Computer"].map((name, i) => s.frame(0, i * (h + 40), w, h, name));
  const step = (lane: number, col: number, text: string, kind: BoxKind = "rect", fill?: Fill) => s.box(kind, 32 + col * 196, 28, 152, 72, text, { in: f[lane] as number, ...(fill ? { fill, stroke: fill } : {}) });
  const a = step(0, 0, "Asks for something", "pill"), b = step(1, 1, "Checks the request"), c = step(2, 2, "Saves the order"), d = step(1, 3, "Prepares it"), e = step(0, 4, "Gets it", "pill", "ok"), g = step(2, 3, "Sends a message");
  s.link(a, b, ["right", "top"]); s.link(b, c, ["bottom", "left"]); s.link(c, g); s.link(g, d, ["top", "bottom"]); s.link(d, e, ["right", "bottom"]);
  return s.done();
}

function system(): Sheet {
  const s = sheet();
  const web = s.box("rect", 0, 0, 160, 80, "Website"), phone = s.box("rect", 0, 140, 160, 80, "Phone app"), door = s.box("rect", 260, 70, 160, 80, "Way in\nchecks who it is", { fill: "accent", stroke: "accent", textSize: "small" });
  const work = s.box("rect", 520, 0, 160, 80, "Main service", { fill: "accent", stroke: "accent" }), mail = s.box("rect", 520, 140, 160, 80, "Messages", { fill: "accent", stroke: "accent" });
  const data = s.box("cylinder", 780, -10, 150, 100, "Data", { fill: "ok", stroke: "ok" }), out = s.box("hexagon", 775, 135, 160, 90, "Someone else’s service", { textSize: "small" });
  s.link(web, door); s.link(phone, door); s.link(door, work); s.link(door, mail); s.link(work, data); s.link(mail, out, ["right", "left"], undefined, { line: "dashed" }); s.link(work, mail, ["bottom", "top"]);
  return s.done();
}

function people(): Sheet {
  const s = sheet(), w = 180, gap = 24, col = 2 * w + gap;
  const top = s.box("pill", 1.5 * col + gap * 1.5 - 120, 0, 240, 72, "Who leads", { fill: "accent", stroke: "accent", textMarks: ["all", "b"] });
  ["Making", "Selling", "Helping"].forEach((name, i) => {
    const x = i * (col + gap * 1.5), r = s.box("pill", x + (col - 220) / 2, 150, 220, 64, name, { fill: "ok", stroke: "ok" });
    s.link(top, r, ["bottom", "top"], undefined, { plain: true });
    for (let k = 0; k < 2; k++) { const m = s.box("rect", x + k * (w + gap), 292, w, 64, "Name\nwhat they do", { textSize: "small" }); s.link(r, m, ["bottom", "top"], undefined, { plain: true }); }
  });
  return s.done();
}

function decisions(): Sheet {
  const s = sheet(), end = (x: number, y: number, text: string, fill: Fill) => s.box("pill", x, y, 190, 64, text, { fill, stroke: fill });
  const a = s.box("diamond", 0, 130, 200, 130, "Is it urgent?", { fill: "progress", stroke: "progress" }), b = s.box("diamond", 320, 0, 200, 130, "Can we do it today?", { fill: "progress", stroke: "progress" }), c = s.box("diamond", 320, 260, 200, 130, "Will it still matter next month?", { fill: "progress", stroke: "progress", textSize: "small" });
  const e = [end(650, -15, "Do it now", "ok"), end(650, 81, "Ask for help", "danger"), end(650, 245, "Plan a day for it", "accent"), end(650, 341, "Let it go", "neutral")];
  s.link(a, b, ["top", "left"], "Yes"); s.link(a, c, ["bottom", "left"], "No");
  s.link(b, e[0] as number, ["right", "left"], "Yes"); s.link(b, e[1] as number, ["bottom", "left"], "No"); s.link(c, e[2] as number, ["right", "left"], "Yes"); s.link(c, e[3] as number, ["bottom", "left"], "No");
  return s.done();
}

function loop(): Sheet {
  const s = sheet(), w = 180, h = 110, step = (x: number, y: number, head: string, ask: string, fill: Fill) => { const text = `${head}\n${ask}`; return s.box("ellipse", x, y, w, h, text, { fill, stroke: fill, textSize: "small", textMarks: ["words", text, [0, head.length, "b"]] }); };
  const a = step(230, 0, "Plan", "Pick one thing", "accent"), b = step(460, 170, "Try", "In a small way", "progress"), c = step(230, 340, "Look", "What happened?", "ok"), d = step(0, 170, "Change", "Keep what works", "private");
  s.box("text", 235, 208, 170, 34, "Again and again", { textAlign: "center", textMarks: ["all", "i", "muted"] });
  s.link(a, b, ["right", "top"]); s.link(b, c, ["bottom", "right"]); s.link(c, d, ["left", "bottom"]); s.link(d, a, ["top", "left"]);
  return s.done();
}

function why(): Sheet {
  const s = sheet(), w = 210, h = 88, asks = ["What happened", "Why did that happen?", "And why was that?", "What was behind it?", "What was at the start?"];
  s.title("Why did it happen?", "Ask again until you reach something you can change", 720);
  const at = asks.map((text, i) => s.box("rect", i * (w - 20), 112 + i * (h + 26), w, h, text, i === 0 ? { fill: "danger", stroke: "danger", textMarks: ["all", "b"] } : i === 4 ? { fill: "accent", stroke: "accent", textMarks: ["all", "b"] } : {}));
  at.slice(1).forEach((n, i) => { s.link(at[i] as number, n, ["right", "top"]); });
  s.lead(0, 452, 420, 116, "What we change", "So that it does not happen again.", "ok");
  return s.done();
}

function interviews(): Sheet {
  const s = sheet();
  s.title("What people told us", "Their own words, one column for each person");
  s.table(0, 100, [220, 190, 190, 190], [["We asked", "Person 1", "Person 2", "Person 3"], ["How do you do it today?"], ["What is hard about it?"], ["What did you try?"], ["What would you miss?"]], { side: true, tall: 84 });
  const f = s.frame(0, 536, 790, STICKY + 2 * GAP, "What comes up again");
  for (let i = 0; i < 4; i++) s.note(39 + i * 184, GAP, "", "private", { in: f });
  return s.done();
}

function person(): Sheet {
  const s = sheet();
  s.title("Who we make it for", "One person, drawn from the ones you met");
  s.box("ellipse", 40, 112, 180, 180, "A photo\nor a sketch", { fill: "accent", stroke: "accent", textSize: "small" });
  s.box("text", 0, 308, 260, 44, "Name", { textSize: "large", textAlign: "center", textMarks: ["all", "b"] });
  s.box("text", 0, 352, 260, 54, "Age, work, where they live", { textAlign: "center", textMarks: ["all", "", "muted"] });
  s.box("text", 0, 424, 260, 76, "“Something they said that says it all”", { textAlign: "center", textFont: "serif", textMarks: ["all", "i"] });
  s.lead(300, 112, 280, 182, "Wants", "What would make their day better?", "ok"); s.lead(604, 112, 280, 182, "Worries", "What do they try to avoid?", "danger");
  s.lead(300, 318, 280, 182, "A normal day", "When does our work come into it?"); s.lead(604, 318, 280, 182, "What they use now", "Other tools, paper, other people.");
  return s.done();
}

function insights(): Sheet {
  const s = sheet(), w = 260, h = 112, x = [0, 340, 680];
  s.title("From facts to ideas", "Each row starts with something you saw", 720);
  [["What we saw"], ["What it means"], ["What we could do"]].forEach(([head], i) => { s.box("text", x[i] as number, 100, w, 34, head as string, { textMarks: ["all", "b"], textAlign: "center" }); });
  for (let r = 0; r < 3; r++) {
    const y = 148 + r * (h + 28), row = (["neutral", "private", "ok"] as Fill[]).map((fill, i) => s.box("rect", x[i] as number, y, w, h, r ? "" : ["Four of five people keep a list on paper", "They do not trust the list they have", "Show that every change is saved"][i], { fill, stroke: fill }));
    s.link(row[0] as number, row[1] as number); s.link(row[1] as number, row[2] as number);
  }
  return s.done();
}

function compare(): Sheet {
  const s = sheet();
  s.title("Compare with others", "What people get from each, in plain words");
  s.table(0, 100, [230, 150, 150, 150, 150], [["What people need", "Us", "Other 1", "Other 2", "Other 3"], ["Easy to start", "Yes", "Partly", "Yes", "No"], ["Works without internet", "Partly", "No", "Yes", "No"], ["Several people at once", "No", "Yes", "Partly", "Yes"], ["Price"], ["Best for"]],
    { side: true, tall: 48, fills: ["Yes Partly Yes No", "Partly No Yes No", "No Yes Partly Yes"].flatMap((row, r) => row.split(" ").map((a, c) => [r + 1, c + 1, a === "Yes" ? "ok" : a === "No" ? "danger" : "progress"] as const)) });
  s.lead(0, 412, 830, 100, "Where we can be the best", "One thing that nobody here does well.", "accent");
  return s.done();
}

function trial(): Sheet {
  const s = sheet();
  s.title("Try it out", "Say what you expect first, so the answer can surprise you");
  s.table(0, 100, [230, 230, 220, 170], [["We think that", "So we will try", "We were right if", "What we saw"], ["People leave because the form is long", "A form with three questions", "Half as many leave", "Right"], ["They want a reminder", "One message a day before", "More people come", "Not yet known"], [""], [""]], { tall: 68, fills: [[1, 3, "ok"], [2, 3, "progress"]] });
  return s.done();
}

function standup(): Sheet {
  const s = sheet();
  s.title("Daily check", "A minute each, then the talks that only some need");
  s.table(0, 100, [130, 210, 210, 210], [["Who", "Since last time", "Today", "Needs help with"], [""], [""], [""], [""], [""]], { side: true, tall: 56 });
  const f = s.frame(0, 468, 760, STICKY + 2 * GAP, "Talk about after");
  for (let i = 0; i < 4; i++) s.note(GAP + i * 184, GAP, "", "accent", { in: f });
  return s.done();
}

function mood(): Sheet {
  const s = sheet(), w = 2 * STICKY + 3 * GAP, all: [string, string, Fill][] = [["A good week", "What helped?", "ok"], ["So-so", "What was in the way?", "progress"], ["A hard week", "What would make it lighter?", "danger"]];
  s.title("How was your week?", "Put a note where you are. Say as much as you like");
  all.forEach(([name, ask, fill], i) => {
    const f = s.frame(i * (w + 32), 128, w, 392, name);
    s.box("ellipse", GAP, GAP, w - 2 * GAP, 128, ask, { fill, stroke: fill, in: f, textMarks: ["all", "b"] });
    s.note(GAP, 176 + 16, "", fill, { in: f }); s.note(2 * GAP + STICKY, 176 + 16, "", fill, { in: f });
  });
  return s.done();
}

function together(): Sheet {
  const s = sheet(), all: [string, string, Fill][] = [["Meetings", "Which ones do we need, and how long?", "accent"], ["Messages", "How soon do we expect an answer?", "accent"], ["Quiet time", "When do we leave each other alone?", "private"], ["Decisions", "Who decides, and where is it written?", "private"], ["Help", "How do we ask when we are stuck?", "ok"], ["Time off", "How do the others know?", "ok"]];
  s.title("How we work together", "Agree on a few things now, and look again in three months");
  all.forEach(([head, ask, fill], i) => { s.lead((i % 3) * 284, 100 + Math.floor(i / 3) * 194, 260, 170, head, ask, fill); });
  return s.done();
}

function thanks(): Sheet {
  const s = sheet(), fills: Fill[] = ["ok", "progress", "accent", "private", "progress", "private", "ok", "accent"];
  s.title("Thank you", "For something small, or something large", 720);
  fills.forEach((fill, i) => { s.note((i % 4) * (STICKY + GAP), 100 + Math.floor(i / 4) * (STICKY + GAP), i === 0 ? "Thank you, … for …" : "", fill, { textFont: "hand" }); });
  return s.done();
}

function kickoff(): Sheet {
  const s = sheet();
  s.title("First meeting", "So that everyone starts from the same place");
  s.lead(0, 100, 420, 130, "Why we are here", "The problem, and who asked us to look at it.", "accent"); s.lead(444, 100, 420, 130, "What good looks like", "How will people talk about this in a year?", "ok");
  s.table(0, 254, [180, 234, 230, 220], [["Who", "Knows a lot about", "Will take care of", "Likes to hear by"], [""], [""], [""]], { tall: 48 });
  const at = ["This week", "In two weeks", "In a month"].map((text, i) => s.box("pill", i * 312, 476, 240, 72, text, i === 2 ? { fill: "ok", stroke: "ok" } : {}));
  s.link(at[0] as number, at[1] as number); s.link(at[1] as number, at[2] as number);
  return s.done();
}

function log(): Sheet {
  const s = sheet();
  s.title("What we decided", "The newest on top, so nobody has to ask twice");
  s.table(0, 100, [110, 260, 300, 130], [["When", "What we decided", "Why", "Who"], ["Monday", "One meeting a week, not three", "Most of it can be read", "Everyone"], [""], [""], [""], [""]], { tall: 56 });
  return s.done();
}

/** The layouts, in the order the gallery shows them. The first of each group are the ones people look for most. */
export const SET = {
  brainstorm: { label: "Brainstorm", blurb: "A title and six sticky notes", group: "workshops", keywords: ["ideas", "sticky", "notes", "grid"], make: brainstorm },
  retro: { label: "Look back", blurb: "Went well, to improve, next steps", group: "team", keywords: ["retro", "retrospective", "review", "columns"], make: retro },
  flow: { label: "Flow chart", blurb: "Steps with a decision, to edit", group: "diagrams", keywords: ["flow", "flowchart", "process", "steps", "diagram"], make: flow },
  journey: { label: "User journey", blurb: "Stages across, lanes down", group: "research", keywords: ["customer", "map", "lanes", "swimlanes", "experience"], make: journey },
  week: { label: "Week plan", blurb: "A day in each column, and what can wait", group: "planning", keywords: ["weekly", "calendar", "schedule", "days", "table"], make: week },
  roadmap: { label: "Roadmap", blurb: "Now, next and later", group: "planning", keywords: ["plan", "product", "future", "quarter", "kanban"], make: roadmap },
  brief: { label: "Project brief", blurb: "Goal, people, what is in and what is out", group: "planning", keywords: ["project", "charter", "one page", "scope", "milestones"], make: brief },
  priorities: { label: "What to do first", blurb: "How much it helps against how much work", group: "planning", keywords: ["priority", "prioritise", "prioritize", "matrix", "impact", "effort", "eisenhower"], make: priorities },
  goals: { label: "Goals", blurb: "A goal, its results and the work for it", group: "planning", keywords: ["okr", "objectives", "key results", "targets", "tree"], make: goals },
  risks: { label: "What could go wrong", blurb: "Risks, how bad, and who watches", group: "planning", keywords: ["risk", "register", "premortem", "issues", "table"], make: risks },
  sort: { label: "Sort the ideas", blurb: "Many notes, moved into groups", group: "workshops", keywords: ["affinity", "cluster", "group", "themes", "sticky"], make: sort },
  problem: { label: "From a problem to ideas", blurb: "A problem, questions, then ideas", group: "workshops", keywords: ["how might we", "design thinking", "ideation", "questions"], make: problem },
  quadrants: { label: "Where we stand", blurb: "Strong and weak points, chances, threats", group: "workshops", keywords: ["swot", "strengths", "weaknesses", "opportunities", "threats", "strategy"], make: quadrants },
  choose: { label: "Choose together", blurb: "Points for each option, and why", group: "workshops", keywords: ["decision", "matrix", "options", "score", "vote", "compare"], make: choose },
  workshop: { label: "Workshop plan", blurb: "What happens when, and who leads", group: "workshops", keywords: ["agenda", "timetable", "facilitate", "session", "parking lot"], make: workshop },
  lanes: { label: "Who does what", blurb: "A process across three lanes", group: "diagrams", keywords: ["swimlane", "swimlanes", "process", "handover", "flow"], make: lanes },
  system: { label: "System map", blurb: "Apps, services and where data is kept", group: "diagrams", keywords: ["architecture", "software", "database", "service", "api", "cloud"], make: system },
  people: { label: "Team chart", blurb: "Who leads, and who works with whom", group: "diagrams", keywords: ["org", "organisation", "organization", "hierarchy", "structure", "tree"], make: people },
  decisions: { label: "Decision tree", blurb: "Questions that lead to an answer", group: "diagrams", keywords: ["yes", "no", "choice", "questions", "triage"], make: decisions },
  loop: { label: "Loop", blurb: "Four steps that start again", group: "diagrams", keywords: ["cycle", "circle", "plan do check act", "pdca", "feedback", "improve"], make: loop },
  why: { label: "Why did it happen?", blurb: "From what happened to its cause", group: "diagrams", keywords: ["five whys", "root cause", "incident", "problem", "analysis"], make: why },
  person: { label: "Who we make it for", blurb: "One person, their wants and worries", group: "research", keywords: ["persona", "profile", "user", "customer", "empathy"], make: person },
  interviews: { label: "What people told us", blurb: "Answers side by side, and what repeats", group: "research", keywords: ["interview", "notes", "user research", "quotes", "table"], make: interviews },
  insights: { label: "From facts to ideas", blurb: "What we saw, what it means, what to do", group: "research", keywords: ["insights", "findings", "synthesis", "observations"], make: insights },
  compare: { label: "Compare with others", blurb: "What people get from each", group: "research", keywords: ["competitor", "competition", "benchmark", "market", "table"], make: compare },
  trial: { label: "Try it out", blurb: "What you expect, and what you saw", group: "research", keywords: ["experiment", "hypothesis", "test plan", "assumption", "table"], make: trial },
  standup: { label: "Daily check", blurb: "Since last time, today, needs help", group: "team", keywords: ["standup", "stand-up", "daily", "scrum", "status", "table"], make: standup },
  mood: { label: "How was your week?", blurb: "Good, so-so or hard, with a note", group: "team", keywords: ["check-in", "mood", "feeling", "temperature", "weekly"], make: mood },
  kickoff: { label: "First meeting", blurb: "Why, who, and the first steps", group: "team", keywords: ["kickoff", "kick-off", "start", "project", "team"], make: kickoff },
  together: { label: "How we work together", blurb: "Meetings, messages, quiet time, help", group: "team", keywords: ["agreement", "charter", "norms", "working agreement", "rules"], make: together },
  thanks: { label: "Thank you", blurb: "A wall of notes to each other", group: "team", keywords: ["kudos", "appreciation", "recognition", "praise", "wall"], make: thanks },
  log: { label: "What we decided", blurb: "Decisions, why, and by whom", group: "team", keywords: ["decision log", "record", "minutes", "history", "table"], make: log },
} as const satisfies Record<string, Made>;
export type StarterId = keyof typeof SET;
