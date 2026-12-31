// The zero-change harness for theme format 2 (docs/superpowers/plans/2026-12-11-theme-format-2.md, P0; spec § 9.1 Z1).
// The kit's CSS, with every `var(--c-NAME, FALLBACK)` hook reduced to its fallback and every gated look block removed, must equal
// the CSS recorded in lookGolden.json (taken from the tree before the first hook), plus a closed list of added rules.
// `UPDATE_LOOK_GOLDEN=1 pnpm --filter @mini/kit exec vitest run src/lookZero.test.ts` rewrites the golden; without it the test only compares.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { dropGated, LOOK_VARIABLES, stripHooks } from "./testing/lookHooks";

const here = dirname(fileURLToPath(import.meta.url));
const GOLDEN = join(here, "lookGolden.json");

/**
 * The exact normalised, reduced text of every UNGATED rule the look work is allowed to add after the golden: the inline-to-class
 * rules of K1, K1's group forced-colours block, the dark forced-colours thumb rule of K2, and the kit's own forced-colours selected and focus cues. An entry is the rule as
 * `reduce(normalise(css))` renders it (with its media wrapper, and with each hook already replaced by its fallback), so no entry
 * contains `var(--c-`, and a rule has the same entry whether or not it carries its hooks.
 */
const ADDED_RULES: readonly string[] = [
  // The newest notice stands whole above a request that waits (toasts.tsx `standsAbove`).
  ".mini-toasts > .mini-toast.above{transform: translateY(calc(var(--y) * -1px));}",
  // The icon of a message pops a beat after the message rose (motion.css).
  ".mini-toast:not(.needs) > .ti > svg{animation: mini-tick var(--dur-layout) var(--ease-pop) var(--dur-base) backwards;}",
  ':root[data-motion="reduced"] .mini-toast > .ti > svg{animation-name: mini-fade;animation-delay: 0s;}',
  '@media (prefers-reduced-motion: reduce){:root:not([data-motion="full"]) .mini-toast > .ti > svg{animation-name: mini-fade;animation-delay: 0s;}}',
  // Forms and waiting (controls.css, motion.css): growing text boxes, what is left of a limit, a file dropped on "Choose file", errors that arrive.
  'textarea.inp:where([data-grows]){field-sizing: content;min-height: calc(var(--rows, 4) * 1lh + 2 * var(--sp-2));max-height: max(calc(var(--rows, 4) * 1lh + 2 * var(--sp-2)), min(16lh, calc(50 * var(--dvh))));}',
  '.mini-left{position: absolute;top: 0;inset-inline-end: 0;font-size: var(--fs-sm);color: var(--muted);}',
  '.inp[type="search"][data-own-end]::-webkit-search-cancel-button{display: none;}',
  '.mini-file[data-drop]{border-radius: var(--r-md);outline: 1px dashed var(--a-drop-edge);outline-offset: var(--sp-1);background: var(--a-drop-rest);}',
  '.mini-file[data-drop="over"]{outline-style: solid;background: var(--a-drop);}',
  ':is(.mini-error-note, .mini-field-error){animation: mini-line-in var(--dur-enter) var(--ease) backwards;}',
  ':root[data-motion="reduced"] :is(.mini-error-note, .mini-field-error){animation-name: mini-fade;}',
  '@media (prefers-reduced-motion: reduce){:root:not([data-motion="full"]) :is(.mini-error-note, .mini-field-error){animation-name: mini-fade;}}',
  ':root{--t-wait: 120ms;}',
  '.mini-skel{animation: mini-fade var(--dur-enter) var(--ease) var(--t-wait) backwards;}',
  '.mini-spin{animation: mini-spin 800ms linear infinite, mini-fade var(--dur-enter) var(--ease) var(--t-wait) backwards;}',
  ':root[data-motion="reduced"] .mini-spin{animation: mini-fade var(--dur-enter) var(--ease) var(--t-wait) backwards;}',
  '@media (prefers-reduced-motion: reduce){:root:not([data-motion="full"]) .mini-spin{animation: mini-fade var(--dur-enter) var(--ease) var(--t-wait) backwards;}}',
  // A name in Arabic or Hebrew begins where the other rows of a list begin (parts/listRow.css).
  ".mini-lr :is(.mini-lr-title, .mini-lr-sub){text-align: -webkit-match-parent;text-align: match-parent;}",
  // A menu's line with no row on one of its sides: the rows beside it are held back from somebody who may not use them.
  ".mi-sep + .mi-sep, .mini-menu-rows > .mi-sep:first-child, .mini-menu-rows > .mi-sep:last-child{display: none;}",
  // A small widget card with a state line: the line's first words, a short button, and a ring beside its label (widgets.css).
  '.wv-state-s, .wg[data-wsize="s"] .wv-state-l, .wg[data-wsize="s"] .wv-state > svg{display: none;}',
  '.wg[data-wsize="s"] .wv-state-s{display: inline;}',
  '.wg[data-wsize="s"] .wv-state{gap: var(--sp-05);padding-inline-end: var(--sp-05);}',
  '.wg-body:has(+ .wv-state) .wv-small.center{flex-direction: row;align-items: center;justify-content: flex-start;gap: var(--sp-2);}',
  '.wg-body:has(+ .wv-state) .wv-small.center > .wv-cap{white-space: normal;}',
  '.wg-body:has(+ .wv-state) .wv-s:has(.wv-acts) .wv-metric > .wv-cap, .wg-body:has(+ .wv-state) .wv-s:has(.wv-acts) .wv-progress:has(> .wv-ptext) > .wv-ring{display: none;}',
  // A small widget card with a button leaves its first row out while a state line stands under it (widgets.css).
  ".wg-body:has(+ .wv-state) .wv-s:has(.wv-acts) :is(.wv-first, .wv-when){display: none;}",
  // A widget card with rows beside its summary keeps its tools in the summary's head, off the first row (widgets.css).
  '.wg[data-split][data-wlay="side"] > .wg-tools{top: var(--sp-4);right: auto;inset-inline-end: calc(100% - var(--wg-glass-w, 42%) + var(--sp-1));color: var(--wg-ink-3);}',
  '.wg[data-split][data-wlay="side"]:has(> .wg-tools):is(:hover, :focus-within) .wg-hd{padding-inline-end: 52px;}',
  // A page's picture that turns from before to now, in the Editor and the Agent (pageShot.css).
  ".mini-pageshot{position: relative;display: block;width: 100%;max-height: 300px;padding: 0;border: 0;border-radius: var(--r-md);overflow: hidden;background: var(--fill);cursor: pointer;}",
  '.mini-pageshot::after{content: "";position: absolute;inset: 0;border-radius: inherit;box-shadow: inset 0 0 0 var(--bw) var(--hair);}',
  ".mini-pageshot img{position: absolute;inset: 0;width: 100%;height: 100%;object-fit: cover;object-position: top;}",
  ".mini-pageshot-was{opacity: 0;}",
  '.mini-pageshot[data-side="was"] .mini-pageshot-was{opacity: 1;}',
  ".mini-pageshot-spot{position: absolute;box-sizing: content-box;margin: calc(-1 * var(--sp-15));padding: var(--sp-1);border: 2px solid var(--accent);border-radius: var(--r-sm);}",
  ".mini-pageshot:focus-visible{outline: 2px solid var(--focus-ring);outline-offset: 1px;}",
  '@media (prefers-reduced-motion: no-preference){:root:not([data-motion="reduced"]) .mini-pageshot-was{transition: opacity var(--dur-slow) var(--ease);}}',
  // Asking the model the person set up (askModel.css).
  ".say-ask{display: flex;flex-direction: column;gap: var(--sp-2);padding: var(--sp-3);border-radius: var(--r-md);background: var(--fill2);color: var(--ink);}",
  ".say-ask :is(p, h3){margin: 0;overflow-wrap: anywhere;text-wrap: pretty;}",
  ".say-ask h3{font-size: var(--fs-sm);font-weight: var(--fw-semibold);}",
  ".say-row{display: flex;flex-wrap: wrap;align-items: center;gap: var(--sp-15);}",
  ".say-none{display: flex;flex-direction: column;align-items: flex-start;gap: var(--sp-15);color: var(--muted);}",
  ".say-none p{margin: 0;overflow-wrap: anywhere;text-wrap: pretty;}",
  // A list with a box to type in, for a widget with many choices (choicePick.css).
  ".mini-find-in{flex: none;display: flex;align-items: center;gap: var(--sp-2);min-height: var(--hit-lg);margin-bottom: var(--sp-1);padding: 0 var(--sp-2);border-bottom: var(--bw) solid var(--hair2);color: var(--muted);}",
  ".mini-find-in input{flex: 1;min-width: 0;border: 0;outline: none;background: none;color: var(--ink);font: inherit;}",
  ".mini-find-rows{max-height: min(calc(300px * var(--text-scale)), 46vh);overflow-y: auto;}",
  ".mini-find-row{display: flex;align-items: center;gap: var(--sp-2);width: 100%;box-sizing: border-box;min-height: var(--menu-row);padding: var(--sp-1) var(--sp-2);border: 0;border-radius: var(--r-sm);background: transparent;color: var(--ink);font: inherit;text-align: start;}",
  ".mini-find-row .t{overflow: hidden;text-overflow: ellipsis;white-space: nowrap;}",
  ".mini-find-row > svg{flex: none;}",
  ".mini-find-row[data-lit]{background: var(--accent-fill);color: var(--on-accent);}",
  ".mini-find-row[data-lit] .mini-opt-sub{color: inherit;}",
  ".mini-find-said{margin: 0;padding: 0 var(--sp-2);color: var(--muted);font-size: var(--fs-sm);}",
  "@media (forced-colors: active){.mini-find-row[data-lit]{background: Highlight;color: HighlightText;forced-color-adjust: none;}}",
  // Small widget cards at large text (widgets.css).
  ".wg[data-wsize=\"s\"]:not([data-split]) .wg-chip{font-size: min(var(--fs-sm), calc(var(--sp-3) * 1.12));}",
  ".wg:not([data-split]) .wg-chip-t.wg-chip-t{text-wrap: nowrap;}",
  ".wv-value[data-clock]{white-space: nowrap;}",
  ".wv-s .wv-value[style*=\"--wv-chars\"]{white-space: nowrap;font-size: min(calc(var(--fs-lead) * 2), calc(var(--sp-5) * 12.5 / var(--wv-chars)));}",
  ".wg[data-wsize=\"m\"] .wv-sum .wv-value[data-clock]{font-size: min(calc(var(--fs-title) * 2), calc(var(--sp-3) * 2.55));}",
  ".wv-s .wv-small:has(> .wv-mrow){flex-flow: column wrap;overflow: hidden;}",
  ".wv-s .wv-small:has(> .wv-mrow) > :is(.wv-mrow, .wv-when, .wv-first){flex: none;width: 100%;}",
  ".wv-s .wv-small > .wv-when{order: 1;}",
  ".wv-s .wv-first[data-badged] > .wv-title{-webkit-line-clamp: 1;line-clamp: 1;}",
  ".wv-s .wv-first[data-badged] > :first-child:not(.wv-title){display: none;}",
  ".wv-headline{overflow-wrap: anywhere;}",
  ".wv-s .wv-say .wv-headline{font-size: min(var(--fs-lead), calc(var(--sp-4) * 1.05));}",
  ".wv-s .wv-empty-t{display: -webkit-box;-webkit-box-orient: vertical;-webkit-line-clamp: 4;line-clamp: 4;overflow: hidden;}",
  ".wv-s:has(.wv-acts) .wv-empty-t{-webkit-line-clamp: 3;line-clamp: 3;}",
  // A strip of days in a widget (widgets.css, widgetDays.tsx).
  ".wv-days{display: inline-flex;flex: none;align-items: flex-end;max-width: 100%;min-width: 0;line-height: 1;--d-done: var(--ok-fill);--d-line: var(--wv-ink-2);--d-now: var(--wg-accent, var(--accent));--d-bar: color-mix(in srgb, var(--wv-ink-2) 72%, transparent);}",
  ".wv-days[data-of=\"marks\"]{gap: var(--sp-1);}",
  ".wv-day1{display: flex;flex-direction: column;align-items: center;gap: var(--sp-05);min-width: 0;}",
  ".wv-dot{box-sizing: border-box;display: grid;place-items: center;width: 7px;height: 7px;border-radius: var(--r-round);}",
  ".wv-dot[data-is=\"done\"]{background: var(--d-done);}",
  ".wv-dot[data-is=\"partly\"]{background: linear-gradient(to top, var(--d-done) 50%, transparent 50%);box-shadow: inset 0 0 0 var(--bw) var(--d-done);}",
  ".wv-dot[data-is=\"missed\"]{box-shadow: inset 0 0 0 var(--bw) var(--d-line);}",
  ".wv-dot[data-is=\"off\"]::before, .wv-dot[data-is=\"today\"]::before{content: \"\";width: 3px;height: 3px;border-radius: inherit;background: var(--d-line);}",
  ".wv-dot[data-is=\"today\"]{width: 9px;height: 9px;margin: -1px;box-shadow: inset 0 0 0 var(--bw-md) var(--d-now);}",
  ".wv-dot[data-is=\"today\"]::before{background: var(--d-now);}",
  ".wv-days[data-of=\"bars\"]{display: flex;align-items: stretch;width: 100%;}",
  ".wv-days[data-of=\"bars\"] > .wv-day1{flex: 1 1 0;align-items: stretch;}",
  ".wv-bar{height: 22px;display: flex;align-items: flex-end;justify-content: center;border-bottom: 1px solid color-mix(in srgb, var(--wv-ink-2) 45%, transparent);}",
  ".wv-bar > i{width: 64%;max-width: var(--sp-35);border-radius: var(--sp-05) var(--sp-05) 0 0;background: var(--d-bar);}",
  ".wv-day1[data-today] > .wv-bar > i{background: var(--d-now);}",
  ".wv-bar > i[data-cut]{mask-image: linear-gradient(to bottom, var(--ink) 4px, transparent 4px 6px, var(--ink) 6px);}",
  ".wv-day-l{font-size: var(--fs-micro);text-align: center;color: var(--wv-ink-2);}",
  ".wv-day1[data-today] > .wv-day-l{color: var(--wv-ink);font-weight: var(--fw-bold);}",
  ".wv-day-now{align-self: center;width: 3px;height: 3px;border-radius: var(--r-round);}",
  ".wv-day1[data-today] > .wv-day-now{background: var(--d-now);}",
  ".wv-sum :is(.wv-days, .wv-days-line){--wv-ink: var(--wg-ink);--wv-ink-2: var(--wg-ink-2);}",
  ".wv-days-line{flex: none;display: flex;flex-direction: column;gap: var(--sp-05);min-width: 0;}",
  ".wv-with-days{display: flex;flex-flow: row-reverse wrap;justify-content: flex-end;align-items: center;column-gap: var(--sp-15);min-width: 0;height: calc(15.55px * var(--text-scale, 1));overflow: hidden;}",
  ".wv-with-days > .wv-sub{max-width: 100%;}",
  ".wv-with-days > .wv-days{height: calc(15.55px * var(--text-scale, 1));align-items: center;padding-inline: 1px;}",
  ".wv-main > .wv-days-line{margin-top: var(--sp-2);}",
  ".wv-s > .wv-main[data-strip]{flex-flow: column wrap;column-gap: var(--sp-4);overflow: hidden;}",
  ".wv-s > .wv-main > .wv-days{margin-top: var(--sp-1);}",
  ".wv-s > .wv-main > .wv-days[data-of=\"marks\"]{padding: 1px;}",
  ".wv-s > .wv-main[data-strip] > :first-child{flex: 1 0 auto;width: 100%;}",
  ".wv-s .wv-bar{height: var(--sp-35);}",
  ".wv-days-t{font-size: var(--fs-meta);color: var(--wv-ink-2);text-wrap: pretty;}",
  ".wv-beside{flex: 1;display: flex;flex-wrap: wrap;align-items: center;gap: var(--sp-15) var(--sp-4);min-width: 0;}",
  ".wv-beside > :is(.wv-metric, .wv-empty, .wv-days-line):not(.wv){flex: 1 1 calc(var(--sp-10) * 3.5);}",
  ".wv-beside > .wv-metric > .wv-cap, .wv-beside .wv-days-t{display: -webkit-box;-webkit-box-orient: vertical;-webkit-line-clamp: 2;line-clamp: 2;overflow: hidden;white-space: normal;}",
  ".wv-beside[data-tight] > .wv-metric > .wv-cap{-webkit-line-clamp: 1;line-clamp: 1;overflow-wrap: anywhere;}",
  ".wv-beside[data-tight] .wv-bar{height: var(--sp-35);}",
  ".wv-more-li{gap: var(--sp-2);justify-content: space-between;}",
  "@media (forced-colors: active){.wv-days{forced-color-adjust: none;--wv-ink: CanvasText;--wv-ink-2: CanvasText;--d-done: CanvasText;--d-now: Highlight;--d-bar: CanvasText;}}",
  // What a widget's box made of the words in it, and a widget that text is dragged over (widgets.css, widgetAddBox.tsx).
  ".wv-addbox{display: flex;flex-direction: column;min-width: 0;}",
  ".wv-add:is([data-day], [data-many]){flex-wrap: wrap;row-gap: 0;padding-block: var(--sp-05);border-radius: var(--r-lg);}",
  ".wv-add-more{flex: 1 0 100%;display: flex;align-items: center;flex-wrap: wrap;gap: var(--sp-1) var(--sp-15);min-width: 0;padding-inline-start: var(--sp-5);padding-block-end: var(--sp-05);font-size: var(--fs-meta);}",
  ".wv-add-few{flex: 1 0 100%;display: -webkit-box;-webkit-box-orient: vertical;-webkit-line-clamp: 2;line-clamp: 2;min-width: 0;box-sizing: border-box;margin-block-end: var(--sp-1);padding-inline-start: var(--sp-5);overflow: hidden;font-size: var(--fs-meta);text-wrap: pretty;overflow-wrap: anywhere;}",
  ".wv-add-q{flex: 1 1 0;min-height: 26px;display: flex;align-items: center;color: var(--wv-ink);font-size: var(--fs-sm);}",
  // How many rows a card had no room for, at the end of the line that adds one.
  ".wv-add-rest{flex: none;padding-inline-end: var(--sp-1);color: var(--wv-ink-2);font-size: var(--fs-meta);}",
  ".wv-day{flex: none;display: inline-flex;align-items: center;gap: var(--sp-1);min-height: 20px;padding: 0 var(--sp-2);border: 0;border-radius: var(--r-pill);background: var(--fill2);color: var(--wv-ink-2);font: inherit;font-variant-numeric: tabular-nums;white-space: nowrap;}",
  ".wv-day:hover{color: var(--wv-ink);}",
  ".wv-day:focus-visible{outline: 2px solid var(--focus-ring, var(--accent));outline-offset: -1px;}",
  ".wv-add-note{padding: var(--sp-1) var(--sp-2) 0;color: var(--wv-ink-2);font-size: var(--fs-meta);text-wrap: pretty;}",
  ".wv-add-note:empty{display: none;}",
  "[data-wdrop]{outline: 2px solid var(--focus-ring, var(--accent));outline-offset: -2px;}",
  "[data-wdrop] .wv-add{background: var(--sel);}",
  // "Choose from People" at the end of a box for names (contactPick.tsx): the text stops before it (controls.css).
  ".inp:has(+ span [data-pick-contact]){padding-right: calc(var(--icon-hit) + var(--sp-2));}",
  // A dialog opened from inside a sheet that scrolls is not cut off by the sheet's faded edges (tokens.css).
  ".mini-sheet .db:is([data-more-top], [data-more-bottom]):has(.mini-dialog, .mini-sheet){-webkit-mask-image: none;mask-image: none;}",
  // The second city of a small world clock.
  ".wv-small .wv-first > .wv-badge{flex: none;margin-inline-start: auto;padding: 0;background: none;box-shadow: none;overflow: visible;}",
  // "Show 3 more" under a widget's list (widgets.tsx, WgUnfold).
  ".wv-more-b{border: 0;background: none;font-family: inherit;text-align: start;border-radius: var(--r-sm);padding: var(--sp-1) 0;}",
  ".wv-more-b:hover{color: var(--wv-ink);}",
  ".wv-more-b:focus-visible{outline: 2px solid var(--focus-ring);outline-offset: 2px;}",
  // Tabs in a sheet or dialog that scrolls keep their height instead of being squeezed to nothing (tokens.css).
  ":is(.mini-sheet, .mini-dialog) .db > .mini-tabs{flex: none;}",
  // The row the keys are on is lit in a menu that was opened with the mouse too (tokens.css).
  "[data-keys] .mi:focus{background: var(--accent-fill);color: var(--on-accent, #fff) !important;outline: none;}",
  "[data-keys] .mi:focus :not(.mini-opt-lead, .mini-opt-lead *){color: var(--on-accent, #fff) !important;}",
  "@media (forced-colors: active){[data-keys] .mi:focus{background: Highlight;color: HighlightText !important;forced-color-adjust: none;}}",
  // A segmented control wider than its place scrolls by itself, and its cut edge fades (tokens.css).
  ".mini-seg{max-width: 100%;}",
  ".mini-seg[data-more-x]{overflow-x: auto;overscroll-behavior-x: contain;scrollbar-width: none;}",
  ".mini-seg[data-more-x]::-webkit-scrollbar{display: none;}",
  '@media (forced-colors: none){:root:not([data-contrast="more"]) .mini-seg[data-more-x]{--fade-s: 0px;--fade-e: 0px;-webkit-mask-image: linear-gradient(to right, transparent, black var(--fade-s), black calc(100% - var(--fade-e)), transparent);mask-image: linear-gradient(to right, transparent, black var(--fade-s), black calc(100% - var(--fade-e)), transparent);}}',
  '@media (forced-colors: none){:root:not([data-contrast="more"]) .mini-seg:is([data-more-x="start"], [data-more-x="both"]){--fade-s: 28px;}}',
  '@media (forced-colors: none){:root:not([data-contrast="more"]) .mini-seg:is([data-more-x="end"], [data-more-x="both"]){--fade-e: 28px;}}',
  // An offer stands on the ground it is on: a Banner without its wash (offerLine.css).
  ".mini-banner.mini-offer{background: transparent;}",
  ".mini-banner.mini-offer .mini-banner-glyph{color: var(--muted);}",
  // The "Plan time" panel Board and Canvas share: a length, the open times as menu rows and one muted line (planTime.css).
  ".plan-pop{display: flex;flex-direction: column;gap: var(--sp-2);padding: var(--sp-15);}",
  ".plan-pop .mini-seg{display: flex;}",
  '.plan-pop [role="radio"]{flex: 1;justify-content: center;text-align: center;}',
  ".plan-pop p{margin: 0;padding: 0 var(--sp-2);color: var(--muted);font-size: var(--fs-sm);line-height: 1.4;}",
  ".plan-times{display: flex;flex-direction: column;}",
  ".plan-times .mi{font-variant-numeric: tabular-nums;}",
  ".plan-times p:not(:first-child){padding-top: var(--sp-15);}",
  ".plan-times p{padding-bottom: var(--sp-1);}",
  ".plan-wait{height: var(--menu-row);display: flex;align-items: center;padding: 0 var(--sp-2);}",
  // Time set aside in Schedule (Labs): one button on a line of its own, whose words may take two lines (asideTime.css).
  ".btn.mini-aside{margin-inline-start: calc(-1 * var(--sp-2));align-self: flex-start;justify-self: start;max-width: 100%;white-space: normal;text-align: start;font-variant-numeric: tabular-nums;}",
  // An offer in the page (Banner, `mini-offer`): its buttons keep one line.
  ".mini-banner.mini-offer .mini-banner-actions{max-width: none;}",
  // Projects (Labs): the colour of the project the person is in, beside the words over its things (projectHere.ts).
  ".mini-project-dot{flex: none;display: inline-block;width: 8px;height: 8px;border-radius: var(--r-pill);}",
  // Projects (Labs): the project whose tabs the Editor or Terminal shows, and its colour as a tile (projectChip.tsx).
  '.mini-project-tile{flex: none;display: inline-block;box-sizing: border-box;width: 11px;height: 11px;border-radius: var(--r-xs);}',
  '.mini-project-tile[data-none]{border: 1.5px solid currentColor;opacity: .55;}',
  '.mini-project-chip{flex: none;display: inline-flex;align-items: center;gap: var(--sp-15);max-width: 180px;min-height: 24px;padding: 0 var(--sp-15);border: 0;border-radius: var(--r-sm);background: none;color: var(--muted);font: inherit;font-size: var(--fs-sm);cursor: default;}',
  '.mini-project-chip:hover, .mini-project-chip[aria-expanded="true"]{background: var(--hover);color: var(--ink);}',
  '.mini-project-chip[data-here]{color: var(--ink);font-weight: 600;}',
  '.mini-project-chip-n{min-width: 0;overflow: hidden;text-overflow: ellipsis;white-space: nowrap;}',
  // Live cards for websites (Labs): a hover card wide enough for a part of a page, and that part's box (hovercard.css, pageCopy.css).
  ".mini-hovercard[data-wide]{width: 320px;}",
  ".mini-pagecopy{flex: none;overflow: hidden;contain: strict;pointer-events: none;user-select: none;border-radius: var(--r-xs);}",
  // A split widget card: a longer title, and the words beside a ring, take a second line before they are cut (widgets.css).
  ".wg[data-split] .wg-chip{height: auto;min-height: 24px;border-radius: var(--r-lg);}",
  ".wg[data-split] .wg-chip-t{display: -webkit-box;-webkit-box-orient: vertical;-webkit-line-clamp: 2;line-clamp: 2;white-space: normal;line-height: 1.25;padding-block: var(--sp-05);overflow-wrap: anywhere;}",
  ".wv-pdetail .wv-sub{white-space: normal;display: -webkit-box;-webkit-box-orient: vertical;-webkit-line-clamp: 2;line-clamp: 2;}",
  // Widgets that act in place: the tick box of a row, the widget's own buttons and its one-line box (widgets.css).
  ".wv-act{display: inline-flex;align-items: center;gap: var(--sp-1);}",
  ".wv-tick{position: relative;flex: none;width: 17px;height: 17px;padding: 0;border: 1.5px solid color-mix(in srgb, var(--wv-ink-2) 80%, transparent);border-radius: var(--r-round);display: grid;place-items: center;background: none;color: transparent;transition: background-color var(--dur-fast) var(--ease), color var(--dur-fast) var(--ease), border-color var(--dur-fast) var(--ease);}",
  'button.wv-tick::after{content: "";position: absolute;inset: -5px;}',
  "button.wv-tick:hover, button.wv-tick:focus-visible{color: var(--ok-ink, var(--ok));border-color: var(--ok);}",
  "button.wv-tick:focus-visible{outline: 2px solid var(--focus-ring, var(--accent));outline-offset: 2px;}",
  "button.wv-tick[data-busy], button.wv-tick:active{color: var(--raised);background: var(--ok);border-color: var(--ok);}",
  ".wv-acts{flex: none;display: flex;flex-direction: column;gap: var(--sp-15);margin-top: var(--sp-15);min-width: 0;}",
  ".wv-acts-row{display: flex;flex-wrap: wrap;gap: var(--sp-15);}",
  ".mini-switch:where(:not([aria-checked=\"true\"])){box-shadow: inset 0 0 0 1px var(--ctl-line), inset 0 1px 2px rgba(0,0,0,.1);}",
  ".wv-add{display: flex;align-items: center;gap: var(--sp-15);min-width: 0;min-height: 30px;padding: 0 var(--sp-1) 0 var(--sp-2);border-radius: var(--r-pill);background: var(--fill2);box-shadow: inset 0 0 0 1px var(--field-line);color: var(--wv-ink-2);}",
  ".wv-add:focus-within{outline: 2px solid var(--focus-ring, var(--accent));outline-offset: -1px;}",
  ".wv-add input::placeholder{color: var(--wv-ink-2);opacity: 1;}",
  ".wv-s .wv-ptext .wv-cap{white-space: normal;}",
  ".wv.wv-empty{flex-wrap: nowrap;align-items: stretch;}",
  // A large card has its summary across the top and its rows under it at full width; the rows share the room they have (widgets.css).
  '.wg[data-wsize="m"] .wv-more{padding-top: 1px;}',
  '.wg[data-wlay="top"]{grid-template-columns: minmax(0, 1fr);grid-template-rows: auto minmax(0, 1fr);}',
  '.wg[data-wlay="top"] .wg-glass{margin: var(--sp-2) var(--sp-2) 0;padding: var(--sp-2) var(--sp-3) var(--sp-25);}',
  '.wg[data-wlay="top"] .wg-solid{padding: var(--sp-25) var(--sp-5) var(--sp-3);background: linear-gradient(180deg, color-mix(in srgb, var(--wg-solid-pane) 0%, transparent) 0, var(--wg-solid-pane) 14px);}',
  '.wg[data-wlay="top"] .wg-tools{top: var(--sp-35);right: var(--sp-35);color: var(--wg-ink-3);}',
  '.wg[data-wlay="top"] .wv-sum{flex-direction: row;align-items: baseline;gap: var(--sp-2);margin-top: calc(-1 * var(--sp-15));}',
  '.wg[data-wlay="top"] .wv-sum-progress:has(.wv-ring){align-items: center;}',
  '.wg[data-wlay="top"] .wv-sum .wv-value{font-size: calc(var(--fs-lead) * 2);}',
  '.wg[data-wlay="top"] .wv-sum .wv-ring-c{font-size: var(--fs-meta);}',
  '.wg[data-wlay="top"] .wv-sum-head{flex: none;max-width: 100%;}',
  '.wg[data-wlay="top"] .wv-label{flex: 0 1 auto;min-width: 0;}',
  '.wg[data-wlay="top"] .wv-sum-meta{flex: none;margin: 0 0 0 auto;padding: 0;}',
  ".wv-pring{flex: 1;display: flex;flex-direction: column;align-items: center;justify-content: center;gap: var(--sp-2);min-width: 0;min-height: 0;text-align: center;}",
  '.wg[data-wlay="top"] .wv-pring .wv-ring-c{font-size: calc(var(--fs-body) * 2);}',
  ".wv-list[data-rows] .wv-row{box-sizing: border-box;}",
  ".wv-foot-t{min-width: 0;overflow: hidden;text-overflow: ellipsis;white-space: nowrap;}",
  ".wv-foot > :is(svg, .wv-foot-n){flex: none;}",
  ".wv-foot-n{margin-left: auto;white-space: nowrap;}",
  // A title comes first: what would cut it goes to the second line; a row with no icon has a point, and "+3 more" stands beside the button.
  ".wv-s .wv-small{gap: var(--sp-05);}",
  ".wv-s .wv-mrow{row-gap: 0;}",
  // A title comes first: what would cut it goes to the second line; a row with no icon has a point, and "+3 more" stands beside the button.
  ".wv-under{display: flex;align-items: baseline;gap: var(--sp-1);min-width: 0;min-height: calc(var(--fs-meta) * 1.4);color: var(--wv-ink-2);white-space: nowrap;}",
  ".wv-under > :is(.wv-mark, .wv-time){flex: none;max-width: 100%;overflow: hidden;text-overflow: ellipsis;font-size: var(--fs-meta);}",
  '.wg[data-wsize="m"] .wv-list:not(.wv-agenda)[data-rows] .wv-row{padding-block: calc(var(--sp-15) / 2);}',
  ".wv-foot-line{flex: none;display: flex;align-items: center;gap: var(--sp-2);margin-top: var(--sp-15);padding-top: var(--sp-15);border-top: .5px solid var(--wv-hair);color: var(--wv-ink-2);}",
  ".wv-foot-line > .wv-foot-n{flex: none;font-size: var(--fs-meta);}",
  // A title comes first: what would cut it goes to the second line; a row with no icon has a point, and "+3 more" stands beside the button.
  '.wv-list[data-rows="line"] .wv-row{min-height: 28px;padding-block: var(--sp-05);}',
  '.wv-list[data-rows="line"] .wv-t{flex-direction: row;align-items: baseline;gap: var(--sp-25);}',
  '.wv-list[data-rows="line"] .wv-title{flex: 0 1 auto;}',
  '.wv-list[data-rows="line"] :is(.wv-sub, .wv-when){flex: 0 99999 auto;min-width: calc(var(--sp-10) * 2);margin-left: auto;text-align: right;}',
  '.wv-list[data-rows="line"] .wv-time{padding-top: 1px;}',
  '.wv-list[data-rows="line"] .wv-sub[data-short]{flex: none;min-width: 0;}',
  ".wv-li[data-wrap] .wv-title, .wv-s:not(:has(.wv-acts)) .wv-first .wv-title{display: -webkit-box;-webkit-box-orient: vertical;-webkit-line-clamp: 2;line-clamp: 2;white-space: normal;text-wrap: wrap;overflow-wrap: anywhere;}",
  // A title comes first: what would cut it goes to the second line; a row with no icon has a point, and "+3 more" stands beside the button.
  ".wv-say > *{max-width: 100%;overflow-wrap: anywhere;}",
  // A title comes first: what would cut it goes to the second line; a row with no icon has a point, and "+3 more" stands beside the button.
  '.wg[data-wsize="m"] .wv-acts, .wg[data-wsize="m"] .wv-main:has(.wv-list) + :is(.wv-foot, .wv-foot-line){margin-top: var(--sp-05);}',
  // A title comes first: what would cut it goes to the second line; a row with no icon has a point, and "+3 more" stands beside the button.
  ".wv-add input{flex: 1;min-width: 0;min-height: 26px;padding: 0;border: 0;outline: 0;background: none;color: var(--wv-ink);font: inherit;font-size: var(--fs-sm);text-overflow: ellipsis;}",
  ".wv-s .wv-empty-ic{display: none;}",
  // A title comes first: what would cut it goes to the second line; a row with no icon has a point, and "+3 more" stands beside the button.
  ".wv-bullet{width: var(--sp-4);height: var(--sp-4);flex: none;display: grid;place-items: center;color: color-mix(in srgb, var(--wv-ink-2) 70%, transparent);}",
  '.wv-bullet::before{content: "";width: var(--sp-15);height: var(--sp-15);border-radius: var(--r-round);background: currentColor;}',
  '.wv-bullet[data-tint="ok"]{color: var(--ok-fill);}',
  '.wv-bullet[data-tint="accent"]{color: var(--wg-accent-ink, var(--accent-text));}',
  '.wv-bullet[data-tint="agent"]{color: var(--agent);}',
  '.wv-bullet[data-tint="warn"]{color: var(--warn-ink);}',
  '.wv-bullet[data-tint="danger"]{color: var(--danger);}',
  ".wv-ic{display: inline-flex;justify-content: center;width: var(--sp-4);flex: none;color: var(--wv-ink-2);}",
  ".wv-when > svg{flex: none;}",
  ".wv-when-t{min-width: 0;overflow: hidden;text-overflow: ellipsis;}",
  ".wv-foot-line > button.wv-foot{flex: 1;width: auto;min-width: 0;margin: 0;padding: 0;border: 0;}",
  '.wv-under > :where(.wv-mark, .wv-sub, .wv-when, .wv-with-days) + :where(.wv-sub, .wv-when, .wv-with-days, .wv-time)::before{content: "·";margin-inline-end: var(--sp-1);font-weight: var(--fw-regular);color: var(--wv-ink-2);}',
  ".wv-under > :is(.wv-sub, .wv-when){flex: 0 1 auto;min-width: 0;}",
  ".wv-mark{font-weight: var(--fw-semibold);}",
  ".wv-li[data-btn]{position: relative;}",
  ".wv-li[data-btn] > :is(.wv-act, .wv-act-t){position: absolute;inset-block-end: var(--sp-05);inset-inline-end: 0;min-height: 0;padding-block: var(--sp-05);}",
  '.wv-li[data-btn] > .wv-act::after{content: "";position: absolute;inset: -5px;}',
  ".wv-li[data-btn] .wv-under{padding-inline-end: calc(var(--sp-10) * 2);}",
  ".wv-li[data-btn][data-etc]:is(:hover, :focus-within) > .wv-act{inset-inline-end: calc(var(--hit-sm) - var(--sp-05));}",
  ".wv-progress + .wv-list:not(.wv){margin-top: var(--sp-15);}",
  ".wv-say{display: flex;flex-direction: column;align-items: flex-start;gap: var(--sp-05);min-width: 0;}",
  ".wv-row.wv-say{flex: none;}",
  '.wg[data-split][data-wlay="side"] .wv-sum{flex-flow: column wrap;overflow: hidden;}',
  '.wg[data-split][data-wlay="side"] .wv-sum > *{width: 100%;flex: none;}',
  // The switch thumb stretches toward the side it would go to while pressed (affectUI-inspired press feel).
  ".mini-switch:not(:disabled):active .thumb{width: 18px;}",
  '.mini-switch[aria-checked="true"]:not(:disabled):active .thumb{transform: translateX(8px);}',
  // Overlays arrive on the settle curve (motion.css): the token, its reduced and off values, and the two retiming rules.
  ":root{--dur-overlay: 220ms;}",
  ':root[data-motion="reduced"]{--dur-overlay: 90ms;}',
  '@media (prefers-reduced-motion: reduce){:root:not([data-motion="full"]){--dur-overlay: 90ms;}}',
  ":root[data-motion-off]{--dur-overlay: 1ms;}",
  ".mini-dialog, .mini-sheet, .mini-scrim, .mini-sheet-scrim{animation-duration: var(--dur-overlay);animation-timing-function: var(--ease-settle);}",
  ".mini-menu{animation-duration: var(--dur-layout);animation-timing-function: var(--ease-settle);}",
  // An error note rises in as a Banner does (motion.css), and its reduced forms.
  '@media (prefers-reduced-motion: reduce){:root:not([data-motion="full"]) .mini-empty{animation-name: mini-fade;}}',
  ':root[data-motion="reduced"] .mini-empty{animation-name: mini-fade;}',
  // A toast that its own action took away fades where it stood (toasts.tsx, motion.css).
  ".mini-toast{--exit: on;}",
  // A menu that takes another size: an empty copy draws its ground on the way (menuSize.ts, motion.css).
  // A menu over a native page is whole in the step that makes room for it (tokens.css, overlay.ts).
  ".mini-menu[data-at-once]{animation: none;}",
  ".mini-menu[data-menu-ground]{pointer-events: none;animation: none;z-index: 69;}",
  ".mini-menu[data-ground-lent]{background: none;-webkit-backdrop-filter: none;backdrop-filter: none;box-shadow: none;border-color: transparent;}",
  // A dialog that takes another size: the same, and its foot rides on the edge (dialogRoom.ts).
  ".mini-dialog[data-dialog-ground]{pointer-events: none;animation: none !important;z-index: var(--z-dialog-scrim);}",
  ":is(.mini-dialog, .mini-scrim)[data-goes-on]{animation: none !important;}",
  ".mini-dialog[data-ground-lent]{overflow: visible;background: none;-webkit-backdrop-filter: none;backdrop-filter: none;box-shadow: none;border-color: transparent;}",
  ".mini-dialog[data-ground-lent] > .df{border-radius: 0 0 var(--r-2xl) var(--r-2xl);}",
  // Settling into place (settle.ts, motion.css): the tokens, the two keyframes, the classes and their reduced forms.
  ":root{--dur-settle: 320ms;--ease-settle: cubic-bezier(.22,1,.36,1);--motion-settle: .97;--motion-settle-sm: .985;}",
  ':root[data-motion="reduced"]{--dur-settle: 90ms;}',
  '@media (prefers-reduced-motion: reduce){:root:not([data-motion="full"]){--dur-settle: 90ms;}}',
  ":root[data-motion-off]{--dur-settle: 1ms;}",
  "@keyframes mini-settle{from{opacity: 0;transform: scale(var(--motion-settle))}}",
  "@keyframes mini-settle-sm{from{opacity: 0;transform: scale(var(--motion-settle-sm))}}",
  ".mini-settle{transform-origin: center;animation: mini-settle var(--dur-settle) var(--ease-settle) backwards;}",
  ".mini-settle-sm{transform-origin: center;animation: mini-settle-sm var(--dur-settle) var(--ease-settle) backwards;}",
  ':root[data-motion="reduced"] :is(.mini-settle, .mini-settle-sm){animation-name: mini-fade;}',
  '@media (prefers-reduced-motion: reduce){:root:not([data-motion="full"]) :is(.mini-settle, .mini-settle-sm){animation-name: mini-fade;}}',
  // K1: the checkbox, badge, tile, segmented fallback and group rules that replaced inline styles or are new.
  ".mini-check > .box{border-radius: var(--r-xs);box-shadow: inset 0 0 0 1.5px var(--ctl-line);transition: background-color var(--dur-fast) var(--ease), box-shadow var(--dur-fast) var(--ease);}",
  ".mini-check > .box[data-checked]{background-color: var(--accent-fill);color: var(--on-accent);box-shadow: inset 0 1px 0 rgba(255,255,255,.22), inset 0 0 0 .5px rgba(0,0,0,.18);}",
  ".mini-badge{border-radius: var(--r-sm);}",
  ".mini-badge:not([data-kind]){background: var(--fill2);color: var(--muted);}",
  ".mini-tile{display: inline-flex;align-items: center;justify-content: center;color: var(--ink);background: var(--raised);border-radius: 8px;box-shadow: var(--pill-shadow);}",
  '.mini-tile[data-tone="accent"]{color: var(--accent-text);background: var(--fill2);box-shadow: none;}',
  ".mini-seg [data-fallback]{background: var(--raised);box-shadow: var(--pill-shadow);}",
  ".mini-group{background: var(--fill);border-radius: var(--r-xl);box-shadow: none;}",
  "@media (forced-colors: active){.mini-group{border: 1px solid ButtonText;}}",
  // K2: the dark segmented thumb under forced colours (no hook: it paints Highlight, so the hooked dark rule cannot override the system colour).
  "@media (forced-colors: active){.dark .mini-seg .thumb{background: Highlight;}}",
  // The kit's own forced-colours cues (no hook): a pressed button, a current row or checked custom radio, and a focused pane head.
  '@media (forced-colors: active){.btn[aria-pressed="true"]:not(.mini-linkbtn, .mini-tb-btn, .live-hand, .primary, .danger){background: Highlight;color: HighlightText;forced-color-adjust: none;}}',
  '@media (forced-colors: active){.row[aria-current]:not([aria-current="false"]), [role="radio"][aria-checked="true"]:not(.mini-radio):not(.mini-switch){outline: 2px solid Highlight;outline-offset: -2px;}}',
  "@media (forced-colors: active){.grip:focus-visible, .pane:focus-within > .phead{outline: 2px solid Highlight;outline-offset: 1px;}}",
  // K5: under forced colours every non-radius look variable goes back to its initial value on :root, so a hook takes its kit fallback
  // (spec 9: colours are the system's; hooked radii still apply). It names no hook and no data-look. lookGated.test.ts checks its shape.
  `@media (forced-colors: active){:root{${LOOK_VARIABLES.filter((n) => !n.endsWith("-r")).map((n) => `--c-${n}: initial !important;`).join("")}}}`,
  // The selected table row under forced colours: the --sel background is dropped, so a system-colour outline marks it (no hook).
  "@media (forced-colors:active){.tbl tr.sel td{outline:2px solid Highlight;outline-offset:-2px}}",
  // Layered app icons (iconStack.tsx): the tokens in rules of their own, the stack and its layers, the hover, press and
  // open moves, the one-piece forms for an icon without layers, and the reduced forms.
  ":root, .mini{--icon-edge: rgb(18 22 38 / 0.26);--icon-fall: rgb(18 22 38 / 0.24);}",
  ".dark, .mini.dark{--icon-edge: rgb(0 0 0 / 0.55);--icon-fall: rgb(0 0 0 / 0.5);}",
  ":root{--t-icon-open: 420ms;--t-icon-blink: 260ms;}",
  ".mini-icon-stack{position: relative;display: block;flex: none;transition: transform var(--t-move) var(--ease-pop);--icon-lift: 6%;--icon-lean: 5%;--icon-grow: .07;}",
  ".mini-icon-layer{position: absolute;inset: 0;width: 100%;height: 100%;display: block;pointer-events: none;user-select: none;-webkit-user-drag: none;--d: calc(var(--i) / max(var(--n) - 1, 4));transition: transform var(--t-move) var(--ease-pop);transition-delay: calc(var(--i) * var(--t-stagger));will-change: transform;}",
  ".mini-icon-stack.is-live > .mini-app-icon{visibility: hidden;}",
  ".mini-icon-stack.is-lifted{transform: scale(1.04);}",
  ".mini-icon-stack.is-lifted > .mini-icon-layer{transform: translate(calc(var(--lean-x, 0) * var(--d) * var(--icon-lean)), calc(var(--lean-y, 0) * var(--d) * var(--icon-lean) - var(--d) * var(--icon-lift))) scale(calc(1 + var(--d) * var(--icon-grow)));}",
  ".mini-icon-stack.is-pressed{transform: scale(var(--press-scale));transition-duration: var(--t-press);}",
  ".mini-icon-stack.is-pressed > .mini-icon-layer{transform: translateY(calc(var(--d) * 2%)) scale(calc(1 - var(--d) * .04));transition-duration: var(--t-press);transition-delay: 0ms;}",
  ".mini-icon-stack.is-opening > .mini-icon-layer{animation: mini-icon-open var(--t-icon-open) var(--ease-pop) both;animation-delay: calc(var(--i) * var(--t-stagger));}",
  "@keyframes mini-icon-open{0%{transform: translateY(calc(var(--d) * 3%)) scale(calc(.9 - var(--d) * .04));}}",
  "@keyframes mini-icon-open{50%{transform: translateY(calc(var(--d) * -11%)) scale(calc(1.03 + var(--d) * .1));}}",
  "@keyframes mini-icon-open{100%{transform: none;}}",
  ":is(button, a, [data-icon-host]):is(:hover, :focus-visible) .mini-icon-stack.is-lively{transform: scale(1.04);}",
  ":is(button, a, [data-icon-host]):active .mini-icon-stack.is-lively{transform: scale(var(--press-scale));transition-duration: var(--t-press);}",
  ".mini-icon-stack.is-lively.is-opening{animation: mini-icon-pop var(--t-icon-open) var(--ease-pop) both;}",
  "@keyframes mini-icon-pop{0%{transform: scale(.9);}}",
  "@keyframes mini-icon-pop{50%{transform: scale(1.06);}}",
  "@keyframes mini-icon-pop{100%{transform: none;}}",
  ":is(button, a, [data-icon-host]):is(:hover, :focus-visible) .mini-icon-stack.is-still > .mini-app-icon{filter: brightness(1.08);}",
  ':root[data-motion="reduced"] :is(.mini-icon-stack, .mini-icon-layer){transition: none;animation: none;}',
  '@media (prefers-reduced-motion: reduce){:root:not([data-motion="full"]) :is(.mini-icon-stack, .mini-icon-layer){transition: none;animation: none;}}',
  // Below a 2x screen the light text box ring is a whole pixel one step lighter: a half-pixel ring can lose an edge in WebKit.
  // The light button rings the same way, as token values: a whole pixel about a third lighter below a 2x screen.
  "@media (max-resolution: 1.99dppx){:root, .mini{--field-ring:0 0 0 1px var(--field-line),inset 0 1px 2px rgba(0,0,0,.05);--pill-shadow:0 0 0 1px rgba(0,0,0,.13),0 1px 1px rgba(0,0,0,.05),0 2px 4px -1px rgba(0,0,0,.09),inset 0 1px 0 var(--highlight);--hover-shadow:0 0 0 1px rgba(0,0,0,.15),0 1px 2px rgba(0,0,0,.06),0 4px 10px -2px rgba(0,0,0,.13),inset 0 1px 0 var(--highlight);--fill-shadow:inset 0 1px 0 rgba(255,255,255,.26),0 0 0 1px rgba(0,0,0,.16),0 2px 5px -1px rgba(0,0,0,.22);--ns-pill-shadow:0 0 0 1px rgba(0,0,0,.08),0 1px 2px rgba(0,0,0,.04),inset 0 1px 0 rgba(255,255,255,.8)}}",
  // And every card, menu, dialog and window edge.
  "@media (max-resolution: 1.99dppx){:root, .mini{--card-shadow:0 0 0 1px rgba(0,0,0,.09),0 1px 1px rgba(0,0,0,.03),0 3px 6px -2px rgba(0,0,0,.06),0 10px 20px -10px rgba(0,0,0,.1);--card-lift:0 0 0 1px rgba(0,0,0,.08),0 1px 2px rgba(0,0,0,.05),0 4px 10px -2px rgba(0,0,0,.08),0 16px 30px -14px rgba(0,0,0,.16);--pop-shadow:0 0 0 1px rgba(0,0,0,.11),0 1px 2px rgba(0,0,0,.05),0 8px 18px -6px rgba(0,0,0,.12),0 26px 60px -16px rgba(0,0,0,.3);--win-shadow:0 0 0 1px rgba(0,0,0,.11),0 2px 4px rgba(0,0,0,.04),0 12px 28px -8px rgba(0,0,0,.12),0 34px 76px -20px rgba(0,0,0,.32);--canvas-shadow:0 0 0 1px rgba(0,0,0,.09),0 1px 2px rgba(0,0,0,.04),0 6px 18px -8px rgba(0,0,0,.09);--ns-card-rim:0 0 0 1px rgba(0,0,0,.07),0 8px 24px -10px rgba(0,0,0,.07),inset 0 1px 0 rgba(255,255,255,.8)}}",
  // The setup card's step buttons share one width, so a short label lines up with the rest.
  ".mk-setup-item > .btn{flex: none;min-width: 48px;}",
  // A menu row whose sub is a sentence puts the sub under the title, whole, instead of cutting it at the menu's edge.
  // A long shortcut goes under its label when large text leaves no room for both (tokens.css, .mi .mi-k).
  ".mi:has(> .mi-k){flex-wrap: wrap;row-gap: 0;}",
  ".mi:has(> .mi-k) > .t{flex-basis: 6em;}",
  ".mi:has(> .mi-k) > .mi-k{margin-left: auto;padding-left: 16px;}",
  ".mi.mi-stack{white-space: normal;align-items: flex-start;padding-block: var(--sp-1);}",
  ".mi.mi-stack > .mi-ic, .mi.mi-stack > .mi-k{min-height: calc(var(--fs-body) * var(--lh-tight, 1.25));display: flex;align-items: center;}",
  ".mi.mi-stack .mi-sub{display: block;margin-inline-start: 0;}",
  ".mini-menu-rows:has(.mi-stack) .mi:has(> .t > .mi-sub){white-space: normal;align-items: flex-start;padding-block: var(--sp-1);}",
  ".mini-menu-rows:has(.mi-stack) .mi:has(> .t > .mi-sub) > :is(.mi-ic, .mi-k){min-height: calc(var(--fs-body) * var(--lh-tight, 1.25));display: flex;align-items: center;}",
  ".mini-menu-rows:has(.mi-stack) .mi .mi-sub{display: block;margin-inline-start: 0;}",
  // A dialog or sheet body that is a Tab stop so it can be scrolled draws its ring inside its edges (keyboard.css).
  ".mini-dialog > .db:focus-visible, .mini-sheet > .db:focus-visible{outline: 2px solid var(--focus-ring);outline-offset: -2px;}",
  // The middle line width (selected cards and choices) is a whole pixel below a 2x screen.
  "@media (max-resolution: 1.99dppx){html:root{--bw-md:2px}}",
  // So are the rings of an empty checkbox, radio and setup step.
  "@media (max-resolution: 1.99dppx){.mini-check > .box:not([data-checked]), .mini-radio > .box:not([data-checked]){box-shadow: inset 0 0 0 1px var(--ctl-line);}}",
  "@media (max-resolution: 1.99dppx){.mini-check:not(.disabled):is(:hover, :active) .box:not([data-checked]), .mini-radio:not(.disabled):is(:hover, :active) .box:not([data-checked]){box-shadow: inset 0 0 0 1px var(--muted);}}",
  "@media (max-resolution: 1.99dppx){.mk-setup-item:not(.done) .mk-setup-mark{box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--hair3), var(--ink) 16%);}}",
  // The dot of a chosen radio is the accent's own ink, not a hole that shows the page.
  "@media (forced-colors: none){.mini-radio > .box[data-checked]{background-image: radial-gradient(circle closest-side, var(--on-accent) calc(100% - 4px), transparent calc(100% - 3.5px));}}",
  // The rings of a wrong field, a wrong or right code and the connection pill, whole pixels below a 2x screen.
  '@media (max-resolution: 1.99dppx){.inp[aria-invalid="true"], .mini-color[aria-invalid="true"]:not(:focus-visible){box-shadow: 0 0 0 var(--bw-strong) var(--danger);}}',
  '@media (max-resolution: 1.99dppx){.code-cell[aria-invalid="true"]{box-shadow: inset 0 0 0 var(--bw-strong) var(--danger);}}',
  "@media (max-resolution: 1.99dppx){.code-cell[data-valid]{box-shadow: inset 0 0 0 var(--bw-strong) var(--ok);}}",
  "@media (max-resolution: 1.99dppx){.conn-pill{box-shadow: inset 0 0 0 1px var(--hair);}}",
  // A native select's chevron is as fine as the themed list's, and sits where it does.
  "select.inp{background-size: 4px 4px, 4px 4px;background-position: calc(100% - 16px) 50%, calc(100% - 13px) 50%;background-image: linear-gradient(45deg, transparent calc(50% - 1.1px), var(--select-chev) calc(50% - .4px) calc(50% + .4px), transparent calc(50% + 1.1px)), linear-gradient(135deg, transparent calc(50% - 1.1px), var(--select-chev) calc(50% - .4px) calc(50% + .4px), transparent calc(50% + 1.1px));}",
  // A chip that is a button has no browser border.
  ":where(button.chip){border:0}",
  // The count at the end of a side list's row.
  ".mini-subnav-n{flex: none;box-sizing: border-box;min-width: calc(16px * var(--text-scale));padding: 0 5px;border-radius: var(--r-pill);background: var(--accent-fill);color: var(--on-accent);font-size: var(--fs-micro);font-weight: var(--fw-semibold);line-height: calc(16px * var(--text-scale));text-align: center;font-variant-numeric: tabular-nums;}",
  // Room for both initials under the next person, and for the lock beside its words.
  ".presence-stack > li:has(+ li .peer-chip) .peer-chip{padding-inline-end: 10px;}",
  ".collab-pill:not([data-compact]) .collab-pill-icon:has(> .collab-pill-badge){margin-inline-end: var(--sp-1);}",
  // The compact team button rests as quietly as the icons beside it.
  '.collab-pill[data-compact][data-state="edit"]:not([data-offline], [data-waiting], [aria-expanded="true"]){border-color: transparent;background: transparent;}',
  'button.collab-pill[data-compact][data-state="edit"]:not([data-offline], [data-waiting]):hover{background: var(--hover);}',
  ".collab-pill-waiting{flex: none;font-variant-numeric: tabular-nums;}",
  // A vertical step's name is level with its mark; the line under a loading title is centred like the title.
  '.stepper[data-orientation="vertical"] .step-label{padding-top: max(0px, calc((var(--sp-5) - 1lh) / 2));}',
  ".flow-state-load .es{text-align: center;}",
  // Whole-pixel rings and lines below a 2x screen, icons and boxes level with their first line, tab strips with no bar and room for their
  // focus ring, names in one column, solid materials on Linux. Entries without a class of their own replace the rule the golden had.
  "textarea.inp::-webkit-resizer{background: right 3px bottom 3px / 9px 9px no-repeat linear-gradient(135deg, transparent calc(50% - 1.1px), var(--faint) calc(50% - .4px) calc(50% + .4px), transparent calc(50% + 1.1px) calc(78% - 1.1px), var(--faint) calc(78% - .4px) calc(78% + .4px), transparent calc(78% + 1.1px));}",
  "@media (max-resolution: 1.99dppx){.mini-range:focus-visible::-webkit-slider-thumb{box-shadow: 0 0 0 2px var(--raised), 0 0 0 4px var(--focus-ring);}}",
  "@media (max-resolution: 1.99dppx){.mini-range:focus-visible::-moz-range-thumb{box-shadow: 0 0 0 2px var(--raised), 0 0 0 4px var(--focus-ring);}}",
  '@media (max-resolution: 1.99dppx){.door-chip[data-ghost="true"]{box-shadow: inset 0 0 0 1px var(--peer, var(--faint)), 0 0 0 2px var(--ground);}}',
  '@media (max-resolution: 1.99dppx){.live-people > li[data-door="leaving"] .peer-chip{box-shadow: inset 0 0 0 1px var(--peer, var(--faint));}}',
  ".code-err > svg{flex: none;margin-top: var(--icon-top-14);}",
  ".mini-approval-title svg{flex: none;margin-top: var(--icon-top-14);color: var(--muted);}",
  ".mini-approval-cell dd svg{flex: none;margin-top: var(--icon-top-12);color: var(--muted);}",
  ".mini-approval-error svg{flex: none;margin-top: var(--icon-top-12);}",
  ":root{--icon-top-14: round((1lh - 14px) / 2, 1px);--icon-top-12: round((1lh - 12px) / 2, 1px);}",
  ':where(:root:not([data-platform="mac"])) *{scrollbar-width: thin;}',
  ".mini-check > .box, .mini-radio > .box{margin-top: 1px;margin-top: round(down, (1lh - 16px) / 2, 1px);}",
  ".mini-subnav-items > .row[aria-current]{background: var(--info-wash);color: var(--accent-text);font-weight: var(--fw-semibold);}",
  ".mini-subnav-items > .row[aria-current] > .mini-subnav-ic{color: var(--accent-text);}",
  ".mini-tabs{gap: 14px;}",
  ".mini-tabs > button{padding-inline: 3px;}",
  ':root[data-platform="linux"], :root[data-platform="linux"] :is(.mini, .dark){--mat-thin: rgb(var(--mat-rgb));--mat-regular: rgb(var(--mat-rgb));--mat-chrome: rgb(var(--mat-rgb));}',
  ".live-bar-group{display: inline-flex;flex-wrap: wrap;align-items: center;gap: 6px;}",
  ".live-people .peer-chip{min-width: 40px;}",
  "@media (max-resolution: 1.99dppx){.mini-trail-story-rail{width: 15px;}}",
  "@media (max-resolution: 1.99dppx){.mini-trail-story-line{left: 7px;width: 1px;}}",
  "@media (max-resolution: 1.99dppx){.wg, .wg-themed{--wg-rim: var(--wgl-rim, inset 0 1px 0 var(--highlight), inset 0 0 0 1px var(--hair-0));--wg-pane-rim: var(--wgl-pane-rim, inset 0 0 0 1px var(--hair-0));}}",
  ".wg-chip > .wg-chip-t:first-child{padding-left: var(--sp-2);}",
  // Choosing between kept versions of the same text (versions.tsx).
  ".versions-line{color: var(--ink2);}",
  ".versions{list-style: none;margin: 0;padding: 0;display: grid;gap: var(--sp-35);}",
  // One of Mini's bot icons in place of the orb, and the orb for someone on the Classic icons.
  '.mini-bot[data-drawn] .mini-bot-art, :root:not([data-icon-pack="classic"]) .mini-bot[data-icon] .mini-bot-art{background: none;border-radius: 0;overflow: visible;transform: none;}',
  '.mini-bot-icon{display: block;width: 100%;height: 100%;-webkit-user-drag: none;}',
  ':root:not([data-icon-pack="classic"]) .mini-bot[data-icon] .mini-bot-ring, :root[data-icon-pack="classic"] .mini-bot-icon{display: none;}',
  ':root[data-icon-pack="classic"] .mini-bot[data-icon]:not([data-flat]):is([data-badge="think"], [data-badge="work"]) .mini-bot-badge{display: none;}',
  ':root:not([data-icon-pack="classic"]) .mini-bot[data-icon]:is([data-badge="think"], [data-badge="work"]) .mini-bot-badge, .mini-bot[data-drawn]:is([data-badge="think"], [data-badge="work"]) .mini-bot-badge{color: var(--ink2);}',
  ".versions-head{display: flex;align-items: center;justify-content: space-between;gap: var(--sp-2);margin-bottom: var(--sp-1);color: var(--ink2);font-size: var(--fs-sm);}",
  ".versions-text{margin: 0;padding: var(--sp-2) var(--sp-3);border: 1px solid var(--hair);border-radius: var(--r-md);color: var(--ink);white-space: pre-wrap;overflow-wrap: anywhere;max-height: 12em;overflow: auto;}",
  // Pour's open sheet lies over the app and under its dialogs (pour.css).
  ".pour-dock:is([data-open], [data-thirsty]){z-index: calc(var(--z-dialog-scrim) - 1);}",
  // A Trail chip darkens under the pointer, from its own fill (trail.css).
  "button.mini-trail-chip:not([data-here]):hover{background: color-mix(in srgb, var(--fill2), var(--ink) 8%);}",
  "button.mini-trail-chip:not([data-here]):active{background: color-mix(in srgb, var(--fill2), var(--ink) 14%);}",
  // Long names wrap in the workspace pop-over (tokens.css).
  ".collab-pop{overflow-wrap: anywhere;}",
  // Droplet's glass is solid where nothing blurs what is behind it (droplet.css).
  ':root:where([data-platform="linux"]) .droplet{--droplet-glass: var(--x-droplet, var(--mat-regular));}',
  '@media (max-resolution: 1.49dppx){:root:where([data-platform="windows"]:not([data-material="liquid"], [data-transparency="full"])) .droplet{--droplet-glass: var(--x-droplet, var(--mat-regular));}}',
  // The parts of a widget that scroll are as wide as a row's hover wash (widgets.css).
  ".wg-body, .wv-main{margin-inline: calc(-1 * var(--sp-15));padding-inline: var(--sp-15);}",
  // A plain <details> has Mini's chevron where the browser draws its triangle (tokens.css).
  `@media (forced-colors: none){:where(details > summary){--fold-arrow: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10' viewBox='0 0 10 10' fill='none' stroke='%237b7b7b' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M3.25 2 6.75 5.5 3.25 9'/%3E%3C/svg%3E");list-style-image: var(--fold-arrow);}}`,
  `@media (forced-colors: none){:where([dir="rtl"] details > summary){--fold-arrow: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10' viewBox='0 0 10 10' fill='none' stroke='%237b7b7b' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M6.75 2 3.25 5.5 6.75 9'/%3E%3C/svg%3E");}}`,
  `@media (forced-colors: none){:where(details[open] > summary){--fold-arrow: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10' viewBox='0 0 10 10' fill='none' stroke='%237b7b7b' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M1.5 3.75 5 7.25 8.5 3.75'/%3E%3C/svg%3E");}}`,
  `@media (forced-colors: none){:where(details > summary)::-webkit-details-marker{width: 10px;height: 10px;color: transparent;background: var(--muted);-webkit-mask: var(--fold-arrow) center / contain no-repeat;mask: var(--fold-arrow) center / contain no-repeat;}}`,
  // An app's long action leaves its row's title, and an empty widget's words, room to be read (widgets.css).
  ".wv-empty > .wv-empty-t{flex-basis: calc(var(--sp-10) * 2.5);}",
  ".wv-li > :is(.wv-act, .wv-act-t){max-width: 50%;overflow: hidden;text-overflow: ellipsis;white-space: nowrap;}",
  // The chosen model keeps its fill under the pointer, and the small words are read (tactile.css).
  '.mk-effort-model[aria-checked="true"]:hover:not(:disabled){background: var(--raised);}',
  ".mk-effort-model .s, .mk-effort-group-h{color: var(--muted);}",
  // The agent's offer keeps a readable width in a narrow pane (failureCard.css).
  ".mini-fail-offer > .mini-fail-offer-text{flex-basis: calc(var(--sp-10) * 4);}",
  // Small buttons that had a hover answer a press too (tokens.css, controls.css, trailStory.css).
  ".live-react:active{background: var(--press);}",
  ".mini-num-steps button:active:not(:disabled){background: var(--press);}",
  ".mini-trail-story-toggle:active{background: var(--press);}",
  // The "More" button of a widget's row (items[].more): no room at rest, shown on hover, focus and touch (widgets.css).
  ".wv-li[data-etc]{position: relative;}",
  ".wv-etc{position: absolute;inset-block: 1px;inset-inline-end: calc(-1 * var(--sp-1));width: var(--hit-sm);padding: 0;border: 0;border-radius: var(--r-md);display: grid;place-items: center;background: none;color: var(--wv-ink-2);opacity: 0;transition: background-color var(--dur-fast) var(--ease);}",
  '.wv-li:is(:hover, :focus-within) > .wv-etc, .wv-etc[aria-expanded="true"]{opacity: 1;}',
  '.wv-li[data-etc]:is(:hover, :focus-within, :has(> .wv-etc[aria-expanded="true"])){padding-inline-end: calc(var(--hit-sm) - var(--sp-05));}',
  '.wv-etc:hover, .wv-etc[aria-expanded="true"]{background: var(--hover);color: var(--wv-ink);}',
  ".wv-etc:active{background-color: var(--press);}",
  ".wv-etc:focus-visible{outline: 2px solid var(--focus-ring, var(--accent));outline-offset: -2px;}",
  '.wv-etc[aria-busy="true"]{opacity: .5;}',
  "@media (hover: none){.wv-etc{opacity: 1;}}",
  "@media (hover: none){.wv-li[data-etc]{padding-inline-end: calc(var(--hit-sm) - var(--sp-05));}}",
  ':root[data-pointer="coarse"] .wv-etc{opacity: 1;}',
  ':root[data-pointer="coarse"] .wv-li[data-etc]{padding-inline-end: calc(var(--hit-sm) - var(--sp-05));}',
  // A toast's title is cut on its own, so a long name never takes the detail line's place (tokens.css).
  ".mini-toast .tl{overflow: hidden;display: -webkit-box;-webkit-line-clamp: 2;-webkit-box-orient: vertical;}",
  ".mini-toast.acts .tl{-webkit-line-clamp: 3;}",
  ".mini-toast .tt:has(> .tl), .mini-toast.acts .tt:has(> .tl){display: block;}",
  // Dialogs and sheets: the close button is level with the title's first line (tokens.css).
  ":is(.mini-dialog, .mini-sheet) > .dh > .mini-ib{margin-top: calc(1px + round((var(--fs-lead) * 1.3 - var(--icon-hit)) / 2, 1px));}",
  // A slider under forced colours: one rule per engine, so WebKit and Chromium keep it (controls.css).
  "@media (forced-colors: active){.mini-range::-webkit-slider-runnable-track{background: linear-gradient(to right, Highlight var(--p), ButtonText var(--p));forced-color-adjust: none;}}",
  "@media (forced-colors: active){.mini-range::-webkit-slider-thumb{background: Highlight;box-shadow: 0 0 0 2px Canvas, 0 0 0 3px ButtonText;forced-color-adjust: none;}}",
  "@media (forced-colors: active){.mini-range:focus-visible::-webkit-slider-thumb{box-shadow: 0 0 0 2px Canvas, 0 0 0 4px Highlight;}}",
  "@media (forced-colors: active){.mini-range:disabled::-webkit-slider-thumb{background: GrayText;}}",
  // Fields: a disabled date is as readable as any disabled field, a text area's hint is as near as a field's, and an empty list says so quietly.
  "textarea.inp{vertical-align: top;}",
  '.inp:is([type="month"], [type="week"])::-webkit-calendar-picker-indicator:hover{background: var(--ink);}',
  '.inp:is([type="month"], [type="week"]):disabled::-webkit-calendar-picker-indicator{background: var(--faint);}',
  ".inp:disabled::-webkit-datetime-edit-year-field, .inp:disabled::-webkit-datetime-edit-month-field, .inp:disabled::-webkit-datetime-edit-day-field, .inp:disabled::-webkit-datetime-edit-week-field, .inp:disabled::-webkit-datetime-edit-hour-field, .inp:disabled::-webkit-datetime-edit-minute-field, .inp:disabled::-webkit-datetime-edit-second-field, .inp:disabled::-webkit-datetime-edit-ampm-field, .inp:disabled::-webkit-datetime-edit-meridiem-field{color: inherit;}",
  ".mini-listbox .t[data-placeholder]{color: var(--muted);}",
  // What a person is looking at stands under their name; a widget row's icon and face take one place (tokens.css, widgets.css).
  ".live-person-focus{padding-inline-start: calc(40px + var(--sp-2));}",
  // Long names stay inside: cards, hints, pills, the approval card's buttons and badge, empty states, the pane mark and the setup card.
  ".conn-pill .conn-word{flex: none;}",
  ".conn-pill .conn-note{min-width: 0;overflow: hidden;text-overflow: ellipsis;}",
  ".mini-approval-badge{display: inline-block;line-height: var(--sp-5);}",
  ".mini-approval{grid-template-columns: minmax(0, 1fr);}",
  ".mini-approval-verbs > .btn{max-width: 100%;white-space: normal;overflow-wrap: break-word;padding-block: var(--sp-1);line-height: var(--lh-tight);}",
  ".mini-empty-panel-actions > .btn:not(.mini-linkbtn){max-width: 100%;white-space: normal;overflow-wrap: break-word;padding-block: var(--sp-1);line-height: var(--lh-tight);}",
  '.mini-empty-panel[data-size="inline"] .mini-empty-panel-art[data-icon]{align-self: flex-start;height: calc(var(--fs-sm) * var(--lh-tight));}',
  '.mini-empty-panel[data-size="inline"] .mini-empty-panel-art + .mini-empty-panel-text{max-width: calc(100% - var(--sp-35) - var(--sp-2));}',
  ".mini-pane-mark{box-sizing: border-box;}",
  ".mk-setup-text{overflow-wrap: break-word;}",
  // The scrim of a dialog opened over another one covers that dialog too.
  ".mini-dialog ~ .mini-scrim{z-index: calc(var(--z-dialog-scrim) + 1);}",
  ".hint, .card{overflow-wrap: break-word;}",
  // A notice with actions keeps its close button on the first line under a finger (tokens.css).
  ".mini-toast.acts .tt{flex-basis: calc(100% - 36px - var(--hit-sm));}",
  // In a full sheet or dialog the tabs and a wide table keep their height, and a dialog opened from its body is not cut by the fade (tokens.css); a select's long option ends in an ellipsis (controls.css).
  "select.inp{overflow: hidden;}",
  ":is(.mini-dialog, .mini-sheet) > .db > :is(.mini-tabs, .tbl-fit[data-wide]){flex: none;}",
  ":is(.mini-dialog, .mini-sheet) > .db.db.db:has(.mini-dialog, .mini-sheet){-webkit-mask-image: none;mask-image: none;}",
  // A code field is 16 px under a finger; Pour's small buttons are full targets; three small lines a person reads leave --faint.
  ".live-person-left{color: var(--muted);}",
  '.mini-empty-panel[data-size="inline"] .mini-empty-panel-body{color: var(--muted);}',
  ".pour-chip, .pour-more, .pour-keep{min-height: var(--hit-sm);box-sizing: border-box;}",
  ".mk-rewind-count{color: var(--muted);}",
  ':root[data-pointer="coarse"]{--field-mono-fs: var(--field-fs);}',
  // A banner's buttons go under its words in a narrow pane; a cut menu label takes a second line under a finger.
  // A banner's buttons go under its words in a narrow pane; a cut menu label takes a second line under a finger; a sheet's frame never scrolls.
  ".mini-banner[data-controls]{flex-wrap: wrap;row-gap: 0;}",
  ".mini-banner[data-controls] > .mini-banner-text{flex: 1 1 50%;}",
  ".mini-banner[data-controls] > .mini-banner-actions{margin-inline-start: auto;}",
  '@media (pointer: coarse){:root:not([data-pointer="fine"]){--field-mono-fs: var(--field-fs);}}',
  ':root[data-pointer="coarse"] .mi:not(.mini-opt, .mi-stack) > .t{display: -webkit-box;-webkit-box-orient: vertical;-webkit-line-clamp: 2;line-clamp: 2;white-space: normal;line-height: var(--lh-tight);overflow-wrap: anywhere;}',
  ".mini-dialog, .mini-sheet{overflow: clip;}",
  // An empty date or time field says "Day" or "Time" where WebKit shows today's date and the time now, as if it were filled in (controls.css).
  '@supports (-webkit-nbsp-mode: space){.mini-datetime[data-empty]:is(:valid, [required]):not(:focus)::-webkit-datetime-edit{position: absolute;opacity: 0;}}',
  '@supports (-webkit-nbsp-mode: space){.mini-datetime[data-empty]:is(:valid, [required]):not(:focus)::before{content: "Day";color: var(--muted);}}',
  '@supports (-webkit-nbsp-mode: space){.mini-datetime[type="time"][data-empty]:is(:valid, [required]):not(:focus)::before{content: "Time";}}',
  '@supports (-webkit-nbsp-mode: space){.mini-datetime[type="datetime-local"][data-empty]:is(:valid, [required]):not(:focus)::before{content: "Day and time";}}',
  // The second text of a notice stays inside it in an app (tokens.css).
  ".mini-toast .td{box-sizing: border-box;}",
  // Under a finger a checkbox is level with its label's first line, a menu row has no key hint and a stepped number keeps its room; a dialog with no body leaves none (tokens.css, controls.css).
  ".mini-num[data-steppers]{min-width: calc(var(--hit-sm) * 2 + var(--sp-10));}",
  ':root[data-pointer="coarse"] .mi > .mi-k[aria-hidden="true"]{display: none;}',
  ".mini-dialog > .db:empty{display: none;}",
  ".mini-dialog > .dh:has(+ .db:empty){padding-bottom: var(--sp-4);}",
  ':root[data-pointer="coarse"] :is(.mini-check, .mini-radio){align-items: flex-start !important;padding-block: max(0px, (var(--hit-sm) - 1lh) / 2);box-sizing: border-box;}',
  ':root[data-pointer="coarse"] :is(.mini-check, .mini-radio) > .box{margin-top: round((1lh - 20px) / 2, 1px) !important;}',
  // The quiet line that says where something was sent (parts/wentTo.css).
  ".mini-went{display: inline-flex;align-items: center;gap: var(--sp-1);min-width: 0;max-width: 100%;color: var(--muted);font-size: var(--fs-sm);line-height: var(--lh);}",
  ".mini-went > .mini-went-words{min-width: 0;overflow: hidden;text-overflow: ellipsis;white-space: nowrap;}",
  ".mini-went > :is(svg, .btn){flex: none;}",
  ".mini-went > .btn.ghost{color: inherit;font-size: inherit;font-weight: var(--fw-medium);}",
  ".mini-went > .btn.ghost:hover{color: var(--ink);}",
  // A notice with one short action keeps its button beside the words (tokens.css).
  ".mini-toast.acts:not(:has(> .td)):not(:has(.ta > :nth-child(2))) > .tt{flex: 1 1 170px;}",
  ".mini-toast.acts:not(:has(> .td)):not(:has(.ta > :nth-child(2))) > .ta{order: 0;width: auto;margin-inline-start: auto;}",
  ".mini-toast.acts:not(:has(> .td)):not(:has(.ta > :nth-child(2))):has(> .tx){padding-inline-end: calc(var(--hit-sm) + var(--sp-35));}",
  ".mini-toast.acts:not(:has(> .td)):not(:has(.ta > :nth-child(2))) > .tx{position: absolute;inset-block-start: calc(50% - var(--hit-sm) / 2);inset-inline-end: var(--sp-2);}",
  // A short second text of a menu row goes to its next line whole under a finger (tokens.css).
  ':root[data-pointer="coarse"] .mi:not(.mi-stack) .mi-sub{display: inline-block;max-width: 100%;}',
  // The "+3" after the faces has no ring under a finger (tokens.css).
  ':root[data-pointer="coarse"] .presence-more{margin-left: 0;}',
  ':root[data-pointer="coarse"] .presence-more:not(:hover, :active){border-color: transparent;background: transparent;}',
  // Right to left: native select chevron, slider fill, switch and date parts.
  '[dir="rtl"] select.inp:not([multiple], [size]:not([size="1"])){padding-right: var(--sp-25);padding-left: calc(var(--sp-2) * 3 + var(--sp-15));background-position: 13px 50%, 16px 50%;}',
  ':where([dir="rtl"]) .mini-range::-webkit-slider-runnable-track{background: linear-gradient(to left, var(--accent) var(--p), var(--faint) var(--p));}',
  '[dir="rtl"] .inp::-webkit-datetime-edit{direction: ltr;}',
  '[dir="rtl"] .mini-switch{scale: -1 1;}',
  // Fieldset (components.tsx): a legend WebKit does not count twice.
  ".mini-fieldset{min-width: 0;margin: 0;padding: 0;border: 0;}",
  ".mini-fieldset > legend{float: left;width: 100%;padding: 0;}",
  ".mini-fieldset > .mini-fieldset-in{clear: both;}",
  // A banner with a button and a cross: the cross keeps the end of the first line.
  ".mini-banner:has(> .mini-banner-actions):has(> .mini-banner-dismiss){position: relative;padding-inline-end: calc(var(--icon-hit) + var(--sp-25) + var(--sp-2));}",
  ".mini-banner > .mini-banner-actions + .mini-banner-dismiss{position: absolute;inset-block-start: var(--sp-1);inset-inline-end: var(--sp-3);}",
  // A long LinkButton wraps inside its place.
  ".btn.mini-linkbtn{max-width: 100%;white-space: normal;overflow-wrap: break-word;}",
  ":is(td, th) > .btn.mini-linkbtn:not(.mini-linkbtn-inline){white-space: nowrap;}",
  // No key caps under a finger, and cut words in a one-line field end in an ellipsis.
  ':root[data-pointer="coarse"] :is(.btn .kbd, button > .kbd, [role="option"] .kbd, [aria-hidden="true"][title^="Press / "], [aria-hidden="true"][class$="-key"]){display:none}',
  ":where(input:not(:focus)){text-overflow:ellipsis}",
  // The toasts mark themselves as behind a dialog or the command bar; asking the page is left for a kit that does not (toastsBehind.ts).
  ':root .mini-toasts[data-behind="dialog"]{z-index: var(--z-dialog-scrim);}',
  ':root .mini-toasts[data-behind="picker"]{z-index: var(--z-picker-scrim);}',
  // No icon slot in a menu where no row has an icon.
  ":is(.mini-menu, .mini-menu-rows):not(:has(.mi > .mi-ic:first-child:not(:empty))) .mi > .mi-ic:first-child{display: none;}",
  // A text button that starts a line: its words start where the line does (tokens.css).
  ".btn.ghost.flush{margin-inline-start:-12px}",
  ".btn.ghost.sm.flush{margin-inline-start:-9px}",
  // A window's group with a name is as tall as what it holds, on Linux too (controls.css).
  ":where(fieldset:has(> legend:not(.sr-only, .sr, .visually-hidden))){max-height: max-content;}",
  // The heading over a group of rows in a side list (parts/sideHead.css).
  ".mini-sh{display: flex;flex: none;align-items: center;gap: var(--sp-15);box-sizing: border-box;width: 100%;min-width: 0;min-height: var(--hit-sm);margin: var(--sp-25) 0 0;padding: 0 var(--sp-2);border: 0;border-radius: var(--r-md);background: transparent;color: var(--muted);font: inherit;font-size: var(--fs-meta);font-weight: var(--fw-semibold);line-height: var(--lh-tight);letter-spacing: .01em;text-align: start;cursor: default;user-select: none;-webkit-user-select: none;}",
  ".mini-sh:first-child{margin-top: 0;}",
  ".mini-sh-t{min-width: 0;overflow: hidden;text-overflow: ellipsis;white-space: nowrap;}",
  ".mini-sh-icon{display: flex;flex: none;}",
  ".mini-sh-n{margin-inline-start: auto;font-weight: var(--fw-medium);font-variant-numeric: tabular-nums;}",
  ".mini-sh-chev{display: flex;flex: none;margin-inline-start: calc(-1 * var(--sp-05));transition: transform var(--dur-base) var(--ease), opacity var(--dur-fast) var(--ease);}",
  '[dir="rtl"] .mini-sh-chev{transform: scaleX(-1);}',
  '.mini-sh[aria-expanded="true"] .mini-sh-chev{transform: rotate(90deg);}',
  '@media (hover: hover) and (pointer: fine){.mini-sh[aria-expanded="true"]:not(:hover, :focus-visible) .mini-sh-chev{opacity: 0;}}',
  "button.mini-sh:hover{background: var(--hover);color: var(--ink2);}",
  "button.mini-sh:active{background: var(--press);}",
  "button.mini-sh:focus-visible{outline-offset: calc(-1 * var(--bw-strong));}",
  '.mini-sh[data-tone="attention"]{color: var(--agent-ink);}',
  ':root[data-motion="reduced"] .mini-sh-chev{transition: none;}',
  '@media (prefers-reduced-motion: reduce){:root:not([data-motion="full"]) .mini-sh-chev{transition: none;}}',
  // An empty tick box or round button on Linux, where the system draws it white in the dark too (#3406).
  '@supports (-webkit-nbsp-mode: space){:where(:root[data-platform="linux"]) :where(input[type="checkbox"]:not(:checked, :indeterminate)){appearance: none;width: 12px;height: 12px;border: 1px solid var(--muted);border-radius: var(--r-xs);background: var(--field);}}',
  '@supports (-webkit-nbsp-mode: space){:where(:root[data-platform="linux"]) :where(input[type="radio"]:not(:checked)){appearance: none;width: 12px;height: 12px;border: 1px solid var(--muted);border-radius: var(--r-round);background: var(--field);}}',
];

