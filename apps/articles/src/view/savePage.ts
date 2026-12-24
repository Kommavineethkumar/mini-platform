// Saving a page with its pictures, so that it can be read without a connection.
//
// The words are kept first and the pictures after them, one at a time. A page is readable from its first second, and one that was
// interrupted (Articles was closed, the connection went) says `pending` and is finished the next time it is seen.
import { mini } from "@mini/sdk";
import { blocksFromHtml, blocksText, countWords } from "../core/blocks";
import { articleFromPage } from "../core/extract";
import { blocksToKeep, playsBlocks } from "../core/plays";
import { KEYS, LIMITS, type Actions, type Block, type Post, type SavedPage, type Site } from "../core/types";
import { keepable } from "./pictures";

const call = <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Actions[K]["output"]> => mini.call<Actions[K]["output"]>(action, input);

export interface WholePost { title: string; byline?: string; site?: string; blocks: Block[] }

/** A page with less than this has nothing to read: a login, an error, or an empty shell its script would have filled. */
const NOTHING = 25;

/** Reads the page at an address and answers its article. Throws a sentence for a person when there is nothing to read. */
export async function wholePost(url: string): Promise<WholePost> {
  const page = await call("articles.page.fetch.v1", { url });
  const { title, byline, site, blocks, readable } = articleFromPage(page.html, page.url || url);
  if (!readable && countWords(blocksText(blocks)) < NOTHING) {
    throw new Error("There is nothing to read on that page. It may need you to sign in, or it may only work in a browser. Open it in the Browser instead.");
  }
  return { title, ...(byline ? { byline } : {}), ...(site ? { site } : {}), blocks };
}

export interface SaveInput {
  url: string;
  title?: string;
  byline?: string;
  site?: string;
  fromPost?: { siteId: string; id: string };
  /** Kept by Articles itself, not by the person. */
  auto?: boolean;
  /** What to keep. Without it the page is fetched and read. */
  blocks?: Block[];
}
export type SaveStep = (step: { pictures: number; of: number }) => void;
export interface SaveOptions {
  /** Waited for before each picture, so that quiet work can stand still while nobody is looking. */
  gate?: () => Promise<void>;
}

/** Bytes of text one saved page may take. A stored value holds 1 MB, and the worker writes a little around the blocks. */
const BODY_BYTES = 900_000;

/** The blocks with a number, from 1, on each picture that will be kept, and the address behind each number. */
export function numberPictures(blocks: readonly Block[]): { blocks: Block[]; pictures: string[]; found: number } {
  const place = new Map<string, number>();
  const numbered = blocks.map((b): Block => {
    if (b.t !== "img") return b;
    const { pic: _, ...rest } = b;
    let n = place.get(b.src);
    if (n === undefined) { n = place.size + 1; place.set(b.src, n); }
    return n <= LIMITS.picturesPerPage ? { ...rest, pic: n } : rest;
  });
  return { blocks: numbered, pictures: [...place.keys()].slice(0, LIMITS.picturesPerPage), found: place.size };
}

/** As many blocks from the start as fit in one stored value. */
export function fitBody(blocks: readonly Block[], max = BODY_BYTES): Block[] {
  const measure = new TextEncoder();
  const all = blocks.slice(0, LIMITS.blocks);
  let bytes = 2;
  for (let i = 0; i < all.length; i++) {
    bytes += measure.encode(JSON.stringify(all[i])).length + 1;
    if (bytes > max) return [...all.slice(0, i), { t: "p", spans: [{ text: "This page is too long to keep whole. The rest is on the site.", i: true }] }];
  }
  return all;
}

const codeOf = (e: unknown): string => (e && typeof e === "object" && typeof (e as { code?: unknown }).code === "string" ? (e as { code: string }).code : "");

