// The picture and the colour of a button or a page: two groups of choices, each with a name a screen reader can say.
import { Icon, RadioGroup } from "@mini/kit";
import { TONES, type Tone } from "./model";

const TONE_NAMES: Record<Tone, string> = { blue: "Blue", green: "Green", teal: "Teal", violet: "Violet", pink: "Pink", red: "Red", orange: "Orange", amber: "Yellow" };
/** Kit icons that mean something on a button, with a plain name each. */
export const ICON_CHOICES: readonly (readonly [icon: string, name: string])[] = [
  ["zap", "Lightning"], ["star", "Star"], ["play", "Play"], ["pause", "Pause"], ["stop", "Stop"], ["check", "Tick"], ["plus", "Plus"], ["edit", "Pencil"],
  ["note", "Note"], ["doc", "Page"], ["folder", "Folder"], ["cal", "Calendar"], ["clock", "Clock"], ["bell", "Bell"], ["mail", "Mail"], ["chat", "Chat"],
  ["agent", "Agent"], ["user", "Person"], ["users", "People"], ["phone", "Call"], ["mic", "Microphone"], ["speaker", "Speaker"], ["image", "Picture"], ["present", "Screen"],
  ["globe", "Web"], ["search", "Search"], ["bookmark", "Bookmark"], ["link", "Link"], ["send", "Send"], ["share", "Share"], ["download", "Download"], ["upload", "Upload"],
  ["term", "Terminal"], ["code", "Code"], ["branch", "Branch"], ["server", "Server"], ["chart", "Chart"], ["bag", "Shopping bag"], ["tag", "Label"], ["flag", "Flag"],
  ["sun", "Sun"], ["moon", "Moon"], ["map", "Map"], ["key", "Key"], ["lock", "Lock"], ["wand", "Wand"], ["layers", "Layers"], ["grid", "Grid"],
  ["popout", "Open"], ["sync", "Refresh"], ["history", "History"], ["trash", "Bin"],
];

export function Looks({ icon, tone, onIcon, onTone }: { icon: string; tone: Tone; onIcon: (icon: string) => void; onTone: (tone: Tone) => void }) {
  // One that was chosen in another version of Mini is still among the choices.
  const icons = ICON_CHOICES.some(([i]) => i === icon) ? ICON_CHOICES : [[icon, "The one it has"] as const, ...ICON_CHOICES];
  return (
    <>
      <div class="pg-field">
        <span class="field-label" id="pg-tone">Colour</span>
        <RadioGroup labelledBy="pg-tone" class="pg-tones">
          {TONES.map((t) => <button key={t} type="button" role="radio" aria-checked={t === tone} aria-label={TONE_NAMES[t]} title={TONE_NAMES[t]} class="pg-tone pg-hue" data-tone={t} onClick={() => onTone(t)}>{t === tone && <Icon name="check" size={14} />}</button>)}
        </RadioGroup>
      </div>
      <div class="pg-field">
        <span class="field-label" id="pg-icon">Picture</span>
        <RadioGroup labelledBy="pg-icon" class="pg-icons">
          {icons.map(([i, name]) => <button key={i} type="button" role="radio" aria-checked={i === icon} aria-label={name} title={name} class="pg-pic" onClick={() => onIcon(i)}><Icon name={i} size={16} /></button>)}
        </RadioGroup>
      </div>
    </>
  );
}