/** Comments out, whitespace collapsed to one space, and none left around braces and semicolons. */
function normalise(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\s+/g, " ").replace(/\s*([{};])\s*/g, "$1").trim();
}

/** The top-level statements and blocks of normalised CSS. */
function splitTop(css: string): string[] {
  const items: string[] = [];
  let start = 0;
  let depth = 0;
  let paren = 0;
  let quote = "";
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (quote) { if (c === "\\") i++; else if (c === quote) quote = ""; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === "(") paren++;
    else if (c === ")") paren = Math.max(0, paren - 1);
    else if (paren > 0) continue;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) { items.push(css.slice(start, i + 1)); start = i + 1; }
    else if (c === ";" && depth === 0) { items.push(css.slice(start, i + 1)); start = i + 1; }
  }
  const rest = css.slice(start).trim();
  if (rest) items.push(rest);
  return items.map((s) => s.trim()).filter(Boolean);
}

const CONTAINER = /^@(?:media|supports|layer|container|scope|starting-style|(?:-webkit-)?keyframes)\b/;

/** One entry per rule; a rule inside an at-rule block carries its wrapper, as in `@media (x){a{b:c}}`. */
function rulesOf(css: string, wrap: (rule: string) => string = (r) => r): string[] {
  const out: string[] = [];
  for (const item of splitTop(css)) {
    const open = item.indexOf("{");
    const prelude = open < 0 ? "" : item.slice(0, open).trim();
    if (open >= 0 && CONTAINER.test(prelude) && item.endsWith("}")) out.push(...rulesOf(item.slice(open + 1, -1), (r) => wrap(`${prelude}{${r}}`)));
    else out.push(wrap(item));
  }
  return out;
}

