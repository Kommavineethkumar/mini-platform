// Tide (command.html#tide): "source is colour plus a word". Under the Tide lab a notice an app raised says which app it came
// from, in words ("From Notes") with a small mark in that app's hue (the same stable hue Glide gives its cards,
// `appHue` in state/glide.ts), so an app's notice never reads as Mini's own and the person can tell two apps apart at a
// glance. Mini's own notices carry no mark. While anyone else may be looking (Glance-safe) the notice already says only
// "Notes sent a notice", so it carries no mark either. This only shows: it never times, hides, answers or runs anything.
import "./tideSource.css";
import type { VNode } from "preact";
import { appHue } from "../state/glide";
import type { NoticeSource } from "../state/store";

/** What the mark shows: the app's name and its hue. */
export interface SourceMark { name: string; hue: number }

/** A name that reads as Mini itself ("Mini", "MINI ", "Mini.") would let an app's notice pass for Mini's own. */
const readsAsMini = (name: string) => name.replace(/[^\p{L}\p{N}]/gu, "").toLowerCase() === "mini";

/**
 * The mark for a notice, or none for Mini's own. `from`: the app's name as the notice gave it; `source`: the app (and pane)
 * that raised it; `nameOf`: the installed app's name by id. An app whose name reads as Mini is named by its id instead.
 */
export function noticeSourceMark(t: { from?: string; source?: NoticeSource }, nameOf: (appId: string) => string | undefined): SourceMark | undefined {
  const app = t.source?.app;
  if (app === "core") return undefined;
  const given = (t.from ?? (app ? nameOf(app) : undefined) ?? app)?.trim();
  if (!given) return undefined;
  const name = readsAsMini(given) && app && !readsAsMini(app) ? app : given;
  return { name, hue: appHue(app ?? given) };
}

/** The mark itself: a dot in the app's hue (never alone: the words follow it) and "From <name>". */
export function SourceMarkView({ mark }: { mark: SourceMark }) {
  return (
    <span class="tide-src" data-tide-src="" style={{ "--src-hue": String(mark.hue) }}>
      <span class="tide-src-dot" aria-hidden="true" />From {mark.name}
    </span>
  );
}

// The toast stack compares a toast's `sub` by value to know when to measure again (ui/kit toasts.tsx `contentKey`), and the
// shell rebuilds its toasts on every render: one element per notice, made again only when its mark changes.
const kept = new WeakMap<object, { key: string; node: VNode }>();

/** The toast's `sub` for a notice: the same element for as long as its mark is the same. */
export function sourceSub(notice: object, mark: SourceMark | undefined): VNode | undefined {
  if (!mark) { kept.delete(notice); return undefined; }
  const key = `${mark.hue}\u0000${mark.name}`;
  const had = kept.get(notice);
  if (had?.key === key) return had.node;
  const node = <SourceMarkView mark={mark} />;
  kept.set(notice, { key, node });
  return node;
}
