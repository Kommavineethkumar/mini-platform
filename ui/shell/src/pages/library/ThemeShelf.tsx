// Themes in the Library (Portal flow LIB-16): the Themes chip shows the catalogue's theme packs as a shelf. Each card draws a
// small preview window in the pack's own colours, read from the pack's manifest with the same checks a theme file goes through
// (state/themePack.ts `parseThemePack`), for the light or dark Mini is in now. An installed pack is chosen with "Use this theme",
// the same path as Settings › Appearance › Theme pack (`switchPack`); one not installed is got through the usual install review.
// Nothing here is fetched or sent: the colours are data in the catalogue.
import { Button, Empty, Pill } from "@mini/kit";
import { resolvedTheme } from "../../state/store";
import { packById, parseThemePack, themePackPref, type PackMode, type ThemePack } from "../../state/themePack";
import { switchPack } from "../../state/themeWipeShell";
import { catalogKey, isThemePack, type RichEntry } from "./logic";

type WithManifest = RichEntry & { manifest?: { pack?: { type?: string; theme?: unknown } } };

/** The pack an entry carries, read with the theme file's checks; null when it carries none or it fails them. */
export function entryPack(e: RichEntry): ThemePack | null {
  const m = (e as WithManifest).manifest;
  if (!isThemePack(e) || !m?.pack?.theme) return null;
  const r = parseThemePack({ kind: "pack", theme: m.pack.theme });
  return r.ok ? r.pack : null;
}

/** What the card offers: Use (installed, readable, not chosen), In use (chosen), Install (not installed), or a line saying why not. */
export type ThemeOffer = { kind: "use" } | { kind: "inUse" } | { kind: "get" } | { kind: "none"; why: string };
export function themeOffer(e: RichEntry, pack: ThemePack | null, chosen: string | null, known: (id: string) => boolean): ThemeOffer {
  if (!pack) return { kind: "none", why: "Mini can't read this pack's colours." };
  if (!e.installed) return e.availability === "available" || e.availability === "required" ? { kind: "get" } : { kind: "none", why: "Not available here." };
  if (chosen === pack.id) return { kind: "inUse" };
  if (!known(pack.id)) return { kind: "none", why: "Turn it on in Installed to use it." };
  return { kind: "use" };
}

const SIDEBAR_WORDS: Record<string, string> = { full: "Full sidebar", rail: "Sidebar as a rail", hidden: "No sidebar" };

/** The preview window, in the pack's own tokens: sidebar, ground, a raised card with ink and muted text, and an accent button. */
export function ThemePreview({ pack, mode }: { pack: ThemePack; mode: PackMode }) {
  const p = pack[mode];
  const vars = {
    "--tp-ground": p.ground, "--tp-raised": p.raised, "--tp-side": p.side, "--tp-ink": p.ink, "--tp-muted": p.muted,
    "--tp-hair": p.hair ?? p.faint, "--tp-accent": p.accent ?? p.ink, "--tp-on-accent": p.onAccent ?? p.ground,
  } as Record<string, string>;
  const rail = pack.layout.sidebar === "rail";
  return (
    <div class={`tp-win${rail ? " rail" : ""}`} style={vars} role="img" aria-label={`${pack.name} preview, ${mode}`} data-testid="theme-preview" data-mode={mode}>
      <div class="tp-side" aria-hidden="true"><span class="tp-dot" /><span class="tp-dot" /><span class="tp-dot" /></div>
      <div class="tp-main" aria-hidden="true">
        <div class="tp-card"><b>{pack.name}</b><span>Quiet text</span><span class="tp-btn">Open</span></div>
      </div>
    </div>
  );
}

export function ThemeShelf({ entries, onGet, onDetails, toast }: { entries: RichEntry[]; onGet: (e: RichEntry) => void; onDetails: (e: RichEntry) => void; toast: (t: string) => void }) {
  const themes = entries.filter(isThemePack);
  const mode: PackMode = resolvedTheme.value;
  const chosen = themePackPref.value;
  if (!themes.length) return <Empty icon="layers" title="No theme packs here" sub="Theme packs from your portals show up here. Mini's own themes are in Settings › Appearance." />;
  return (
    <section class="tp-shelf" aria-label="Theme packs" data-testid="theme-shelf">
      {themes.map((e) => {
        const pack = entryPack(e);
        const offer = themeOffer(e, pack, chosen, (id) => packById(id) !== null);
        return (
          <article class="card tp-item" key={catalogKey(e)} aria-label={`${e.name}, theme pack`} data-theme-pack={pack?.id ?? ""}>
            {pack ? <ThemePreview pack={pack} mode={mode} /> : <div class="tp-win tp-none muted">No preview</div>}
            <div class="tp-txt">
              <b>{e.name}</b>
              <span class="muted">Theme pack · {e.publisher}{pack?.layout.sidebar ? ` · ${SIDEBAR_WORDS[pack.layout.sidebar]}` : ""}</span>
            </div>
            <div class="tp-acts">
              {offer.kind === "use" && pack && <Button size="sm" kind="primary" label={`Use this theme: ${e.name}`} onClick={() => { if (switchPack(pack.id)) toast(`${pack.name} is your theme. Change it in Settings › Appearance.`); }}>Use this theme</Button>}
              {offer.kind === "inUse" && <Pill kind="ok" dot>In use</Pill>}
              {offer.kind === "get" && <Button size="sm" label={`Install ${e.name}`} onClick={() => onGet(e)}>Install</Button>}
              <Button size="sm" kind="ghost" label={`Details of ${e.name}`} onClick={() => onDetails(e)}>Details</Button>
            </div>
            {offer.kind === "none" && <div class="muted tp-why">{offer.why}</div>}
          </article>
        );
      })}
    </section>
  );
}
