// Make a PDF smaller (Labs): one PDF, from opening it to its smaller copy. It is read and gone through once, then every
// picture is written in all the sizes worth having, one or two at a time. After that any wish is answered at once, with the
// size the copy really has: what is shown and what is saved are the same file.
import { mini } from "@mini/sdk";
import { formatBytes } from "../core";
import { MOST_ALL, MOST_FILE } from "../pdfpages/deck";
import { arrange } from "../pdfpages/pdf/arrange";
import { PdfProblem, type Pieces, type Stream } from "../pdfpages/pdf/objects";
import { PdfFile } from "../pdfpages/pdf/open";
import { readAll, Stopped } from "../pdfpages/read";
import { pathSafety, WORKSPACE } from "../policy";
import { shelf } from "../sendready/useWork";
import { cutInto } from "./cut";
import { fitted, lightest, sizeOf, upTo, worstOf, type Choice } from "./fit";
import { pictureOf, rewritten, type Known } from "./pdf/pictures";
import { tidy, type Tidied } from "./pdf/tidy";
import { walkPages } from "./pdf/walk";
import { heavy, worthIt, type Found, type Line, type Plan, type Want } from "./plan";
import { SCREEN_LOSS, type Kind, type Rung } from "./pixels/crunch";
import { breathe, crunchPicture, lanes } from "./pixels/crunchers";

/** Written pictures held in memory. The ones that no longer fit are made again when they are needed. */
const ROOM = 96 * 1024 * 1024;
/** From here on a picture is only black and white. */
const INK = 40;
const MOST_PARTS = 6;

interface Sort { num: number; stream: Stream; known?: Known; left?: string; kind?: Kind; pages: number[]; cover: number; dots: number; rungs: Omit<Rung, "bytes">[] }
export interface Output { pieces: Pieces; pages: number }

/** Lets the window breathe between steps, and says whether the work is still wanted. */
const stepper = (go: () => boolean) => { let last = performance.now(); return async () => { if (performance.now() - last > 12) { await breathe(); last = performance.now(); } return go(); }; };

export class Book {
  private readonly held = shelf(ROOM);
  private readonly plans = new Map<string, Plan>();
  /** Every picture was looked at. */
  ready = false;
  private constructor(readonly path: string, readonly size: number, readonly source: Uint8Array, readonly file: PdfFile, private readonly tidied: Tidied, private readonly sorts: Sort[]) {}

  get pages(): number { return this.file.pages.length; }
  get signed(): boolean { return this.tidied.signed; }
  get archive(): boolean { return this.tidied.archive !== undefined; }
  get lines(): Line[] { return heavy(this.tidied.weights, this.sorts.map((one): Found => ({ kind: one.kind, pages: one.pages, bytes: one.stream.bytes.length, full: one.cover > 0.8, ...(one.known?.picture.drawn ? { dots: (one.known.picture.w / Math.max(1, one.known.picture.drawn.w)) * 72 } : {}), ...(one.left ? { left: one.left } : {}) })), this.pages); }

  /** `held`: bytes other PDFs take already. `far` goes from 0 to 1. */
  static async open(path: string, held: number, go: () => boolean, far: (share: number) => void): Promise<Book> {
    const { blocked, reason } = pathSafety(path);
    if (blocked) throw new PdfProblem("none", reason ?? "This path is blocked.");
    const now = await mini.fs.stat(`${WORKSPACE}/${path}`);
    if (now.exists === false || now.kind !== "file") throw new PdfProblem("none", "It is no longer in this folder.");
    if (now.size > MOST_FILE) throw new PdfProblem("large", `It is ${formatBytes(now.size)}. Files can make PDFs up to ${formatBytes(MOST_FILE)} smaller.`);
    if (held + now.size > MOST_ALL) throw new PdfProblem("large", `All PDFs together can be ${formatBytes(MOST_ALL)} at most.`);
    return Book.of(path, await readAll(path, now.size, go, (share) => far(share * 0.6)), go, (share) => far(0.6 + share * 0.4));
  }
  static async of(path: string, source: Uint8Array, go: () => boolean, far: (share: number) => void = () => {}): Promise<Book> {
    let file: PdfFile;
    try { file = new PdfFile(source); }
    catch (e) { throw e instanceof PdfProblem && e.kind === "locked" ? new PdfProblem("locked", "It is locked, with a password or against changes. Save it without the lock first, then make it smaller.") : e; }
    const rest = stepper(go), count = Math.max(1, file.pages.length), walked = await walkPages(file, rest, (page) => far((page / count) * 0.6)), tidied = walked && await tidy(file, source, rest);
    if (!walked || !tidied) throw new Stopped();
    if (tidied === "loose") {
      // Its pages are put in order first, and the rest is as for any other.
      const mended = arrange(file.pages.map((_, page) => ({ file, page, turn: 0 as const })), path.slice(path.lastIndexOf("/") + 1).replace(/\.pdf$/i, "")).pieces.all(), book = await Book.of(path, mended, go, far);
      return new Book(path, source.length, source, book.file, book.tidied, book.sorts);
    }
    // What says how much of another picture shows is no picture of its own.
    const veils = new Set(tidied.pictures.flatMap(({ stream }) => { const veil = stream.dict.get("SMask"); return veil && typeof veil === "object" && "num" in veil ? [veil.num] : []; }));
    const sorts: Sort[] = [];
    for (const { num, stream, also } of tidied.pictures) {
      if (!(await rest())) throw new Stopped();
      const seen = [num, ...also].map((one) => walked.pictures.get(one)).filter((one) => !!one), pages = [...new Set(seen.flatMap((one) => [...one.pages]))].sort((a, b) => a - b);
      // On a page that could not be read through it may be drawn larger than is known.
      const sure = seen.length > 0 && !pages.some((page) => walked.unsure.has(page)), drawn = sure ? { w: Math.max(...seen.map((one) => one.w)), h: Math.max(...seen.map((one) => one.h)) } : undefined;
      const known = pictureOf(file, stream, drawn, veils.has(num));
      sorts.push({ num, stream, pages, cover: Math.max(0, ...seen.map((one) => one.cover)), rungs: [], ...("left" in known ? { left: known.left, dots: 0 } : { known, dots: known.picture.w * known.picture.h }) });
    }
    return new Book(path, source.length, source, file, tidied, sorts);
  }

