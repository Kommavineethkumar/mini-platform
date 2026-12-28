// The stickers of the library: small pictures of our own drawing that stay on the board, for reactions and for marks in a workshop.
// (Quick reactions, cheer.ts, are the ones that rise and are gone.) Each is drawn on a grid of 64 by 64 as layers, back to front, and
// is cut out with a white edge as a real sticker is, so it reads on any colour and in both themes.
//
// ADDING ONE: an entry in `STICKERS`, drawn by hand on the same grid and with the same few colours. No characters, logos or copied sets.
import { oval, placed, roundRect, segsOf, type Seg } from "./segs";

/** A sticker keeps its own colours in both themes, as one on a wall does. */
const C = {
  paper: "#ffffff", ink: "#2b2d36", sun: "#ffcb45", amber: "#f2a51f", red: "#ef5350", wine: "#c4383c", rose: "#ff8fa3", green: "#34b36a", leaf: "#1f8a4d", // style-ok: art, not interface
  blue: "#4289f5", navy: "#2a62c2", violet: "#8f68f2", plum: "#6b45cc", snow: "#eef1f7", steel: "#b3bac9", brown: "#9a6640", // style-ok: art, not interface
} as const;
type Tint = keyof typeof C;

/** One layer: a filled shape, a line, or both. `w` is the line's width on the grid. */
export interface ArtLayer { segs: readonly Seg[]; fill?: string; line?: string; w?: number }
export type StickerGroup = "Reactions" | "Workshop marks";
interface Sticker { name: string; group: StickerGroup; find: string; art: readonly ArtLayer[] }

const fill = (d: string | readonly Seg[], c: Tint): ArtLayer => ({ segs: typeof d === "string" ? segsOf(d) : d, fill: C[c] });
const line = (d: string | readonly Seg[], c: Tint, w: number): ArtLayer => ({ segs: typeof d === "string" ? segsOf(d) : d, line: C[c], w });
const disc = (c: Tint, r = 26, cx = 32, cy = 32): ArtLayer => fill(oval(cx, cy, r), c);
const face = (...rest: ArtLayer[]): ArtLayer[] => [disc("sun"), fill("M32 58A26 26 0 0 0 58 32c0-3-.5-6-1.500-8.500C56 41 44 52 27 52c-5 0-9-1-13-2.500A26 26 0 0 0 32 58z", "amber"), ...rest];
const eyes = (y = 27, r = 3.4): ArtLayer[] => [disc("ink", r, 23, y), disc("ink", r, 41, y)];
const digit = (d: string, c: Tint, deep: Tint): ArtLayer[] => [disc(c), line(oval(32, 32, 21), deep, 2.5), line(d, "paper", 6)];
const spark = (x: number, y: number, k: number): Seg[] => placed(segsOf("M0-1C.15-.15.15-.15 1 0 .15.15.15.15 0 1-.15.15-.15.15-1 0-.15-.15-.15-.15 0-1z"), x, y, k);
const CLOUDY = "M9 12h46a4 4 0 0 1 4 4v28a4 4 0 0 1-4 4H33L20 58V48H9a4 4 0 0 1-4-4V16a4 4 0 0 1 4-4z";

