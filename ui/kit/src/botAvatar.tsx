// A bot's face: one of Mini's bot icons (botIcons.ts) with a badge that says what the bot is doing. For someone who chose the Classic
// icons (<html data-icon-pack="classic">) it is a small orb drawn from the bot's seed, with a ring and a badge; the stylesheet picks
// between the two, so a change of icons redraws every bot at once. The same seed draws the same face in every app. A glyph, a picture or
// an icon drawn for this bot can stand in for it.
// CSS in tokens.css (.mini-bot…): every colour is a theme token turned by the bot's hue, every animation is opacity or
// transform, and every loop stops under Reduce Motion and while the frame is hidden.
import type { JSX } from "preact";
import { BOT_ICON_ANY, botIconHue, type BotIconName, botIconUrl, isBotIcon } from "./botIcons";

// ------------------------------------------------------------------------------------------------ the look

/** One soft shape of the orb: its centre and reach as percentages of the mask, and how far its hue turns from the bot's. */
export interface BotOrbShape { x: number; y: number; r: number; shift: number }
/** What a seed draws: the bot's hue (0-359) and three soft shapes. */
export interface BotOrb { hue: number; shapes: readonly [BotOrbShape, BotOrbShape, BotOrbShape] }

/** FNV-1a over the seed's UTF-16 units. */
function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
/** mulberry32: a small generator, so one seed gives the same numbers on every machine. */
function numbersFrom(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const wrapHue = (hue: number): number => ((Math.floor(hue) % 360) + 360) % 360;

/**
 * The look a seed draws. Pure: the same seed gives the same look everywhere.
 * A chosen `hue` replaces the seed's hue and leaves the shapes alone, so recolouring a bot does not redraw it.
 */
export function botLook(seed: string, hue?: number): BotOrb {
  const next = numbersFrom(hash32(seed));
  const between = (min: number, max: number) => Math.round(min + next() * (max - min));
  const seeded = Math.floor(next() * 360);
  const side = next() < 0.5 ? -1 : 1;
  const angle = next() * Math.PI * 2;
  const at = (a: number, reach: number) => ({ x: Math.round(50 + Math.cos(a) * reach), y: Math.round(50 + Math.sin(a) * reach) });
  // A deep shape near one edge, a light one roughly opposite it, and a small accent somewhere between.
  const deep = { ...at(angle, between(26, 38)), r: between(55, 75), shift: side * between(20, 50) };
  const lite = { ...at(angle + (between(140, 220) * Math.PI) / 180, between(22, 34)), r: between(45, 65), shift: -side * between(10, 35) };
  const accent = { ...at(next() * Math.PI * 2, between(8, 30)), r: between(22, 38), shift: side * between(60, 95) };
  return { hue: hue !== undefined && Number.isFinite(hue) ? wrapHue(hue) : seeded, shapes: [deep, lite, accent] };
}

/** A seed that had to move on from another bot's ("tpl:morning~2") keeps the hue it moved to, so two alike are told apart. */
const MOVED_ON = /~\d+$/;
/**
 * The icon a bot wears and its hue. `icon` names one of Mini's bot icons; without one (or with a name this Mini does not know) the seed
 * picks one of the few that stand for no job. The hue is the chosen one, else the icon's own, else the seed's.
 */
export function botMark(seed: string, hue?: number, icon?: string): { icon: BotIconName; hue: number } {
  const own = isBotIcon(icon), name = own ? icon : (BOT_ICON_ANY[hash32(`${seed}/icon`) % BOT_ICON_ANY.length] as BotIconName);
  const chosen = hue !== undefined && Number.isFinite(hue);
  return { icon: name, hue: chosen ? wrapHue(hue) : own && !MOVED_ON.test(seed) ? botIconHue(name) : botLook(seed).hue };
}

// ------------------------------------------------------------------------------------------------ the states

export const BOT_AVATAR_STATES = ["idle", "thinking", "working", "needs-you", "trouble", "paused"] as const;
/**
 * What a bot is doing: nothing, waiting on the model, running a tool or step, waiting on the person,
 * in trouble (its last run failed, its circuit is open, or failed work is waiting), or switched off.
 */
export type BotAvatarState = (typeof BOT_AVATAR_STATES)[number];

type Ring = "dots" | "arc" | "solid" | "notched";
type Badge = "think" | "work" | "dot" | "alert" | "pause";

// Every state has its own shape, so it reads without colour and without motion.
const RING: Record<BotAvatarState, Ring | undefined> = { idle: undefined, thinking: "dots", working: "arc", "needs-you": "solid", trouble: "notched", paused: undefined };
const BADGE: Record<BotAvatarState, Badge | undefined> = { idle: undefined, thinking: undefined, working: undefined, "needs-you": "dot", trouble: "alert", paused: "pause" };
// A flat disc has no ring, so the dot carries all of it.
const FLAT_BADGE: Record<BotAvatarState, Badge | undefined> = { ...BADGE, thinking: "think", working: "work" };

const STATE_WORDS: Record<BotAvatarState, string> = { idle: "", thinking: "thinking", working: "working", "needs-you": "needs you", trouble: "has a problem", paused: "paused" };
/** A state in plain words ("needs you"); empty for idle, which needs no saying. */
export function botStateWords(state: BotAvatarState): string { return STATE_WORDS[state]; }
/** What an avatar standing alone is called: "Scout, working"; just "Scout" when idle. */
export function botAvatarLabel(name: string, state: BotAvatarState): string {
  const words = STATE_WORDS[state];
  return words ? `${name}, ${words}` : name;
}

// ------------------------------------------------------------------------------------------------ the component

/** Sizes by name, in pixels. Any whole number of pixels from 16 up works too. */
export const BOT_AVATAR_SIZES = { xs: 16, sm: 20, md: 28, lg: 40, xl: 64, hero: 96 } as const;
export type BotAvatarSize = keyof typeof BOT_AVATAR_SIZES;
/** Up to this size the avatar is a flat disc with a state dot; above it the artwork and the ring are drawn. */
export const BOT_AVATAR_FLAT_MAX = 24;
const MIN_SIZE = BOT_AVATAR_SIZES.xs;
/** From this size the idle bot breathes: only where the person is looking at one bot, never in a list. */
const HERO_MIN = BOT_AVATAR_SIZES.xl;

export interface BotAvatarProps {
  /** What the artwork is drawn from; a bot's id unless it chose another. */
  seed: string;
  /** A chosen hue (0-359) in place of the seed's. */
  hue?: number | undefined;
  /** One character or emoji in place of the artwork. */
  glyph?: string | undefined;
  /** Which of Mini's bot icons it wears (botIcons.ts). Left out: one picked by the seed. */
  icon?: string | undefined;
  /** A picture in place of the artwork and the glyph. */
  src?: string | undefined;
  /** `src` is an icon drawn for this bot: it keeps its own outline, where a photo is cut round. */
  drawn?: boolean | undefined;
  /** Always the orb: for something that is not a bot (a helper of a run) and only borrows its colour. */
  orb?: boolean | undefined;
  state?: BotAvatarState | undefined;
  size?: BotAvatarSize | number | undefined;
  /** The bot's name, where the avatar stands alone. Beside a visible name leave it out: the avatar is then hidden from assistive tech. */
  label?: string | undefined;
  class?: string | undefined;
  style?: JSX.CSSProperties | undefined;
}

function BadgeMark({ kind, flat }: { kind: Badge; flat: boolean }) {
  return (
    <span class="mini-bot-badge" aria-hidden="true">
      <svg viewBox="0 0 12 12" aria-hidden="true" focusable="false">
        {kind === "dot" && <circle class="fill" cx="6" cy="6" r="4.4" />}
        {kind === "think" && <circle class="line" cx="6" cy="6" r="3.3" />}
        {kind === "work" && <circle class="line arc" cx="6" cy="6" r="3.3" pathLength="100" />}
        {kind === "alert" && <path class="fill" d="M6 .6 11.4 6 6 11.4 .6 6Z" />}
        {kind === "alert" && !flat && <path class="cut" d="M6 3.4v3M6 8.5v.1" />}
        {kind === "pause" && <path class="fill" d="M2.8 2.2h2.4v7.6H2.8zM6.8 2.2h2.4v7.6H6.8z" />}
      </svg>
    </span>
  );
}

/**
 * The one character a disc has room for: the first of `glyph` as a person sees it, so an emoji made of several code
 * points stays whole. The same rule as `firstGrapheme` of `@mini/types`, which the kit does not depend on; callers
 * already send one character, and this keeps a longer one (a widget row may carry up to 16) from spilling over the disc.
 */
function firstMark(glyph: string | undefined): string {
  const s = (glyph ?? "").trim();
  if (!s) return "";
  if (typeof Intl === "undefined" || typeof Intl.Segmenter !== "function") return Array.from(s)[0] ?? "";
  for (const part of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s)) return part.segment;
  return "";
}