/** What the golden holds: the normalised CSS with its gated look blocks removed and each hook read as its fallback, as one entry per rule. */
function reduce(normalised: string): string[] {
  return rulesOf(stripHooks(dropGated(normalised)));
}

/** Every `*.css` under `ui/kit/src`, by path relative to it, in sorted order. */
function cssFiles(dir = here): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...cssFiles(p));
    else if (e.name.endsWith(".css")) out.push(relative(here, p).split("\\").join("/"));
  }
  return out.sort();
}

function reducedKit(): Record<string, string[]> {
  return Object.fromEntries(cssFiles().map((f) => [f, reduce(normalise(readFileSync(join(here, f), "utf8")))]));
}

/** a minus b as multisets: what `a` has more of. */
function surplus(a: readonly string[], b: readonly string[]): string[] {
  const left = new Map<string, number>();
  for (const x of b) left.set(x, (left.get(x) ?? 0) + 1);
  const out: string[] = [];
  for (const x of a) {
    const n = left.get(x) ?? 0;
    if (n > 0) left.set(x, n - 1);
    else out.push(x);
  }
  return out;
}

describe("stripHooks", () => {
  it("is the identity when there is no hook", () => {
    const css = ".a{color: var(--ink);box-shadow: 0 0 0 .5px var(--hair3), inset 0 1px 1px rgba(0,0,0,.03);}";
    expect(stripHooks(css)).toBe(css);
  });

  it("reads a nested var() in the fallback", () => {
    expect(stripHooks("color: var(--c-x, var(--ink, #123));")).toBe("color: var(--ink, #123);");
  });

  it("keeps commas in the fallback", () => {
    expect(stripHooks("box-shadow: var(--c-btn-sh, 0 0 0 .5px var(--hair3), inset 0 1px 1px rgba(0,0,0,.03));")).toBe(
      "box-shadow: 0 0 0 .5px var(--hair3), inset 0 1px 1px rgba(0,0,0,.03);",
    );
  });

  it("replaces two hooks in one value", () => {
    expect(stripHooks("border: var(--c-a, 1px) solid var(--c-b, var(--hair));")).toBe("border: 1px solid var(--hair);");
  });

  it("lists 41 distinct variable names", () => {
    expect(new Set(LOOK_VARIABLES).size).toBe(41);
  });
});

