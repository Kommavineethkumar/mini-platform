// The box's one "+": what the person copied, or a picture of their screen. Each picture is taken because they pressed for it here, and
// waits in the box where they can look at it before it goes. Where the computer takes no pictures it is the plain "Add what you
// copied" button.
import { useRef, useState } from "preact/hooks";
import { IconButton, MenuItem, MenuSep, Popover } from "@mini/kit";
import { pictureOffers, takePicture, type PictureWant } from "../../state/screenPicture";

const PICTURES: Record<PictureWant, { label: string; icon: string }> = {
  window: { label: "Picture of a window", icon: "window" },
  area: { label: "Picture of part of the screen", icon: "cursor" },
  screen: { label: "Picture of the whole screen", icon: "laptop" },
};

export function AddMenu({ disabled, onCopied }: { disabled: boolean; onCopied: () => void }) {
  const btn = useRef<HTMLSpanElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const offers = pictureOffers.value;
  if (!offers.length) return <IconButton icon="copy" label="Add what you copied" disabled={disabled} onClick={onCopied} />;
  const go = (fn: () => void) => () => { setAt(null); fn(); };
  return (
    <span ref={btn}>
      <IconButton icon="plus" label="Add to your message" haspopup="menu" expanded={!!at} disabled={disabled}
        onClick={() => { const r = btn.current?.getBoundingClientRect(); setAt(at || !r ? null : { x: r.right - 260, y: r.bottom + 4 }); }} />
      {at && (
        <Popover x={at.x} y={at.y} width={260} label="Add to your message" onClose={() => setAt(null)}>
          <MenuItem icon="copy" onClick={go(onCopied)}>What you copied</MenuItem>
          <MenuSep />
          {offers.map((w) => <MenuItem key={w} icon={PICTURES[w].icon} onClick={go(() => takePicture(w))}>{PICTURES[w].label}</MenuItem>)}
        </Popover>
      )}
    </span>
  );
}
