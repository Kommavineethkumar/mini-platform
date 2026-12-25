// A map of your code (Labs, `labsCodeMap`): the words the parts of this folder share. No imports, so each part is tested alone.

/** What is drawn: one file with what it uses and what uses it, or the files of a folder ("" is the whole workspace folder). */
export type Ask = { kind: "file" | "folder"; path: string };
/** At most this many cards; past that each card is a folder. */
export const MAX_CARDS = 60;

/** A file with what was read of it. */
export interface CodeFile { path: string; /** What it hands to other files, by name, in order. */ names: string[]; /** The files it uses. */ uses: string[]; /** The packages it uses that are not in the folder. */ outside: string[] }
export interface Gathered { ask: Ask; files: CodeFile[]; /** What was left out, in words, or null. */ note: string | null }

export interface Box { x: number; y: number; w: number; h: number }
export type Tint = "progress" | "ok" | "private" | "accent" | "neutral";
/** One card. `as`: a file, a folder that stands for its files, or the packages from outside a folder's files use. */
export interface Card extends Box { as: "file" | "folder" | "outside"; path: string; title: string; sub: string; tint: Tint; /** The frame it is in, by its place in the list; -1 when there are none. */ frame: number; /** The file the map was asked for. */ main?: boolean }
export interface Frame extends Box { path: string; title: string; tint: Tint }
/** An arrow from a card to one it uses. `via`: the points it goes through, so it runs between the cards. */
export interface Arrow { from: number; to: number; /** Part of a circle: files that use each other, round and round. */ circle?: boolean; /** They use each other: a head at both ends. */ both?: boolean; via: [number, number][] }
export interface Drawing { title: string; /** How many files were read for it. */ files: number; cards: Card[]; frames: Frame[]; arrows: Arrow[]; circles: number; w: number; h: number; /** Each card is a folder. */ byFolder: boolean; note: string | null }

export const dirOf = (p: string): string => p.slice(0, Math.max(0, p.lastIndexOf("/")));
export const nameOf = (p: string): string => p.slice(p.lastIndexOf("/") + 1);
export const many = (n: number, one: string, more = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`;
