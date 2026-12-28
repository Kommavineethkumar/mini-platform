// The design review of a new app: once it works, Builder looks at what the first screen really shows and fixes what is weak before
// handing it over (docs/design/builder-app-kit.md, "The design review"). The model takes text, not pictures, so what it looks at is
// a measured outline: every line of text with its place, size and weight, the boxes, the pictures and where the content ends, at
// desktop width and in a narrow window. The smoke run measures it (smoke.ts); a few faults are plain from the numbers alone and are
// named here, so a turn is never spent on "does it look right?" with nothing to go by.
//
// The review may change CSS, markup and the markup strings in the script, never what the app does: `sameWork` holds its edits to that,
// and the engine runs the app again before it keeps them. Pure: text and numbers only.
import { EDIT_PROMPT_TOKEN_BUDGET, estimateTokens, type PromptMessage, systemPrompt } from "./prompt";
import { MAX_SEEN_BOXES, MAX_SEEN_TEXTS, type Seen, type SeenBox, type SeenScreens, type SeenText } from "./seen";

/** The most lines of the narrow window told. */
const NARROW_LINES = 16;

const sizesOf = (seen: Seen) => [...new Set(seen.texts.map((t) => t.size))].sort((a, b) => b - a);
/** The size most of the letters are in. */
function bodySize(seen: Seen): number {
  const letters = new Map<number, number>();
  for (const t of seen.texts) letters.set(t.size, (letters.get(t.size) ?? 0) + t.text.length);
  return [...letters].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
}

/** The faults the numbers show by themselves, the worst first, in plain words. */
export function designFindings(seen: SeenScreens): string[] {
  const out: string[] = [];
  const wide = seen.wide;
  if (wide && wide.texts.length > 0) {
    const sizes = sizesOf(wide);
    const body = bodySize(wide);
    const drawn = wide.boxes.some((b) => b.name.startsWith("drawing") && b.w >= 120 && b.h >= 80);
    if (wide.fields >= 5) out.push(`${wide.fields} fields stand open on the first screen. Show what the app holds first, and move adding and changing into a dialog.`);
    if (!drawn && body > 0 && (sizes[0] ?? 0) < body * 1.7) out.push(`Nothing stands out: the largest text is ${sizes[0]}px and most of it is ${body}px. Give the main value real size.`);
    // The kit's own are five (title, heading, body, label, tag), and the main value and a drawing's numbers may each add one.
    if (sizes.length > 7) out.push(`${sizes.length} text sizes are in use (${sizes.join(", ")}px). Give your own parts the size of the title, a heading, the body or a .sub line instead of one more.`);
    if (wide.nested > 0) out.push(`${wide.nested} ${wide.nested === 1 ? "panel sits" : "panels sit"} inside another panel. Take the inner frame away.`);
    if (wide.bottom > 0 && wide.bottom < wide.height * 0.5) out.push(`Everything ends at ${wide.bottom}px of ${wide.height}, so the lower half is bare. Let the main content use the room.`);
    const caps = wide.texts.filter((t) => t.text === t.text.toUpperCase() && /[A-Z]{2,}[^A-Z]+[A-Z]{2,}/.test(t.text));
    if (caps.length > 0) out.push(`"${caps[0].text}" is written all in capitals. Use sentence case.`);
  }
  const narrow = seen.narrow;
  if (narrow && narrow.texts.length > 0) {
    const first = narrow.texts.find((t) => t.weight >= 600) ?? narrow.texts[0];
    // The kit's header is title, line and buttons: past this, a phone-wide window opens on controls instead of content.
    const after = narrow.texts.filter((t) => t.y > first.y + 1);
    const top = narrow.boxes.length > 0 ? Math.min(...narrow.boxes.map((b) => b.y)) : (after[0]?.y ?? 0);
    if (top > narrow.height * 0.45) out.push(`In a narrow window the first panel or drawing starts at ${top}px of ${narrow.height}. Put fewer buttons and lines above it, or put them behind More.`);
  }
  return out;
}

