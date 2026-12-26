import { Button, Dialog, Field, Icon, useRovingGrid } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { appColour, faceOf, glyphName, ICON_CHOICES, type IconChoice } from "../core/appIcon";
import { MAX_NAME } from "../core/draftCreate";
import { isHex } from "../core/app/look";
import { ACCENTS } from "../core/look";
import type { Naming } from "../core/naming";
import type { Draft } from "../core/types";
import { FaceTile, Glyph } from "./AppFace";

// Name and icon (docs/design/builder-app-icons.md): the one place an app's name and icon are changed, opened from its name at the
// top of the working screen, from its card on Start, from About this app and Publish, and from Mini's own menu for the app.

export interface NameIconProps {
  /** The app as it is now. */
  draft: Draft;
  /** What the person sees it called now. */
  name: string;
  /** This Mini has the app, so the change goes there too. */
  inMini: boolean;
  /** A change to the app is running: what is saved is made once it is over. */
  busy: boolean;
  onSave: (to: Naming) => void;
  onClose: () => void;
}

/** The icon as the person set it here. A part that is still what the app has by itself is left out, so it goes on following the app. */
function choiceOf(draft: Draft, glyph: string, colour: string | undefined, drawing: boolean): IconChoice | undefined {
  const own = faceOf({ ...draft, icon: undefined });
  if (drawing) return undefined;
  const choice: IconChoice = { ...(glyph !== own.glyph || own.drawn ? { glyph } : {}), ...(colour ? { colour } : {}) };
  return Object.keys(choice).length > 0 ? choice : undefined;
}

export function NameIcon({ draft, name: now, inMini, busy, onSave, onClose }: NameIconProps) {
  const first = useMemo(() => faceOf(draft), [draft]);
  const [name, setName] = useState(now);
  const [glyph, setGlyph] = useState(first.glyph);
  const [colour, setColour] = useState<string | undefined>(draft.icon?.colour);
  /** The icon Mini drew for this app, when it has one: the first thing to pick, until a symbol or a colour is. */
  const art = useMemo(() => { const own = faceOf({ ...draft, icon: undefined }); return own.drawn ? own : undefined; }, [draft]);
  const [drawing, setDrawing] = useState(first.drawn !== undefined);
  const symbols = useMemo(() => ["", ...(first.glyph && !ICON_CHOICES.includes(first.glyph) ? [first.glyph] : []), ...ICON_CHOICES], [first.glyph]);
  const grid = useRovingGrid(symbols.length + (art ? 1 : 0));
  const box = useRef<HTMLDivElement>(null);
  // The name is what most people came for, so it has the keyboard, at its end. It is not selected: Mini offers its text actions
  // over a selection, which would cover the rest of the dialog.
  useEffect(() => { const f = box.current?.querySelector("input"); f?.focus(); f?.setSelectionRange(f.value.length, f.value.length); }, []);

  const said = name.trim().slice(0, MAX_NAME);
  const icon = choiceOf(draft, glyph, colour, drawing);
  const face = faceOf({ ...draft, name: said || now, icon });
  const changed = (said !== "" && said !== now) || face.glyph !== first.glyph || face.colour !== first.colour || face.drawn !== first.drawn;
  const own = faceOf({ ...draft, icon: undefined }).colour;
  const custom = colour !== undefined && colour !== own && !ACCENTS.some((s) => s.value === colour);
  const save = () => { if (changed && said) onSave({ name: said, ...(icon ? { icon } : {}) }); };
  return (
    <Dialog title="Name and icon" width={460} onClose={onClose}
      footer={(
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="primary" disabled={!changed || !said} onClick={save}>Save</Button>
        </>
      )}>
      <div class="bd-name" ref={box}>
        <div class="bd-name-top">
          <FaceTile face={face} size={56} />
          <div class="grow">
            <Field label="App name" value={name} onInput={(v) => setName(v.slice(0, MAX_NAME))} onEnter={save}
              {...(said ? {} : { error: "Give the app a name." })} />
          </div>
        </div>
        <fieldset class="bd-look-set">
          <legend class="bd-look-head">Colour</legend>
          <div class="bd-look-swatches">
            <button type="button" class="bd-look-swatch" aria-pressed={!drawing && (colour === undefined || colour === own)} aria-label={draft.app && appColour(draft.app.html) ? "The app's own colour" : "Mini's pick"}
              title={draft.app && appColour(draft.app.html) ? "The app's own colour" : "Mini's pick"} style={{ "--swatch": own }} onClick={() => { setDrawing(false); setColour(undefined); }} />
            {ACCENTS.filter((s) => s.value !== own).map((s) => (
              <button key={s.value} type="button" class="bd-look-swatch" aria-pressed={!drawing && colour === s.value} aria-label={s.name} title={s.name} style={{ "--swatch": s.value }} onClick={() => { setDrawing(false); setColour(s.value); }} />
            ))}
            <label class="bd-look-swatch bd-look-any" title="Any colour" data-on={custom ? "true" : undefined} style={{ "--swatch": custom ? colour : "var(--fill2)" }}>
              {!custom && <Icon name="plus" size={14} />}
              <input type="color" aria-label="Any colour" value={face.colour}
                onInput={(e) => { const v = (e.currentTarget as HTMLInputElement).value; if (isHex(v)) { setDrawing(false); setColour(v.toLowerCase()); } }} />
            </label>
          </div>
        </fieldset>
        <fieldset class="bd-look-set">
          <legend class="bd-look-head">Symbol</legend>
          {/* biome-ignore lint/a11y/useSemanticElements: a group of toggle buttons with one tab stop (the kit's roving grid) */}
          <div {...grid.props} class="bd-name-grid" role="group" aria-label="Symbol">
            {art && (
              <button type="button" data-grid-cell data-grid-focus tabIndex={grid.tabIndex(0)} class="bd-name-glyph" aria-pressed={drawing}
                aria-label="The icon Mini drew" title="The icon Mini drew" onClick={() => setDrawing(true)}>
                <FaceTile face={art} size={22} />
              </button>
            )}
            {symbols.map((g, i) => (
              <button key={g || "initials"} type="button" data-grid-cell data-grid-focus tabIndex={grid.tabIndex(i + (art ? 1 : 0))} class="bd-name-glyph" aria-pressed={!drawing && glyph === g}
                aria-label={g ? glyphName(g) : `Initials, ${face.letters}`} title={g ? glyphName(g) : "Initials"} onClick={() => { setDrawing(false); setGlyph(g); }}>
                {g ? <Glyph name={g} size={18} /> : <b>{face.letters}</b>}
              </button>
            ))}
          </div>
        </fieldset>
        {(busy || inMini) && (
          <p class="bd-look-note" role={busy ? "status" : undefined}>
            {busy ? "This changes as soon as the change that is running is done." : "It changes in your Mini too. What the app keeps and what you allowed stay the same."}
          </p>
        )}
      </div>
    </Dialog>
  );
}
