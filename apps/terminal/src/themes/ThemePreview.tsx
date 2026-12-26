// A theme as a small terminal. Decoration: what it shows is said in words beside it, so a screen reader skips it.
import type { JSX } from "preact";
import { ANSI_KEYS, COLOR_KEYS, type ColorKey, type Colors } from "./model";
import type { Line } from "./sample";

/** The theme's colours as custom properties, for everything drawn inside. */
export const themeVars = (c: Colors): JSX.CSSProperties => Object.fromEntries(COLOR_KEYS.map((k) => [`--tp-${k}`, c[k]])) as JSX.CSSProperties;

export function ThemePreview({ colors, lines, big, onPick }: { colors: Colors; lines: readonly Line[]; big?: boolean; /** Press a colour in the picture to go to it (the editor). The same colours are in the list beside it. */ onPick?: (key: ColorKey) => void }) {
  const press = onPick && ((e: MouseEvent) => {
    const key = (e.target as Element).closest<HTMLElement>("[data-tp]")?.dataset.tp;
    if (key) onPick(key as ColorKey);
  });
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a short cut for a pointer; the list beside it has every colour by name
    // biome-ignore lint/a11y/useKeyWithClickEvents: the same
    <div class={`tp${big ? " tp-big" : ""}`} aria-hidden="true" style={themeVars(colors)} data-tp="background" data-pick={onPick ? "" : undefined} onClick={press}>
      <div class="tp-lines">
        {lines.map((line, i) => (
          <div class="tp-line" key={i}>{line.map(([key, text, mark], j) => (
            <span key={j} data-tp={mark === "selected" ? "selection" : key} data-mark={mark} style={mark === "cursor" ? undefined : { color: `var(--tp-${key})` }}>{text}</span>
          ))}{!line.length && " "}</div>
        ))}
      </div>
      <div class="tp-dots">{ANSI_KEYS.map((k) => <i key={k} data-tp={k} style={{ background: `var(--tp-${k})` }} />)}</div>
    </div>
  );
}
