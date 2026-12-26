// The theme gallery: every theme as a small terminal, one press to use it in all of them, and a way back to the one from before.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, EmptyPanel, Field, Icon, MenuItem, MenuSep, Popover, SearchField, Segmented, Select, Toggle, useRovingGrid } from "@mini/kit";
import { EXPORTS, type ExportKind } from "./files";
import { NAME_MAX, cleanName, issues, nameTaken } from "./model";
import { type GalleryItem, type Picks, findThemes, galleryItems, picks as picksNow, themeName } from "./registry";
import { LINES, SAMPLES, type SampleId } from "./sample";
import { ThemePreview } from "./ThemePreview";
import type { ThemesApp } from "./useThemes";

type Tone = "all" | "dark" | "light";
type Mode = "light" | "dark";
/** How the gallery was left: the search and the sample are the same when it comes back from an edit or a try. */
export interface GalleryPlace { query: string; tone: Tone; sample: SampleId; mode: Mode; split: boolean; focus?: string; said?: string }

export function ThemeGallery({ app, place, setPlace }: { app: ThemesApp; place: GalleryPlace; setPlace: (p: Partial<GalleryPlace>) => void }) {
  const { query, tone, mode, split } = place;
  const now = picksNow();
  // One choice for both modes is shown, and picked, as the mode Mini is in.
  const forDark = split ? mode === "dark" : app.dark;
  const items = galleryItems(forDark, app.dark);
  const shown = findThemes(items, query, tone);
  const own = shown.filter((i) => i.own), rest = shown.filter((i) => !i.own);
  const sorted = [...own, ...rest];
  const yours = useMemo(() => app.yourLines(), [app]);
  const sample: SampleId = place.sample === "yours" && !yours ? "tests" : place.sample;
  const lines = sample === "yours" ? yours! : LINES[sample];
  const grid = useRovingGrid<HTMLDivElement>(sorted.length);
  const [menu, setMenu] = useState<{ item: GalleryItem; x: number; y: number; save: boolean } | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; value: string } | null>(null);
  const ready = app.state === "ready";

  const box = grid.props.ref;
  const landed = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!place.focus || landed.current === place.focus) return;
    const el = box.current?.querySelector<HTMLElement>(`[data-theme="${place.focus}"] [data-grid-focus]`);
    if (!el) return;
    landed.current = place.focus;
    el.focus();
    el.scrollIntoView?.({ block: "nearest" });
  }, [place.focus, sorted.length, box]);
  const goTo = (id: string) => { landed.current = undefined; setPlace({ focus: id }); };

  const use = (id: string) => {
    const next: Picks = split ? { ...now, [mode]: id } : { light: id, dark: id };
    setPlace({ said: undefined });
    void app.choose(next);
  };
  const setSplit = (on: boolean) => {
    setPlace({ split: on, mode: app.dark ? "dark" : "light", said: undefined });
    const keep = now[app.dark ? "dark" : "light"];
    if (!on && now.light !== now.dark) void app.choose({ light: keep, dark: keep });
  };
  const rename = async () => {
    if (!renaming) return;
    const name = cleanName(renaming.value), t = app.own.find((x) => x.id === renaming.id);
    if (!t || !name || taken) return;
    if (name === t.name || await app.save({ ...t, name })) { setRenaming(null); goTo(t.id); }
  };
  const taken = renaming !== null && nameTaken(cleanName(renaming.value), items.filter((i) => i.id !== renaming.id).map((i) => i.name));
  const remove = async (i: GalleryItem) => {
    const at = sorted.indexOf(i), next = sorted[at + 1] ?? sorted[at - 1];
    setPlace({ said: undefined });
    if (await app.remove(i.id) && next) goTo(next.id);
  };
  const copy = async (i: GalleryItem) => { const id = await app.duplicate(i); if (id) { setPlace({ query: "", tone: "all", said: undefined }); goTo(id); } };
  const act = (fn: (i: GalleryItem) => void) => () => { const m = menu; setMenu(null); if (m) fn(m.item); };

  const card = (i: GalleryItem, at: number) => {
    const uses = split ? (now.light === i.id ? (now.dark === i.id ? "Light and dark mode" : "Light mode") : now.dark === i.id ? "Dark mode" : "") : now[app.dark ? "dark" : "light"] === i.id ? "In use" : "";
    const on = split ? now[mode] === i.id : !!uses;
    const poor = i.own ? issues(i.colors).length : 0;
    const note = uses || (i.follows ? "Changes with light and dark" : poor ? `${poor} ${poor === 1 ? "colour is" : "colours are"} hard to read` : i.dark ? "Dark" : "Light");
    return (
      <li key={i.id} class="tg-card" data-grid-cell data-theme={i.id} data-on={on ? "" : undefined}>
        <button type="button" class="tg-use" data-grid-focus tabIndex={grid.tabIndex(at)} aria-pressed={on} aria-label={`${i.name}, ${note}`} onClick={() => use(i.id)}>
          <ThemePreview colors={i.colors} lines={lines} />
        </button>
        {renaming?.id === i.id ? (
          <form class="tg-rename" onSubmit={(e) => { e.preventDefault(); void rename(); }} onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); setRenaming(null); goTo(i.id); } }}>
            <Field ariaLabel={`New name for ${i.name}`} autoFocus value={renaming.value} onInput={(v) => setRenaming({ id: i.id, value: v.slice(0, NAME_MAX) })} error={taken ? "Another theme has this name." : undefined} />
            <Button size="sm" kind="primary" type="submit" disabled={!cleanName(renaming.value) || taken}>Rename</Button>
          </form>
        ) : (
          <div class="tg-foot">
            <span class="tg-words"><b title={i.name}>{i.name}</b><span class="tg-note" data-uses={uses ? "" : undefined}>{uses && <Icon name="check" size={12} />}<span>{note}</span></span></span>
            <span class="tg-more"><Button kind="ghost" size="sm" icon="more" label={`More for ${i.name}`} haspopup="menu" expanded={menu?.item.id === i.id} tabIndex={grid.tabIndex(at)}
              onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ item: i, x: r.right - 240, y: r.bottom + 4, save: false }); }} /></span>
          </div>
        )}
      </li>
    );
  };

  return (
    <Dialog class="tg" title="Themes" sub={split ? "Press a theme to use it in this mode." : "Press a theme to use it in your terminals."} width={960} onClose={app.close} canEscape={() => !renaming}
      footer={<>
        <Button icon="plus" disabled={!ready} onClick={() => app.edit(null)}>New theme</Button>
        <Button icon="upload" disabled={!ready} onClick={app.import}>Import…</Button>
        <span class="tg-gap" />
        {app.before && <Button icon="undo" onClick={() => void app.goBack()}>{`Back to ${app.before.light === app.before.dark ? themeName(app.before.light) : "what you had"}`}</Button>}
        <Button kind="primary" onClick={app.close}>Done</Button>
      </>}>
      <div class="tg-bar">
        <div class="tg-find"><SearchField label="Search themes" placeholder="Search by name or colour" value={query} onInput={(v) => setPlace({ query: v })} width="100%" /></div>
        <Segmented kind="choice" label="Show" value={tone} onChange={(v) => setPlace({ tone: v })} items={[{ value: "all", label: "All" }, { value: "dark", label: "Dark" }, { value: "light", label: "Light" }]} />
        <Select ariaLabel="What the pictures show" value={sample} width={180} onChange={(v) => setPlace({ sample: v })} options={[...SAMPLES, ...(yours ? [{ value: "yours" as const, label: "Your terminal" }] : [])]} />
      </div>
      <div class="tg-modes">
        <Toggle label="Another theme in dark mode" on={split} onChange={setSplit} />
        <span class="tg-modes-t" aria-hidden="true">Another theme in dark mode</span>
        {split && <Segmented kind="choice" label="Pick a theme for" value={mode} onChange={(v) => setPlace({ mode: v, tone: tone === "all" ? "all" : v })} items={(["light", "dark"] as const).map((m) => ({ value: m, label: <span class="tg-mode"><Icon name={m === "dark" ? "moon" : "sun"} size={13} />{m === "dark" ? "Dark mode" : "Light mode"}<em>{themeName(now[m])}</em></span> }))} />}
      </div>
      {app.state === "unavailable" && <p class="tg-problem" role="alert">Mini couldn’t read your own themes. Nothing was changed. <Button size="sm" onClick={() => void app.reload()}>Try again</Button></p>}
      {(place.said || app.gone) && (
        <div class="tg-said" role="status">
          <span>{app.gone ? `Deleted “${app.gone.theme.name}”` : place.said}</span>
          {app.gone && <Button size="sm" label={`Undo deleting ${app.gone.theme.name}`} onClick={() => void app.undoRemove().then((id) => { if (id) goTo(id); })}>Undo</Button>}
        </div>
      )}
      <div {...grid.props} class="tg-all">
        {!!own.length && <section aria-labelledby="tg-own"><h3 id="tg-own">Yours</h3><ul class="tg-grid">{own.map((i, n) => card(i, n))}</ul></section>}
        {!!rest.length && <section aria-labelledby="tg-mini"><h3 id="tg-mini">{own.length ? "From Mini" : "All themes"}</h3><ul class="tg-grid">{rest.map((i, n) => card(i, own.length + n))}</ul></section>}
      </div>
      {!sorted.length && <EmptyPanel size="compact" icon="search" announce title="No theme looks like that" body="Try a colour, such as “green” or “warm”." action={{ label: "Show all themes", onClick: () => setPlace({ query: "", tone: "all" }) }} />}

      {menu && (
        <Popover x={menu.x} y={menu.y} width={240} onClose={() => setMenu(null)} label={menu.save ? `Save ${menu.item.name} as a file` : `More for ${menu.item.name}`}>
          {menu.save
            ? EXPORTS.map((x) => <MenuItem key={x.kind} icon="doc" sub={`.${x.ext.split(".").at(-1)}`} onClick={act((i) => app.export(i, x.kind as ExportKind))}>{`For ${x.label}`}</MenuItem>)
            : <>
              <MenuItem icon="eye" onClick={act((i) => app.tryOut(i.id, sorted.map((x) => x.id), split ? mode : null))}>Try it in the terminal</MenuItem>
              {menu.item.own
                ? <MenuItem icon="edit" disabled={!ready} onClick={act((i) => app.edit({ theme: app.own.find((t) => t.id === i.id)! }))}>Edit…</MenuItem>
                : <MenuItem icon="edit" disabled={!ready} onClick={act((i) => app.edit({ from: i }))}>Make your own from it…</MenuItem>}
              {menu.item.own && <MenuItem icon="text" disabled={!ready} onClick={act((i) => setRenaming({ id: i.id, value: i.name }))}>Rename…</MenuItem>}
              <MenuItem icon="copy" disabled={!ready} onClick={act((i) => void copy(i))}>Duplicate</MenuItem>
              <MenuItem icon="download" onClick={() => setMenu({ ...menu, save: true })}>Save as a file…</MenuItem>
              {menu.item.own && <><MenuSep /><MenuItem icon="trash" danger disabled={!ready} onClick={act((i) => void remove(i))}>Delete</MenuItem></>}
            </>}
        </Popover>
      )}
    </Dialog>
  );
}
