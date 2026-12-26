// What a button looks like (../button.ts), at the top of the editor: the button itself as it will stand, its colour and its icon.
import { Icon, rovingNext } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useRef } from "preact/hooks";
import { BUTTON_TONES, type ButtonTone, TONE_NAMES } from "../button";

/** The picture on a button: its icon on a square of its colour. */
export const ButtonMark = ({ icon, size = 20 }: { icon: string; size?: number }) => <span class="rb-mark" aria-hidden="true"><Icon name={icon} size={size} /></span>;

export function ButtonLook({ title, icon, tone, icons, disabled, onTone }: { title: string; icon: string; tone: ButtonTone; icons: ComponentChildren; disabled: boolean; onTone: (t: ButtonTone) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const keys = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const flat = ({ ArrowDown: "ArrowRight", ArrowUp: "ArrowLeft" } as Record<string, string>)[e.key];
    const next = rovingNext(BUTTON_TONES.map((value) => ({ value })), tone, flat ?? e.key, false);
    if (!next) return;
    e.preventDefault();
    onTone(next.value);
    (box.current?.children[BUTTON_TONES.indexOf(next.value)] as HTMLElement | undefined)?.focus();
  };
  return (
    <div class="rb-look">
      <div class="rb-tile rb-still mini-tone" data-tone={tone} aria-hidden="true"><ButtonMark icon={icon} /><span class="rb-name">{title.trim() || "Your button"}</span></div>
      <div class="rb-look-pick">
        <div>
          <div class="lbl">Colour</div>
          <div ref={box} class="rb-tones" role="radiogroup" aria-label="Colour" onKeyDown={keys}>
            {BUTTON_TONES.map((t) => (
              // biome-ignore lint/a11y/useSemanticElements: a swatch, drawn as a round button; a native radio would look different
              <button key={t} type="button" role="radio" class="rb-tone mini-tone" data-tone={t} aria-checked={t === tone} aria-label={TONE_NAMES[t]} title={TONE_NAMES[t]} tabIndex={t === tone ? 0 : -1} disabled={disabled} onClick={() => onTone(t)}>
                {t === tone && <Icon name="check" size={12} />}
              </button>
            ))}
          </div>
        </div>
        <div><div class="lbl">Icon</div>{icons}</div>
      </div>
    </div>
  );
}
