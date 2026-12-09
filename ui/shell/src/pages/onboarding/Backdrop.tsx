// Theme backdrop behind setup (Labs, `labs.backdrop`, off by default). The theme in use draws it: the chosen pack's own
// `backdrop` block, filled from its palette (state/backdrop.ts). Before a pack is chosen, an installed pack that brings a
// backdrop of its own (an organisation's theme, installed for its joiners through the portal) draws it; with neither, Mini's
// own colours. Particles part round the setup card, as the grain in the design post parts round its logomark.
import { backdropPack, MINI_PALETTE, opaqueHex, resolveBackdrop, type BackdropPalette, type ResolvedBackdrop } from "../../state/backdrop";
import { resolvedTheme } from "../../state/store";
import { allPacks, installedPacks, packById, themePackPref, type PackMode, type ThemePack } from "../../state/themePack";
import { choosePack } from "../../state/packLayout";
import { ThemeBackdrop } from "../../frame/ThemeBackdrop";
import { liveLayout } from "../settings/packSetters";
import { useRef } from "preact/hooks";

/** The page's own colours for the mode in use, falling back to Mini's where a token cannot be read (Liquid Glass makes the ground clear). */
function pagePalette(mode: PackMode): BackdropPalette {
  const fallback = MINI_PALETTE[mode];
  try {
    const cs = getComputedStyle(document.documentElement);
    const read = (name: string) => opaqueHex(cs.getPropertyValue(name));
    return { ground: read("--ground") ?? fallback.ground, ink: read("--ink") ?? fallback.ink, accent: read("--accent") ?? read("--sys-accent") ?? fallback.accent };
  } catch { return fallback; }
}

/** The backdrop setup draws for this choice of pack, these installed packs and this mode. */
export function setupBackdrop(chosen: ThemePack | null, installed: readonly ThemePack[], mode: PackMode, page: BackdropPalette): ResolvedBackdrop {
  const pack = backdropPack(chosen, installed);
  if (!pack) return resolveBackdrop(null, page, mode);
  const p = pack[mode];
  // The chosen pack's accent gives way to the person's own accent, as everywhere else; an organisation's pack keeps its own.
  return resolveBackdrop(pack.backdrop, { ground: p.ground, ink: p.ink, accent: pack === chosen ? page.accent ?? p.accent : p.accent ?? page.accent }, mode);
}

export function OnboardingBackdrop() {
  const mode = resolvedTheme.value;
  const spec = setupBackdrop(packById(themePackPref.value), installedPacks.value, mode, pagePalette(mode));
  return <ThemeBackdrop spec={spec} avoid=".onb-card" label="setup" />;
}

/** One look in the picker: Mini's own (id null), or a pack, with the two colours its swatch shows in the mode in use. */
export interface Look { id: string | null; name: string; ground: string; accent: string }
export function looksFor(packs: readonly ThemePack[], mode: PackMode, page: BackdropPalette): Look[] {
  const mini = MINI_PALETTE[mode];
  return [
    { id: null, name: "Mini", ground: mini.ground, accent: page.accent ?? mini.accent ?? mini.ink },
    ...packs.map((p) => ({ id: p.id, name: p.name, ground: p[mode].ground, accent: p[mode].accent ?? p[mode].ink })),
  ];
}

/**
 * "Your look", on setup's first screen with the lab on: every theme this Mini has (Mini's own, the packs that ship with it,
 * installed ones such as an organisation's, and the person's own) as a swatch. Choosing one changes the theme there and then
 * (the same as Settings › Appearance › Theme pack), and the backdrop behind setup moves to it as a wave from the swatch.
 */
export function LookPicker() {
  const mode = resolvedTheme.value;
  const looks = looksFor(allPacks.value, mode, pagePalette(mode));
  const chosen = themePackPref.value;
  const at = Math.max(0, looks.findIndex((l) => l.id === chosen));
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const pick = (i: number) => { const l = looks[i]; if (l) choosePack(l.id, liveLayout); refs.current[i]?.focus(); };
  const onKey = (e: KeyboardEvent) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    pick((at + step + looks.length) % looks.length);
  };
  return (
    <div class="onb-looks" data-onb-looks>
      <div class="onb-looks-row" role="radiogroup" aria-label="Your look" onKeyDown={onKey}>
        {looks.map((l, i) => (
          // biome-ignore lint/a11y/useSemanticElements: a roving-tabindex radiogroup of swatch buttons, per the ARIA radio group pattern
          <button type="button" role="radio" key={l.id ?? "mini"} aria-checked={i === at} tabIndex={i === at ? 0 : -1} aria-label={l.name} title={l.name}
            class="onb-look onb-press" ref={(el) => { refs.current[i] = el; }} onClick={() => pick(i)}
            style={{ "--look-ground": l.ground, "--look-accent": l.accent }} />
        ))}
      </div>
      <div class="muted onb-fine" aria-hidden="true">Your look: {looks[at]?.name}. You can change it any time in Settings.</div>
    </div>
  );
}