describe("reduce (the test's own reduction)", () => {
  it("replaces a hook whose fallback holds another var(), and leaves other variables alone", () => {
    const css = normalise(".a { color: var(--c-ink, var(--ink, var(--c-x, #123))); border: 1px solid var(--hair); }");
        expect(reduce(css)).toEqual([".a{color: var(--ink, #123);border: 1px solid var(--hair);}"]);
  });

  it("keeps a fallback whole when it has commas", () => {
    const css = normalise(".b { box-shadow: var(--c-btn-shadow, 0 0 0 .5px var(--hair3), inset 0 1px 1px rgba(0,0,0,.03)); }");
    expect(reduce(css)).toEqual([".b{box-shadow: 0 0 0 .5px var(--hair3), inset 0 1px 1px rgba(0,0,0,.03);}"]);
  });

  it("deletes a gated look block, keeps an ungated media block with its wrapper, and splits rules", () => {
    const css = normalise(`
      .c { color: red; }
      @media not ((forced-colors: active) or (prefers-contrast: more)) {
        :root[data-look~="x"]:not([data-contrast="more"]) .c { color: var(--c-y, blue); }
      }
      @media (forced-colors: active) { .c { border: 1px solid CanvasText; } .d { outline: 0; } }
      @media not ((forced-colors: active) or (prefers-contrast: more)) { .e { color: green; } }
    `);
    expect(reduce(css)).toEqual([
      ".c{color: red;}",
      "@media (forced-colors: active){.c{border: 1px solid CanvasText;}}",
      "@media (forced-colors: active){.d{outline: 0;}}",
      "@media not ((forced-colors: active) or (prefers-contrast: more)){.e{color: green;}}",
    ]);
  });
});

