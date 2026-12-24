// Who the box talks to: Mini, or one of the person's bots. The name in the head is the button; with no bot there is nothing to choose, so
// it is only a name.
import { useRef, useState } from "preact/hooks";
import { BotAvatar, Icon, MenuItem, Popover } from "@mini/kit";
import type { GlanceBot } from "../../state/glanceChat";
import { MiniFace, type MiniMood } from "./MiniFace";

export function Face({ who, mood, size }: { who: GlanceBot | null; mood: MiniMood; size?: number }) {
  return who ? <BotAvatar seed={who.look.seed} hue={who.look.hue} glyph={who.look.glyph} icon={who.look.icon} state={mood === "listening" || mood === "speaking" ? "idle" : mood} size={size ?? 32} /> : <MiniFace mood={mood} size={size} />;
}

export function WhoName({ who, bots, onPick }: { who: GlanceBot | null; bots: readonly GlanceBot[]; onPick: (b: GlanceBot | null) => void }) {
  const btn = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const name = who?.title ?? "Mini";
  if (!bots.length) return <span class="mb-name">{name}</span>;
  const pick = (b: GlanceBot | null) => { setAt(null); onPick(b); };
  return (
    <>
      <button type="button" class="mb-name mb-who" ref={btn} aria-haspopup="menu" aria-expanded={!!at} title="Choose who to talk to"
        onClick={() => { const r = btn.current?.getBoundingClientRect(); setAt(at || !r ? null : { x: Math.max(8, Math.min(r.left, innerWidth - 248)), y: r.bottom + 4 }); }}>
        <span class="t">{name}</span><Icon name="down" size={12} />
      </button>
      {at && (
        <Popover x={at.x} y={at.y} width={240} label="Talk to" onClose={() => setAt(null)}>
          <MenuItem check={!who} onClick={() => pick(null)}>Mini</MenuItem>
          {bots.map((b) => <MenuItem key={b.id} check={who?.id === b.id} sub={b.line} onClick={() => pick(b)}><span class="mb-who-bot"><BotAvatar seed={b.look.seed} hue={b.look.hue} glyph={b.look.glyph} icon={b.look.icon} size="xs" /><span>{b.title}</span></span></MenuItem>)}
        </Popover>
      )}
    </>
  );
}