  /** Every picture in all its sizes. `far`: how many are done, of how many. */
  async crunch(go: () => boolean, far: (done: number, all: number) => void): Promise<void> {
    if (this.ready) return;
    const todo = this.sorts.filter((one) => one.known && !one.kind), waiting = [...todo], most = Math.max(0, ...todo.map((one) => one.dots));
    let done = 0;
    const lane = async () => {
      for (let one = waiting.shift(); one && go(); one = waiting.shift()) {
        // One the size of a stamp in bytes gives nothing back.
        const made = one.known && one.stream.bytes.length > 1500 ? await crunchPicture(one.known.picture) : undefined;
        if (!go()) return;
        if (one.known && !made && one.stream.bytes.length > 1500) one.left = "odd";
        one.kind = made?.kind ?? "drawing";
        one.rungs = (made?.rungs ?? []).map(({ bytes, ...rung }) => { this.held.put(`${one.num} ${rung.key}`, bytes); return rung; });
        far(++done, todo.length);
      }
    };
    far(0, todo.length);
    await Promise.all(Array.from({ length: lanes(most) }, lane));
    if (!go()) throw new Stopped();
    this.ready = true;
  }

  private get choices(): Choice[] { return this.sorts.map(({ stream, rungs, cover }) => ({ cover, ways: [{ size: stream.bytes.length, loss: 0 }, ...rungs.map(({ size, loss, write }) => ({ loss, size: size + 60 + (write.palette ? write.palette.length * 2 : 0) }))] })); }
  /** The whole file with these. With `real` left out the pictures are only as long as they will be, which is enough to weigh it. */
  private async compose(picks: readonly number[], real?: ReadonlyMap<number, Uint8Array>): Promise<Pieces> {
    const streams = new Map<number, Stream>();
    let changed = false;
    for (const [i, one] of this.sorts.entries()) {
      const rung = one.rungs[picks[i] - 1];
      if (!rung || !one.known) continue;
      changed ||= rung.loss > 0;
      streams.set(one.num, rewritten(this.file, one.stream, { ...rung, bytes: real?.get(one.num) ?? new Uint8Array(rung.size) }, one.known.base));
    }
    return this.tidied.compose(streams, changed);
  }
  private async written(picks: readonly number[], go: () => boolean, far: (share: number) => void): Promise<Map<number, Uint8Array>> {
    const out = new Map<number, Uint8Array>();
    for (const [i, one] of this.sorts.entries()) {
      const rung = one.rungs[picks[i] - 1];
      if (!go()) throw new Stopped();
      if (!rung || !one.known) continue;
      const key = `${one.num} ${rung.key}`, bytes = this.held.get(key) ?? (await crunchPicture(one.known.picture, rung.key))?.rungs.find((made) => made.key === rung.key)?.bytes;
      if (!bytes || bytes.length !== rung.size) throw new Error("A picture in it could not be written again. Nothing was saved.");
      this.held.put(key, bytes);
      out.set(one.num, bytes);
      far((i + 1) / this.sorts.length);
    }
    return out;
  }

  /** The best that stays under `limit`, weighed as the file it becomes. */
  private async under(limit: number): Promise<{ picks: number[]; size: number } | undefined> {
    const { choices } = this, low = lightest(choices), bare = (await this.compose(low)).length - sizeOf(choices, low);
    for (let room = limit - bare, turn = 0; turn < 6; turn++) {
      const picks = fitted(choices, room);
      if (!picks) return undefined;
      const size = (await this.compose(picks)).length;
      if (size <= limit) return { picks, size };
      room -= size - limit + 64;
    }
    return undefined;
  }
  private async picksFor(want: Want): Promise<{ picks: number[]; size: number; over?: boolean }> {
    const { choices } = this, weighed = async (picks: number[]) => ({ picks, size: (await this.compose(picks)).length });
    if (want.way === "same") return weighed(upTo(choices, 0));
    if (want.way === "screen") return weighed(upTo(choices, SCREEN_LOSS));
    return await this.under(want.limit) ?? { ...await weighed(lightest(choices)), over: true };
  }