describe("the kit's CSS with every hook reduced to its fallback", () => {
  it("lists no hook in an ADDED_RULES entry", () => {
    for (const r of ADDED_RULES) expect(r, r).not.toContain("var(--c-");
  });

  it("is the golden plus exactly the rules ADDED_RULES lists", () => {
    const now = reducedKit();
    if (process.env.UPDATE_LOOK_GOLDEN) {
      // The golden holds the reduced CSS without the ADDED_RULES entries, so those stay listed (and reviewed) here.
      let left: readonly string[] = ADDED_RULES;
      const next: Record<string, string[]> = {};
      for (const f of Object.keys(now)) {
        next[f] = surplus(now[f] ?? [], left);
        left = surplus(left, now[f] ?? []);
      }
      writeFileSync(GOLDEN, `${JSON.stringify(next, null, 1)}\n`);
    }
    const golden = JSON.parse(readFileSync(GOLDEN, "utf8")) as Record<string, string[]>;
    expect(Object.keys(now)).toEqual(Object.keys(golden).sort());
    const extra: string[] = [];
    const missing: string[] = [];
    for (const f of Object.keys(now)) {
      extra.push(...surplus(now[f] ?? [], golden[f] ?? []));
      missing.push(...surplus(golden[f] ?? [], now[f] ?? []).map((r) => `${f}: ${r}`));
    }
    expect(missing, "rules the golden has and the CSS no longer has").toEqual([]);
    expect(surplus(extra, ADDED_RULES), "rules in the CSS that are in neither the golden nor ADDED_RULES").toEqual([]);
    expect(surplus(ADDED_RULES, extra), "ADDED_RULES entries that are not in the CSS").toEqual([]);
  });
});
