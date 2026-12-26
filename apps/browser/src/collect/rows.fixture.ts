// Rows of a page, for the tests beside this.
import type { Raw, RawFile, RawPicture, Scan } from "./scan";

export const file = (u: string, t = "", o: Partial<RawFile> = {}): RawFile => ({ k: "f", u: `https://a.example/${u}`, t, more: "", row: "", d: "", type: "", list: false, ...o });
export const picture = (u: string, t = "", o: Partial<RawPicture> = {}): RawPicture => ({ k: "i", u: `https://a.example/${u}`, from: [], link: "", w: 480, h: 320, t, row: "", ...o });
export const scan = (items: Raw[], o: Partial<Scan> = {}): Scan => ({ url: "https://a.example/course", title: "Course", head: "", items, small: 0, streams: 0, cut: false, ...o });