  /** What the wish comes to. Asked for once every picture was looked at. */
  async plan(want: Want): Promise<Plan> {
    const key = JSON.stringify(want), had = this.plans.get(key);
    if (had) return had;
    const plan = await this.work(want);
    this.plans.set(key, plan);
    return plan;
  }
  private async work(want: Want): Promise<Plan> {
    if (want.way === "form" && this.size <= want.limit) return { kind: "small", fits: true };
    const { picks, size, over } = await this.picksFor(want);
    const files = over ? await this.parts(want.limit) : undefined, parts = want.split && files;
    if (!parts && !worthIt(this.size, size)) return { kind: "small", fits: false };
    const used = parts ? parts.picks : picks, sum = parts ? parts.outputs.reduce((n, one) => n + one.pieces.length, 0) : size, worst = this.worst(used);
    const ink = new Set(this.sorts.flatMap((one, i) => ((one.rungs[used[i] - 1]?.loss ?? 0) >= INK && one.kind !== "photo" ? one.pages : [])));
    return { kind: "made", size: sum, ink: [...ink].sort((a, b) => a - b), same: worstOf(this.choices, used) === 0, ...(worst === undefined ? {} : { worst }), ...(over ? { over } : {}), ...(files ? { files: files.outputs.length } : {}), ...(parts ? { parts: true } : {}) };
  }
  /** The page that loses the most: small print that is still readable there is readable everywhere. */
  private worst(picks: readonly number[]): number | undefined {
    const lost = new Map<number, number>();
    for (const [i, one] of this.sorts.entries()) { const loss = one.rungs[picks[i] - 1]?.loss ?? 0; if (loss) for (const page of one.pages) lost.set(page, (lost.get(page) ?? 0) + loss * (0.15 + one.cover) * (one.kind === "print" || one.kind === "mixed" ? 1.5 : 1) + one.stream.bytes.length / 1e9); }
    return [...lost].sort((a, b) => b[1] - a[1])[0]?.[0];
  }

  // ---- in several files ----

  /** As few files as it takes for each to stay under `limit`, and then as good as they can be. */
  private async parts(limit: number, real?: { go: () => boolean; far: (share: number) => void }): Promise<{ picks: number[]; outputs: Output[] } | undefined> {
    const { choices, pages } = this, low = lightest(choices);
    if (pages < 2) return undefined;
    const least = (await this.compose(low)).length;
    for (let files = Math.max(2, Math.ceil(least / limit)); files <= Math.min(MOST_PARTS, pages); files++) {
      // The better they are the less evenly the pages may fall, so it is tried with less each time.
      for (const share of [0.97, 0.9, 0.8, 0.65]) {
        const found = await this.under(limit * files * share), picks = found?.picks;
        if (!picks) break;
        const whole = new PdfFile((await this.compose(picks)).all()), piece = (from: number, to: number) => arrange(Array.from({ length: to - from }, (_, i) => ({ file: whole, page: from + i, turn: 0 as const })), "").pieces.length;
        const cuts = cutInto(pages, files, limit - 400, piece);
        if (!cuts) continue;
        const from = real ? new PdfFile((await this.compose(picks, await this.written(picks, real.go, real.far))).all()) : whole, title = this.path.slice(this.path.lastIndexOf("/") + 1).replace(/\.pdf$/i, "");
        const outputs = cuts.map(([a, b], i): Output => ({ pages: b - a, pieces: arrange(Array.from({ length: b - a }, (_, k) => ({ file: from, page: a + k, turn: 0 as const })), `${title}, ${i + 1} of ${cuts.length}`).pieces }));
        if (outputs.every(({ pieces }) => pieces.length <= limit)) return { picks, outputs };
      }
    }
    return undefined;
  }

  /** What is saved for this wish: one file, or its parts. */
  async make(want: Want, go: () => boolean, far: (share: number) => void): Promise<Output[]> {
    const plan = await this.plan(want);
    if (plan.kind !== "made") throw new Error("It is as small as it gets.");
    const parts = plan.parts ? await this.parts(want.limit, { go, far }) : undefined;
    if (parts) return parts.outputs;
    const { picks } = await this.picksFor(want);
    return [{ pieces: await this.compose(picks, await this.written(picks, go, far)), pages: this.pages }];
  }
  /** The file as it will be, in one, to be looked at. */
  async look(want: Want, go: () => boolean): Promise<Pieces> {
    const plan = await this.plan(want), picks = plan.kind === "made" && plan.parts ? (await this.parts(want.limit))?.picks : (await this.picksFor(want)).picks;
    if (!picks) throw new Error("There is nothing to compare.");
    return this.compose(picks, await this.written(picks, go, () => {}));
  }
}