/** Fetches, redraws and keeps pictures in order, from the `from`th on, then says the page is done. */
async function keepPictures(page: SavedPage, pictures: readonly string[], there: ReadonlySet<number>, on?: SaveStep, opts: SaveOptions = {}): Promise<SavedPage> {
  const id = page.id, of = pictures.length;
  // The next few are fetched while one is written.
  const ahead = new Map<number, ReturnType<typeof keepable>>();
  let refused = 0, kept = page.pictures;
  on?.({ pictures: there.size, of });
  for (let i = 0; i < of; i++) {
    if (there.has(i + 1)) continue;
    await opts.gate?.();
    for (let k = i; k < Math.min(of, i + 3); k++) {
      const src = pictures[k];
      if (src && !ahead.has(k) && !there.has(k + 1)) ahead.set(k, keepable(src));
    }
    const p = await ahead.get(i);
    ahead.delete(i);
    if (p) {
      try {
        await call("articles.saved.picture.v1", { id, n: i + 1, src: p.src });
        refused = 0;
        kept++;
      } catch (e) {
        // The page was removed meanwhile, or storage is full: the words are safe, and trying the rest would fail the same way.
        if (codeOf(e) === "not_found") throw new Error("That page is no longer saved.");
        if (++refused >= 3) break;
      }
    } else if (typeof navigator !== "undefined" && navigator.onLine === false) {
      // Not this picture's fault: the page stays unfinished, and finishPending goes on when there is a connection again.
      return { ...page, pictures: kept, pending: true };
    }
    on?.({ pictures: Math.max(there.size, i + 1), of });
  }
  return (await call("articles.saved.done.v1", { id })).page;
}

/** Saves under way in this window, by address and by id, so that two presses do not fetch everything twice. */
const saving = new Map<string, Promise<SavedPage>>();
const finishing = new Map<string, Promise<SavedPage>>();

function once(map: Map<string, Promise<SavedPage>>, key: string, work: () => Promise<SavedPage>): Promise<SavedPage> {
  let p = map.get(key);
  if (!p) {
    p = work().finally(() => { map.delete(key); });
    map.set(key, p);
  }
  return p;
}

/** Keeps a page: its words at once, then its pictures. `on` hears how many pictures are done; one that fails keeps its caption. */
export function savePage(input: SaveInput, on?: SaveStep, opts?: SaveOptions): Promise<SavedPage> {
  return once(saving, input.url, async () => {
    const read = input.blocks?.length ? null : await wholePost(input.url);
    const title = input.title || read?.title || input.url;
    const site = input.site || read?.site, byline = input.byline || read?.byline;
    const { blocks, pictures, found } = numberPictures(fitBody(input.blocks?.length ? input.blocks : read?.blocks ?? []));
    const { page } = await call("articles.saved.put.v1", {
      url: input.url, title, ...(site ? { site } : {}), ...(byline ? { byline } : {}), blocks, picturesFound: found, ...(input.fromPost ? { fromPost: input.fromPost } : {}), ...(input.auto ? { auto: true } : {}),
    });
    return once(finishing, page.id, () => keepPictures(page, pictures, new Set(), on, opts));
  });
}

/** Goes on with a page whose pictures were interrupted. Answers the page as it is when there is nothing left to do. */
export function finishPending(page: SavedPage, body: { blocks: readonly Block[] }, on?: SaveStep, opts?: SaveOptions): Promise<SavedPage> {
  if (!page.pending) return Promise.resolve(page);
  return once(finishing, page.id, async () => {
    const pictures: string[] = [];
    for (const b of body.blocks) if (b.t === "img" && b.pic && !pictures[b.pic - 1]) pictures[b.pic - 1] = b.src;
    // The Browser hands over the pictures it could draw, in any order, so each one is looked for.
    const there = new Set<number>();
    for (let n = 1; n <= pictures.length; n++) if (await mini.kv.get(KEYS.savedPic(page.id, n)).catch(() => null)) there.add(n);
    return keepPictures(page, Array.from(pictures, (s) => s ?? ""), there, on, opts);
  });
}

// ------------------------------------------------------------------ ready without a connection

