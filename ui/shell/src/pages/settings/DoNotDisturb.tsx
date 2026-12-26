// Settings › Notifications › Do Not Disturb (AK18, NTF-08): the first card, since it is what most people come here for. The host enforces it
// (crates/mini-host/src/proactive.rs); this card reads and writes the core settings `dnd.enabled` and `dnd.until`.
import type { ComponentChildren } from "preact";
import { useEffect } from "preact/hooks";
import { Banner, Button, Select } from "@mini/kit";
import { dnd, dndEnds, dndNow, setDnd, setDndUntil, wireProactive } from "../../state/proactive";
import { dndChoices, dndEndText, type DndChoiceId } from "../../state/proactiveModel";
import { Room, Setting, SettingGroup } from "./SettingsUi";

type DndPick = DndChoiceId | "off" | "now";

/**
 * Do Not Disturb with a length: for an hour, until this evening, until tomorrow or until turned off. While it runs, a
 * banner says until when, with Turn off. The choice is Mini's own `dnd.enabled` / `dnd.until`, as the Controls menu writes it.
 */
export function DoNotDisturb({ children }: { /** Rows that belong with it. */ children?: ComponentChildren }) {
  useEffect(wireProactive, []);
  const on = dnd.value;
  const now = dndNow.value;
  const ends = dndEnds.value;
  const choices = dndChoices(Date.now());
  const endText = dndEndText(ends, now);
  const options: { value: DndPick; label: string }[] = on
    ? [{ value: "now", label: `On ${endText}` }, ...choices.map((c) => ({ value: c.id as DndPick, label: c.label })), { value: "off", label: "Turn off" }]
    : [{ value: "off", label: "Off" }, ...choices.map((c) => ({ value: c.id as DndPick, label: c.label }))];
  const pick = (v: DndPick) => {
    if (v === "now") return;
    if (v === "off") { void setDnd(false); return; }
    // Read the choices again at the moment of the pick, so "For 1 hour" is an hour from now.
    void setDndUntil(dndChoices(Date.now()).find((c) => c.id === v)?.until);
  };
  return (
    <SettingGroup id="dnd-group">
      <Room shows={on ? "on" : ""}>{on && (
        <Banner icon="bell" title={`Do Not Disturb is on ${endText}`} action={<Button size="sm" onClick={() => void setDnd(false)}>Turn off</Button>} attrs={{ "data-testid": "dnd-banner" }}>
          Only urgent alerts come through until then.
        </Banner>
      )}</Room>
      <Setting id="dnd" title="Do Not Disturb"
        sub={on ? `On ${endText}: only urgent alerts come through.` : "Off: alerts show as they happen."}
        help="For an hour, until this evening (6:00 pm), until tomorrow (8:00 am) or until you turn it off. The Controls menu in the top bar offers the same, and a chip there turns it off."
        control={<Select<DndPick> ariaLabel="Do Not Disturb" value={on ? "now" : "off"} options={options} onChange={pick} width={220} />} />
      {children}
    </SettingGroup>
  );
}