const line = (t: SeenText) => `${t.y} ${t.x} ${t.size}px${t.weight >= 600 ? " bold" : ""} "${t.text}"`;
const box = (b: SeenBox) => `${b.y} ${b.x} ${b.w}x${b.h} ${b.name}`;
function screenText(name: string, seen: Seen, max: number): string {
  const lines = seen.texts.map((t) => ({ y: t.y, x: t.x, say: line(t) }));
  const all = [...seen.boxes.map((b) => ({ y: b.y, x: b.x, say: box(b) })), ...lines].sort((a, b) => a.y - b.y || a.x - b.x);
  const more = all.length > max ? `\n(and ${all.length - max} more)` : "";
  return `${name}, ${seen.width} by ${seen.height}, content ends at ${seen.bottom}:\n${all.slice(0, max).map((l) => l.say).join("\n")}${more}`;
}

/** The measured screens in words, for the review's prompt. */
export function outlineText(seen: SeenScreens): string {
  return [
    ...(seen.wide ? [screenText("A desktop window", seen.wide, MAX_SEEN_TEXTS + MAX_SEEN_BOXES)] : []),
    ...(seen.narrow ? [screenText("A narrow window", seen.narrow, NARROW_LINES)] : []),
  ].join("\n\n");
}

export const DESIGN_REVIEW_TEXT = `The app works. Now look at it as its designer would, before the person sees it. You cannot see a picture, so its first screen was measured: each line below is top, left, size and what is there, in px.
Judge these in order, from the outline, the CSS and the markup:
1. Is the first thing LOOK names really the largest and seen at once?
2. If LOOK names a picture of the app's data, is it there, drawn from that data, simple and round, in the soft tones?
3. Is it calm? White cards on a light page, one colour, no band, frame, texture or strong fill besides the main button, and nothing that is there only to decorate.
4. Do rows say something with a mark, a tag or a meter, and does the same kind always have the same tone?
5. Do things that belong together sit together, on one left edge, with more space between parts than inside them?
6. Is each empty, waiting and failed state worth seeing, with a way to go on?
7. In the narrow window, does the content start near the top, and does nothing wrap badly?
Fix the two to five things that would help most. If it is already right, reply @@OK.
Change only how it looks: CSS, markup, and the markup strings inside the script. Keep every id, name, event, data-* that the script reads, button, label word, record, calculation and message as it is. Do not touch the style element marked data-mini-style, the header, or what a function does.
Reply with edit blocks only, at most eight, in exactly this format:
<<<<<<< SEARCH
(exact lines copied from the current file)
=======
(replacement lines)
>>>>>>> REPLACE
SEARCH text must match the current file character for character and be unique in it.`;

/** The most measured faults one review is given. */
export const MAX_DESIGN_POINTS = 4;

/** The review on its own: the build prompt, the file, the outline, what LOOK asked for, and the measured faults. Null when it does not fit the budget or there is nothing measured. */
export function designMessages(html: string, seen: SeenScreens, points: readonly string[], look: string): PromptMessage[] | null {
  if (!seen.wide) return null;
  const user = [
    `The app's current file:\n${html}`,
    DESIGN_REVIEW_TEXT,
    ...(look.trim() ? [`LOOK (from the brief): ${look.trim()}`] : []),
    outlineText(seen),
    ...(points.length > 0 ? [`Measured faults, fix these first:\n${points.slice(0, MAX_DESIGN_POINTS).map((p) => `- ${p}`).join("\n")}`] : []),
  ].join("\n\n");
  const messages: PromptMessage[] = [{ role: "system", content: systemPrompt() }, { role: "user", content: user }];
  return messages.reduce((n, m) => n + estimateTokens(m.content), 0) <= EDIT_PROMPT_TOKEN_BUDGET ? messages : null;
}

const all = (html: string, re: RegExp) => [...html.matchAll(re)].map((m) => m[1] ?? m[0]);
const count = (html: string, re: RegExp) => all(html, re).length;

/** Whether a design edit left the app's work alone: every id and saved key is still there, and no event or button is gone. */
export function sameWork(before: string, after: string): boolean {
  const kept = (re: RegExp) => {
    const now = new Set(all(after, re));
    return all(before, re).every((v) => now.has(v));
  };
  return (
    kept(/\sid\s*=\s*["']([\w-]+)["']/gi) &&
    kept(/["'`](app:[\w:-]+)["'`]/g) &&
    kept(/\bfunction\s+([\w$]+)/g) &&
    kept(/mini\.(\w+(?:\.\w+)*)\s*\(/g) &&
    count(after, /addEventListener\s*\(/g) >= count(before, /addEventListener\s*\(/g) &&
    count(after, /<button\b/gi) >= count(before, /<button\b/gi) &&
    after.length >= before.length * 0.85
  );
}
