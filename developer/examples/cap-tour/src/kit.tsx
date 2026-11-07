// Snippets for the "UI guidelines" page: Mini's component kit. They are type-checked with the rest of the example app.
import "@mini/kit";
import { useState } from "preact/hooks";
import { Button, Dialog, Empty, ErrorNote, Field, Section, SettingRow, Toggle, reducedMotion } from "@mini/kit";
import { mini } from "@mini/sdk";

// region page
// A settings-style page built from kit parts: one Section, rows with a title, a hint and a control.
export function Preferences() {
  const [sound, setSound] = useState(true);
  const [name, setName] = useState("");
  return (
    <div class="mini-root" style={{ padding: 20, maxWidth: 420 }}>
      <Section title="Reminders" sub="When to nudge you">
        <SettingRow first title="Play a sound" sub="A short tick when a reminder is due" control={<Toggle on={sound} onChange={setSound} label="Play a sound" />} />
        <SettingRow title="Name" control={<Field value={name} onInput={setName} placeholder="Optional" />} />
      </Section>
    </div>
  );
}
// endregion

// region dialog
// Confirm before something that cannot be undone. Dialog traps focus, closes on Escape and, in the shell, holds
// the occlusion for you, so native pages do not cover it.
export function ConfirmDelete({ onDone }: { onDone: (deleted: boolean) => void }) {
  const [error, setError] = useState<string | null>(null);
  async function remove() {
    try { await mini.call("captour.kv.v1", {}); onDone(true); } catch (e) { setError((e as Error).message); }
  }
  return (
    <Dialog title="Delete this list?" sub="Its 12 items go too. This cannot be undone." width={380} onClose={() => onDone(false)}
      footer={<><Button onClick={() => onDone(false)}>Cancel</Button><Button kind="danger" onClick={remove}>Delete list</Button></>}>
      <ErrorNote error={error} />
    </Dialog>
  );
}
// endregion

// region empty
// An empty state says what is missing and offers the next step.
export const NoItems = ({ onAdd }: { onAdd: () => void }) =>
  <Empty icon="plus" title="No items yet" sub="Add your first one to get started." action={<Button kind="primary" onClick={onAdd}>Add item</Button>} />;
// endregion

// region motion
// Your own animation: use the kit's tokens, and skip movement when the person asked for less.
export function slideIn(el: HTMLElement) {
  if (reducedMotion()) return;
  el.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 150, easing: "cubic-bezier(.2,.8,.2,1)" });
}
// endregion