/**
 * A bot's avatar. Beside a visible name it is decoration; give it a `label` where it stands alone.
 * State changes are not announced from here (a screen can show one bot many times): the bot's header says them once.
 */
export function BotAvatar({ seed, hue, glyph, icon, src, drawn, orb, state = "idle", size = "md", label, class: cls, style }: BotAvatarProps): JSX.Element {
  const px = Math.max(MIN_SIZE, Math.round(typeof size === "number" ? (Number.isFinite(size) ? size : BOT_AVATAR_SIZES.md) : BOT_AVATAR_SIZES[size]));
  const flat = px <= BOT_AVATAR_FLAT_MAX;
  const mark = src ? "" : firstMark(glyph);
  // A glyph sits on a plain disc so it stays readable, a picture covers it, and a flat disc has no room for the shapes.
  const plain = flat || !!mark || !!src;
  // With neither shapes nor a glyph nor a picture, the bot's colour is all the disc has to say whose it is.
  const solid = flat && !mark && !src;
  const look = botLook(seed, hue);
  const ring = flat || (src && drawn) ? undefined : RING[state];
  const own = !!src && !!drawn;
  const mine = src || mark || orb ? undefined : botMark(seed, hue, icon);
  // An icon has its own outline, so no ring goes round it: at every size its badge says the state.
  const badge = (flat || mine || own ? FLAT_BADGE : BADGE)[state];
  const vars: Record<string, string> = { "--bot-size": `${px}px`, "--bot-h": String(look.hue) };
  if (!plain) {
    look.shapes.forEach((s, i) => {
      const n = i + 1;
      vars[`--b${n}x`] = `${s.x}%`;
      vars[`--b${n}y`] = `${s.y}%`;
      vars[`--b${n}r`] = `${s.r}%`;
      vars[`--b${n}h`] = String(s.shift);
    });
  }
  const name = label?.trim();
  // An image with a name where it stands alone; nothing at all to assistive tech beside a visible name.
  const spoken: JSX.HTMLAttributes<HTMLSpanElement> = name ? { role: "img", "aria-label": botAvatarLabel(name, state) } : { "aria-hidden": "true" };
  return (
    <span
      class={cls ? `mini-bot ${cls}` : "mini-bot"}
      data-state={state}
      data-ring={ring}
      data-badge={badge}
      data-flat={flat ? "" : undefined}
      data-plain={plain ? "" : undefined}
      data-solid={solid ? "" : undefined}
      data-icon={mine?.icon}
      data-drawn={own ? "" : undefined}
      data-hero={px >= HERO_MIN ? "" : undefined}
      {...spoken}
      style={{ ...style, ...vars } as JSX.CSSProperties}
    >
      <span class="mini-bot-art" aria-hidden="true">
        {src ? <img class="mini-bot-pic" src={src} alt="" draggable={false} /> : mark ? <span class="mini-bot-glyph">{mark}</span> : mine ? <img class="mini-bot-icon" src={botIconUrl(mine.icon, mine.hue)} alt="" draggable={false} /> : null}
      </span>
      {ring && (
        <svg class="mini-bot-ring" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
          <circle cx="50" cy="50" r="46" pathLength="100" />
        </svg>
      )}
      {badge && <BadgeMark kind={badge} flat={flat} />}
    </span>
  );
}