export const STICKERS = {
  thumbsup: { name: "Thumbs up", group: "Reactions", find: "like yes good agree", art: [
    fill("M23 29 32 9c1-2.500 8-2.500 8 5 0 4-1 7-2 10h13c4 0 6 3 5 7l-4 19c-.700 3.500-3 5-6 5H23z", "sun"), fill("M23 47c10 4 20 3 31-4l-2 8c-.700 3-3 4-6 4H23z", "amber"), fill(roundRect(8, 27, 15, 30, 4), "blue"), line("M40 34h9M40 42h7", "amber", 2.5)] },
  love: { name: "Love", group: "Reactions", find: "heart like adore", art: [
    fill("M32 56C16 45 6 35 6 23 6 14 12 8 20 8c5 0 9 2.500 12 7 3-4.500 7-7 12-7 8 0 14 6 14 15 0 12-10 22-26 33z", "red"), fill("M32 56C16 45 6 35 6 23c0-2 .4-4 1-5.500C9 31 22 41 38 44c6-1.500 13-8 18-15-3 9-12 18-24 27z", "wine"), line("M15 22c0-4 2.500-6.500 6-6.500", "rose", 4)] },
  happy: { name: "Happy", group: "Reactions", find: "smile face glad", art: face(...eyes(), line("M20 38c5 9 19 9 24 0", "ink", 3.5)) },
  funny: { name: "Funny", group: "Reactions", find: "laugh joke face haha", art: face(line("M18 28l5-4 5 4M36 28l5-4 5 4", "ink", 3.2), fill("M18 35h28c0 9-6 15-14 15s-14-6-14-15z", "ink"), fill("M24 47c4-4 12-4 16 0-2 2-5 3-8 3s-6-1-8-3z", "red")) },
  surprised: { name: "Surprised", group: "Reactions", find: "wow oh face shock", art: face(...eyes(26, 3.8), line("M18 18c2-2 5-3 8-2.500M46 18c-2-2-5-3-8-2.500", "ink", 2.6), fill(oval(32, 43, 5.5, 7), "ink")) },
  unsure: { name: "Unsure", group: "Reactions", find: "think hmm doubt face", art: face(...eyes(29), line("M17 21l9-2M37 15l9 3", "ink", 2.8), line("M23 43l18-4", "ink", 3.5)) },
  sad: { name: "Sad", group: "Reactions", find: "unhappy face sorry", art: face(...eyes(28), line("M21 46c5-7 17-7 22 0", "ink", 3.5), fill("M46 32c4 5 5 7 5 9a4.500 4.500 0 0 1-9 0c0-2 1-4 4-9z", "blue")) },
  party: { name: "Celebrate", group: "Reactions", find: "party confetti hooray congratulations", art: [
    fill("M7 57 21 23c2-3 6-2 11 3l7 7c5 5 6 9 3 11z", "violet"), fill("M12 45l8-2 0 9-10 4zM17 32l7-2 12 14-7 3z", "plum"), fill("M21 23c3-3 9 0 14 5s9 12 6 15-9 0-14-5-9-12-6-15z", "sun"),
    line("M34 21c0-6 3-8 2-13M43 31c6-1 8-5 13-4", "red", 3.4), line("M40 24c4-3 5-8 10-10", "green", 3.4), disc("blue", 2.8, 24, 11), disc("sun", 2.800, 55, 38), fill(spark(47, 44, 5), "blue"), fill(spark(56, 10, 5), "red")] },
  fire: { name: "On fire", group: "Reactions", find: "hot flame great popular", art: [
    fill("M34 5c3 9 17 15 17 32 0 13-8 22-19 22S13 50 13 38c0-8 4-12 7-17 1 4 2 6 5 8 1-10 3-17 9-24z", "red"), fill("M33 24c2 7 10 10 10 20 0 9-5 15-11 15s-11-5-11-13c0-5 2-8 4-11 1 3 2 4 4 5 0-6 1-11 4-16z", "amber"), fill("M32 39c1 4 6 6 6 12 0 5-2.500 8-6 8s-6-3-6-7 4-7 6-13z", "sun")] },
  rocket: { name: "Rocket", group: "Reactions", find: "launch ship go fast", art: [
    fill("M57 7C40 7 29 15 23 27l-12 3-4 9 11 1 6 6 1 11 9-4 3-12C49 35 57 24 57 7z", "snow"), fill("M57 7c-6 0-11 1-16 3l13 13c2-5 3-10 3-16z", "red"), fill("M23 27l-12 3-4 9 11 1zM37 41l-3 12-9 4-1-11z", "blue"), fill(oval(40, 24, 6), "navy"), fill(oval(40, 24, 3.4), "blue"), fill("M16 44c-6 1-8 6-9 13 7-1 12-3 13-9z", "amber")] },
  star: { name: "Star", group: "Reactions", find: "favourite best rating gold", art: [
    fill("M32 6c1.500 0 2.500 1 3 2l6 13 14 2c3 .5 4 3.500 2 5.500L46.500 39 49 53c.5 3-2 5-5 3.500L32 50l-12 6.500c-3 1.500-5.500-.5-5-3.500l2.500-14L7 28.500c-2-2-1-5 2-5.500l14-2 6-13c.5-1 1.500-2 3-2z", "sun"), fill("M46.500 39 49 53c.5 3-2 5-5 3.500L32 50l-12 6.500c-3 1.500-5.500-.5-5-3.500l1-6c12 1 24-3 30.500-8z", "amber")] },
  coffee: { name: "Break", group: "Reactions", find: "coffee tea pause rest cup", art: [
    fill("M9 24h38v4h3c7 0 10 4 10 9s-4 10-11 10h-4c-2 5-6 8-11 8H22C14 55 9 49 9 41z", "red"), fill("M47 34h3c3 0 4 1.500 4 3.500S52 41 48 41h-1z", "paper"), fill("M9 41c0 8 5 14 13 14h12c5 0 9-3 11-8-12 3-26 2-36-6z", "wine"), fill(oval(28, 24, 19, 4), "brown"), line("M21 14c-3-4 3-5 0-9M33 14c-3-4 3-5 0-9", "steel", 3)] },

  agreed: { name: "Agreed", group: "Workshop marks", find: "yes tick check done approved", art: [disc("green"), line(oval(32, 32, 21), "leaf", 2.5), line("M21 33l8 8 15-17", "paper", 6)] },
  no: { name: "No", group: "Workshop marks", find: "cross reject disagree wrong", art: [disc("red"), line(oval(32, 32, 21), "wine", 2.5), line("M23 23l18 18M41 23 23 41", "paper", 6)] },
  question: { name: "Question", group: "Workshop marks", find: "ask help unclear why", art: [fill(CLOUDY, "violet"), fill("M5 40v4a4 4 0 0 0 4 4h11v10l13-10h22a4 4 0 0 0 4-4v-4z", "plum"), line("M26 24c0-4 3-6 6.500-6s6.500 2.500 6.500 6c0 4.500-6.500 5-6.500 9.500", "paper", 4.5), disc("paper", 2.8, 32.500, 41)] },
  careful: { name: "Careful", group: "Workshop marks", find: "warning risk attention danger", art: [fill("M28 9c2-3 6-3 8 0l22 40c2 3 0 7-4 7H10c-4 0-6-4-4-7z", "sun"), fill("M6 49c-2 3 0 7 4 7h44c4 0 6-4 4-7l-2-3H8z", "amber"), line("M32 23v14", "ink", 5.5), disc("ink", 3.2, 32, 46)] },
  blocked: { name: "Blocked", group: "Workshop marks", find: "stop stuck waiting halt", art: [fill("M22 6h20l16 16v20L42 58H22L6 42V22z", "red"), line("M24 11h16l13 13v16L40 53H24L11 40V24z", "paper", 2.5), line("M20 32h24", "paper", 7)] },
  priority: { name: "Priority", group: "Workshop marks", find: "flag important first urgent", art: [fill("M12 8c0-4 6-4 6 0v1c12-5 20 6 36 0 2-.6 3 .5 3 2v25c0 1.500-1 2.500-2 3-15 6-24-5-37 0v18c0 4-6 4-6 0z", "red"), fill("M12 8c0-4 6-4 6 0v49c0 4-6 4-6 0z", "ink"), fill("M18 34c13-5 22 6 37 0l2-1v3c0 1.500-1 2.500-2 3-15 6-24-5-37 0z", "wine")] },
  idea: { name: "Idea", group: "Workshop marks", find: "light bulb thought suggestion", art: [fill("M32 5c12 0 20 8 20 19 0 7-4 11-7 15-2 2.500-2 4-2 7v7c0 4-3 6-6 6H27c-3 0-6-2-6-6v-7c0-3 0-4.500-2-7-3-4-7-8-7-15C12 13 20 5 32 5z", "sun"), fill("M21 45h22v8c0 4-3 6-6 6H27c-3 0-6-2-6-6z", "steel"), line("M22 51h20", "ink", 2.4), line("M27 44V31l5 4 5-4v13", "amber", 3), line("M20 23c0-6 4-10 9-10.500", "paper", 3.2)] },
  look: { name: "Look into this", group: "Workshop marks", find: "search magnifier research find check", art: [fill("M27 5a22 22 0 0 1 18 34.500l13 12c4 4-2 10-6 6L39.500 45A22 22 0 1 1 27 5z", "navy"), fill(oval(27, 27, 15.500), "snow"), line("M18 27c0-5 4-9 9-9", "blue", 3.600)] },
  later: { name: "Later", group: "Workshop marks", find: "clock time wait postpone parked", art: [disc("blue"), fill(oval(32, 32, 19.500), "paper"), line("M32 20v12l8 6", "ink", 4.2), disc("red", 2.6)] },
  one: { name: "One", group: "Workshop marks", find: "1 first number top choice", art: digit("M26 25l7-5v25M26 45h14", "blue", "navy") },
  two: { name: "Two", group: "Workshop marks", find: "2 second number", art: digit("M24 27c0-5 3.500-8 8-8s8 3 8 7.500C40 33 26 38 24 45h17", "violet", "plum") },
  three: { name: "Three", group: "Workshop marks", find: "3 third number", art: digit("M24 23c2-3 5-4 8-4 5 0 8 2.500 8 6s-3 6.500-8 6.500c5 0 9 2 9 6.500s-4 7.500-9 7.500c-4 0-7-1.500-9-4.500", "green", "leaf") },
} satisfies Record<string, Sticker>;

export type StickerName = keyof typeof STICKERS;
export const STICKER_NAMES = Object.keys(STICKERS) as readonly StickerName[];
export const stickerOf = (name: unknown): Sticker | null => (typeof name === "string" && Object.hasOwn(STICKERS, name) ? STICKERS[name as StickerName] : null);
/** The grid a sticker is drawn on, and the white edge round it, in the grid's units. */
export const STICKER_GRID = 64, STICKER_EDGE = 6, STICKER_PAPER = C.paper;
