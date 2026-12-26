// Quick style (Labs `labsLook`, docs/design/builder-look.md): the Style panel over the app's stage. Every press shows on the live
// app at once (the frame sets the variables on its own page); Keep hands the look to Builder, which writes it into the page as
// one step, and Cancel or Esc puts the app back as it was.
import { useMemo, useState } from "preact/hooks";
import { Button, Icon, Popover, Segmented } from "@mini/kit";
import { ACCENTS, applyLook, isHex, lookVars, readLook, TYPES, type Look } from "../core/look";

export interface LookPanelProps {
  /** The app's page as it is now: the panel starts from its accent and type. */
  html: string;
  x: number;
  y: number;
  /** Shows a look on the live app (`look` to the frame); an empty look puts the app's own back. */
  show: (vars: Record<string, string>, font?: string) => void;
  onKeep: (look: Look) => void;
  onClose: () => void;
  /** A change is running: Keep waits for it, so the style is not lost. */
  busy?: boolean;
}

export const LOOK_WIDTH = 300;

export function LookPanel({ html, x, y, show, onKeep, onClose, busy = false }: LookPanelProps) {
  const now = useMemo(() => readLook(html), [html]);
  // An app that names no typeface has the kit's, which is the device's own.
  const startType = (TYPES.find((t) => t.name === now.type) ?? (now.font === null ? TYPES[0] : undefined))?.value ?? "";
  const [accent, setAccent] = useState(isHex(now.accent) ? now.accent : "");
  const [font, setFont] = useState(startType);
  const look: Look = {
    ...(accent && accent !== now.accent ? { accent } : {}),
    ...(font && font !== startType ? { font } : {}),
  };
  const changed = Boolean(look.accent || look.font);
  const own = accent !== "" && !ACCENTS.some((s) => s.value === accent);
  // Some apps keep their colours or type their own way; then the model writes the change, and the panel says so before Keep.
  const byModel = useMemo(() => changed && "miss" in applyLook(html, look), [html, changed, look.accent, look.font]);
  const preview = (a: string, f: string) => show(lookVars({ accent: a }), f && f !== startType ? f : undefined);
  const pickAccent = (a: string) => { setAccent(a); preview(a, font); };
  const pickFont = (f: string) => { setFont(f); preview(accent, f); };
  const cancel = () => { show({}); onClose(); };
  const keep = () => { if (changed) onKeep(look); show({}); onClose(); };
  return (
    <Popover x={x} y={y} width={LOOK_WIDTH} label="Style" role="dialog" onClose={cancel}>
      <div class="bd-look">
        <fieldset class="bd-look-set">
        <legend class="bd-look-head">Accent colour</legend>
        <div class="bd-look-swatches">
          {ACCENTS.map((s) => (
            <button key={s.value} type="button" aria-pressed={accent === s.value} aria-label={s.name} title={s.name}
              class="bd-look-swatch" style={{ "--swatch": s.value }} onClick={() => pickAccent(s.value)} />
          ))}
          <label class="bd-look-swatch bd-look-any" title="Any colour" data-on={own ? "true" : undefined} style={{ "--swatch": own ? accent : "var(--fill2)" }}>
            {!own && <Icon name="plus" size={14} />}
            <input type="color" aria-label="Any colour" value={accent || ACCENTS[0].value}
              onInput={(e) => { const v = (e.currentTarget as HTMLInputElement).value; if (isHex(v)) pickAccent(v.toLowerCase()); }} />
          </label>
        </div>
        </fieldset>
        <p class="bd-look-head">Typeface</p>
        <Segmented kind="choice" label="Typeface" value={font} onChange={pickFont} items={TYPES.map((t) => ({ value: t.value, label: t.name }))} />
        {(busy || byModel) && (
          <p class="bd-look-note" role="status">{busy ? "Keep waits until the change that is running is done." : "Builder asks the AI to make this one, so it takes a little longer."}</p>
        )}
        <div class="bd-look-actions">
          <Button size="sm" onClick={cancel}>Cancel</Button>
          <Button size="sm" kind="primary" disabled={!changed || busy} onClick={keep}>Keep</Button>
        </div>
      </div>
    </Popover>
  );
}
