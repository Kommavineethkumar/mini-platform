// A card about a part (Trail, Labs; aboutPart.ts): the small, quiet chip that says which part of the app's screen a card is
// about, "About: Button “Save”". On a card in its lane it is plain text, for everyone in the session. In a lane's add field,
// while a card about a part is being written, it carries one small button that takes the part off before the card is posted.
// With Creative's Trail lab off, neither shows: a card that has a part reads exactly as any other, except where a screen says
// cards about a part are its own (`AboutLab`): a build session with Build an app together on, whose stage starts such cards.
import { createContext } from "preact";
import { useContext, useEffect, useState } from "preact/hooks";
import { IconButton } from "@mini/kit";
import { mini } from "@mini/sdk";
import { aboutText, aboutWords, PART_WORD } from "./aboutPart";
import type { CardAbout } from "./model";
import { trailLab } from "./trail";
import "./AboutChip.css";

/** Creative's Trail lab, followed live. */
export function useTrailLab(): boolean {
  const [lab, setLab] = useState(() => { try { return trailLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setLab(trailLab(s))); } catch { return undefined; } }, []);
  return lab;
}

/** True where the screen below starts cards about a part of its own (Build an app together's stage), whatever Trail says. */
export const AboutLab = createContext(false);

function Chip({ about, onRemove }: { about: CardAbout; onRemove?: () => void }) {
  const trail = useTrailLab();
  const own = useContext(AboutLab);
  if (!trail && !own) return null;
  return (
    <span class={`about-chip${onRemove ? " draft" : ""}`} title={`This card is about the app's ${aboutWords(about)}`}>
      <span class="about-chip-words">{aboutText(about)}</span>
      {onRemove && <IconButton icon="x" size={12} label={`Remove reference to the ${PART_WORD[about.k].toLowerCase()} “${about.t}”`} onClick={onRemove} />}
    </span>
  );
}

/** On a card in its lane: which part it is about, as plain text; nothing for a card about no part. */
export function AboutChip({ about }: { about: CardAbout | undefined }) {
  return about ? <Chip about={about} /> : null;
}

/** In the add field: the part the card being written is about, which can be taken off before it is posted. */
export function AboutDraftChip({ about, onRemove }: { about: CardAbout | undefined; onRemove: () => void }) {
  return about ? <Chip about={about} onRemove={onRemove} /> : null;
}
