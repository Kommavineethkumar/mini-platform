// A writing style for each place dictated words go to, with what it does to one and the same sentence.
import { dictate, PLACES, STYLE_IDS, type Place, type StyleId } from "@mini/sdk/dictation";
import { Icon, Select, textPx } from "@mini/kit";
import type { HeardWords } from "./made";
import { PLACE_NAMES, STYLE_NAMES } from "./places";
import { FAILED, type Say } from "./say";
import type { Words } from "./useWords";

const EXAMPLE: Record<Place, string> = {
  agent: "um, can you find the notes from friday and i can't open the last one",
  notes: "um, so the plan is fine. new line bullet point book the room bullet point tell the team",
  board: "um, call the bank about the loan tomorrow.",
  messages: "uh, i'm running late. we can't start before ten",
};

export function StylePicker({ words, taught, say }: { words: HeardWords; taught: Words; say: Say }) {
  const pick = async (place: Place, style: StyleId) => {
    const was = taught.now.styles[place];
    if (was === style) return;
    const set = (to: StyleId) => taught.change((now) => ({ styles: { ...now.styles, [place]: to } }));
    if (!(await set(style).catch(() => false))) { say(FAILED); return; }
    say(`${PLACE_NAMES[place].title}: ${STYLE_NAMES[style].title.toLowerCase()}.`, () => set(was));
  };
  return (
    <div class="wx-panel">
      <p class="sub">This happens on this device, the same way each time. Your exact words are kept until you close Mini, so you can go back to them.</p>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back. */}
      <ul role="list" class="wx-styles" aria-label="Writing style for each app">{PLACES.map((p) => {
        const style = taught.now.styles[p], out = dictate(EXAMPLE[p], words, { style, lang: "en" });
        return (
          <li key={p} class="vcard wx-style">
            <div class="wx-style-top">
              <span class="wx-tile" aria-hidden="true"><Icon name={PLACE_NAMES[p].icon} size={18} /></span>
              <div class="wx-style-name"><h3>{PLACE_NAMES[p].title}</h3><p class="sub">{PLACE_NAMES[p].what}</p></div>
              <Select ariaLabel={`Writing style for ${PLACE_NAMES[p].title}`} width={textPx(150)} value={style} options={STYLE_IDS.map((s) => ({ value: s, label: STYLE_NAMES[s].title }))} onChange={(s) => void pick(p, s)} />
            </div>
            <p class="sub wx-style-what">{STYLE_NAMES[style].what}</p>
            <div class="wx-ba"><div><span class="wx-cap">You say</span><p>{EXAMPLE[p]}</p></div><div class="after"><span class="wx-cap">Voice writes</span><p key={style}>{out.text}</p></div></div>
          </li>
        );
      })}</ul>
    </div>
  );
}
