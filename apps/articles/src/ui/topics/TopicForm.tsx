// A new topic, or a new name and colour for one.
import { Button, Dialog, Field, Icon, RadioGroup } from "@mini/kit";
import { useState } from "preact/hooks";
import { cleanName, HUES, type Hue, NAME, nameTaken, nextHue, type Topic, type Topics } from "./model";

const WORDS: Record<Hue, string> = { blue: "Blue", green: "Green", amber: "Amber", rose: "Red", violet: "Purple" };
/** The dots of colour, one of them chosen. */
export function Hues({ hue, onHue, labelledBy }: { hue: Hue; onHue: (h: Hue) => void; labelledBy?: string }) {
  return (
    <RadioGroup {...(labelledBy ? { labelledBy } : { label: "Colour" })} class="topic-hues">
      {/* biome-ignore lint/a11y/useSemanticElements: a dot of colour in the kit's RadioGroup, which gives these buttons their keys */}
      {HUES.map((h) => <button key={h} type="button" role="radio" class="topic-hue" data-hue={h} aria-checked={h === hue} aria-label={WORDS[h]} title={WORDS[h]} onClick={() => onHue(h)}>{h === hue && <Icon name="check" size={13} />}</button>)}
    </RadioGroup>
  );
}

export function TopicForm({ topics, topic, onSave, onClose }: { topics: Topics; topic?: Topic; onSave: (name: string, hue: Hue) => void; onClose: () => void }) {
  const [name, setName] = useState(topic?.name ?? ""), [hue, setHue] = useState<Hue>(topic?.hue ?? nextHue(topics.topics));
  const good = cleanName(name), taken = !!good && nameTaken(topics, good, topic?.id), save = () => { if (good && !taken) onSave(good, hue); };
  return (
    <Dialog title={topic ? "Change this topic" : "New topic"} width={380} typed={[name, hue]} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!good || taken} onClick={save}>{topic ? "Save" : "Make topic"}</Button></>}>
      <div class="topic-form">
        <Field label="Name" value={name} onInput={(v) => setName(v.slice(0, NAME))} placeholder="Like Science or Cooking" autoFocus onEnter={save} error={taken ? "You have a topic with this name." : undefined} />
        <div><span class="lbl" id="topic-hue">Colour</span><Hues hue={hue} onHue={setHue} labelledBy="topic-hue" /></div>
      </div>
    </Dialog>
  );
}