export interface OfflineKeeper {
  /** Queues a site's new posts. A site that is not kept offline, and posts that are old, read or saved already, are passed by. */
  add(site: Site, posts: readonly Post[]): void;
  /** Ends the work after the picture in hand. */
  stop(): void;
  /** Resolves when nothing is queued or being saved. */
  idle(): Promise<void>;
}

export interface OfflineOptions {
  /** A page was kept. */
  onSaved?: (page: SavedPage, post: Post) => void;
  /** Posts of one site kept each time it is added. */
  perSite?: number;
  /** Milliseconds between two pages, so that a site is not asked for everything at once. */
  pause?: number;
  /** Calls back with whether Articles is on screen, now and on every change; answers how to stop. */
  watch?: (cb: (active: boolean) => void) => () => void;
}

/**
 * Keeps the new posts of sites that asked for it, one page at a time, only while Articles is on screen. A post its site sends in
 * part is read from its page; when that fails, what the site sent is kept, unless that was only a headline and its first lines. A post that cannot be kept is not tried again this visit.
 */
export function offlineKeeper(opts: OfflineOptions = {}): OfflineKeeper {
  const { perSite = 10, pause = 1500, watch = (cb) => mini.onActive(cb) } = opts;
  const queue: { site: Site; post: Post }[] = [];
  const known = new Set<string>();
  let active = false, stopped = false;
  let running: Promise<void> | null = null;
  let wake: (() => void)[] = [];
  let failures = 0;

  const unwatch = watch((a) => { active = a; if (a) { for (const w of wake) w(); wake = []; } });
  const gate = async () => {
    while (!active && !stopped) await new Promise<void>((r) => { wake.push(r); });
    if (stopped) throw new Error("stopped");
  };

  async function keep(site: Site, post: Post) {
    const { body } = await call("articles.post.get.v1", { siteId: site.id, id: post.id });
    let blocks = body?.html ? blocksFromHtml(body.html, post.url || site.home) : [];
    let byline = post.author;
    // The page of a video is a player with the site around it: what its site sent is kept, and nothing else can be.
    if (post.plays) blocks = blocksToKeep(playsBlocks(post.plays, blocks), post.url);
    else if (post.partial || body?.cut || !blocks.length) {
      try {
        const whole = await wholePost(post.url);
        if (post.bare || countWords(blocksText(whole.blocks)) > countWords(blocksText(blocks))) { blocks = whole.blocks; byline ||= whole.byline; }
      } catch (e) { if (post.bare || !blocks.length) throw e; } // first lines from the site's page are no copy of a post
    }
    const page = await savePage({ url: post.url, title: post.title, site: site.title, ...(byline ? { byline } : {}), blocks, fromPost: { siteId: site.id, id: post.id }, auto: true }, undefined, { gate });
    opts.onSaved?.(page, post);
  }

  function start() {
    if (!running && queue.length && !stopped) running = run().finally(() => { running = null; start(); });
  }

  async function run() {
    for (let next = queue.shift(); next; next = queue.shift()) {
      try {
        await gate();
        await keep(next.site, next.post);
        failures = 0;
      } catch {
        // Quiet work fails quietly. Three in a row is a missing connection, not three bad pages.
        if (stopped) return;
        if (++failures >= 3) { queue.length = 0; failures = 0; return; }
      }
      if (queue.length) await new Promise((r) => { setTimeout(r, pause); });
    }
  }

  return {
    add(site, posts) {
      if (stopped || !site.offline) return;
      let n = 0;
      for (const post of posts) {
        const key = `${site.id}:${post.id}`;
        if (n >= perSite || post.siteId !== site.id || post.old || post.readAt || post.savedId || known.has(key) || !/^https?:\/\//i.test(post.url)) continue;
        known.add(key);
        queue.push({ site, post });
        n++;
      }
      start();
    },
    stop() { stopped = true; queue.length = 0; unwatch(); for (const w of wake) w(); wake = []; },
    idle: () => running ?? Promise.resolve(),
  };
}
