// How cards are read aloud: by themselves or on a press, and the language of each side of this deck.
import { Button, Checkbox, Dialog, Select } from "@mini/kit";
import type { Aloud, Side } from "./aloud";

const ITSELF = "auto";
export function AloudDialog({ deck, aloud, shown, onClose }: { deck: string; aloud: Aloud; /** The back can be heard as well. */ shown: boolean; onClose: () => void }) {
  const side = (which: Side, label: string) => {
    const now = aloud.voices[which], gone = now && !aloud.languages.some((l) => l.value === now);
    return (
      <Select label={label} value={now ?? ITSELF} options={[{ value: ITSELF, label: "Found by itself" }, ...aloud.languages, ...(gone ? [{ value: now, label: "One this device has no voice for" }] : [])]}
        onChange={(v) => { const { [which]: _was, ...others } = aloud.voices; aloud.setVoices(v === ITSELF ? others : { ...others, [which]: v }); }} />
    );
  };
  return (
    <Dialog title="Read cards aloud" sub={deck} width={420} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Done</Button>}>
      <div class="form">
        <Checkbox checked={aloud.auto} onChange={aloud.setAuto} label="Read each card as it comes" sub="First the front, then the back once you see it. In every deck." />
        {side("front", "Language of the fronts")}
        {side("back", "Language of the backs")}
        <div class="do">
          <Button size="sm" icon="speaker" disabled={!aloud.can("front")} onClick={() => aloud.say("front")}>Hear the front</Button>
          {shown && <Button size="sm" icon="speaker" disabled={!aloud.can("back")} onClick={() => aloud.say("back")}>Hear the back</Button>}
        </div>
      </div>
    </Dialog>
  );
}
