// One look for new posts, from what was listed to what is told and kept: core/step.ts `settle` for a watch that waits for them. Pure.
import type { Power } from "../../core/backgroundLimits";
import { settle, type Settled } from "../core/step";
import type { Memory, PostsFound, Reading, Watch } from "../core/types";
import type { Before, Listed } from "./load";
import { foundOf, knownOf, newPosts } from "./posts";

/** What the last good look knew, or nothing at the first look of a watch: then nothing is news, however much the site has. */
export const knownBefore = (w: Watch, memory: Memory | undefined): Before | undefined => (w.met === undefined || !memory?.posts ? undefined : { known: memory.posts, ...(w.lastOkAt !== undefined ? { okAt: w.lastOkAt } : {}) });

/** Headlines kept as the page's lines, for the log and the last checks. */
const LINES = 60;

export function settlePosts(w: Watch, memory: Memory | undefined, got: Extract<Listed, { ok: true }>, o: { now: number; ms: number; power?: Power }): Settled {
  const had = knownBefore(w, memory);
  const { fresh, known, gap } = had && !got.same ? newPosts(got.posts, had.known, { page: got.from.from === "page", ...(had.okAt !== undefined ? { okAt: had.okAt } : {}), ...(got.first !== undefined ? { first: got.first } : {}) }) : { fresh: [], known: knownOf(got.posts), gap: false };
  const posts: PostsFound | undefined = foundOf(fresh, gap), titles = posts?.list.map((p) => p.title) ?? [];
  const now: Reading = { url: got.url, title: got.title, lines: known.slice(0, LINES).map((k) => k.title), extra: [], data: [], password: false, via: got.via };
  const s = settle(w, posts ? { diff: { added: titles, gone: [], worth: true } } : {}, now, posts ? { met: true, fresh: true, ...(titles[0] ? { quote: titles[0] } : {}) } : { met: false }, o);
  const matched = s.check.result === "match" ? posts : undefined;
  const { memory: kept, ...rest } = s;
  return {
    ...rest,
    watch: { ...s.watch, posts: got.from, ...(matched && s.watch.lastMatch ? { lastMatch: { ...s.watch.lastMatch, posts: matched } } : {}) },
    events: s.events.map((e) => (e.kind === "match" && matched ? { ...e, posts: matched } : e)),
    // Nothing is different: what is known stays as it is.
    ...(kept && !got.same ? { memory: { ...kept, posts: known } } : {}),
  };
}
