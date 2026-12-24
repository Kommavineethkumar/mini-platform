// Settings › Shortcuts › Gestures: what a swipe, a pinch and a press on a pane's name do on Mini's own parts of the window.
// The model is state/gesturesModel.ts. Every action offered is one a key can run too, and it runs the same way.
import { useState } from "preact/hooks";
import { Button, Select } from "@mini/kit";
import { EMPTY_GESTURES, PRESSES, STEP_CHOICES, SWIPES, gesturesChanged, pressOf, setPress, setSwipe, swipeOf, type GesturePrefs, type StepTarget } from "../../state/gesturesModel";
import { gesturePrefs, saveGestures } from "../../state/gestures";
import type { CatalogEntry } from "../../state/shortcutsModel";
import { MoreOptions, Setting, SettingGroup } from "./SettingsUi";

const NOTHING = "none";
const SELECT_W = 220;

/** Every action a one-way gesture may run, in the Actions list's order. One that is set but not here now (its app is gone, its lab is off) stays in the list, so the row never shows a wrong choice. */
export function actionChoices(catalog: readonly CatalogEntry[] | null, current: string | null): { value: string; label: string }[] {
  const list = (catalog ?? []).map((e) => ({ value: e.cmd, label: e.title }));
  const missing = current && !list.some((o) => o.value === current) ? [{ value: current, label: catalog ? "An action that is not here now" : "Loading…" }] : [];
  return [{ value: NOTHING, label: "Do nothing" }, ...missing, ...list];
}

export function Gestures({ catalog, toast }: { catalog: readonly CatalogEntry[] | null; toast: (text: string) => void }) {
  const p = gesturePrefs.value;
  const [status, setStatus] = useState("");
  const save = async (next: GesturePrefs, done: string) => { if (await saveGestures(next)) { setStatus(done); toast(done); } };
  const changed = gesturesChanged(p);
  return (
    <SettingGroup id="gestures" title="Gestures" sub="They work on Mini's own sidebar, top bar and pane names. Apps and web pages keep their own.">
      <span class="sr-only" role="status" aria-live="polite">{status}</span>
      {SWIPES.map((g) => (
        <Setting key={g.id} id={`gesture-${g.id}`} title={g.title} sub={g.sub}
          control={<Select<StepTarget | "none"> ariaLabel={g.title} width={SELECT_W} value={swipeOf(p, g.id) ?? NOTHING} options={[...STEP_CHOICES]}
            onChange={(v) => { void save(setSwipe(gesturePrefs.peek(), g.id, v === NOTHING ? null : v), `${g.title}: ${STEP_CHOICES.find((c) => c.value === v)?.label.toLowerCase() ?? ""}.`); }} />} />
      ))}
      <MoreOptions summary="More gestures" name="gestures" open={Object.keys(p.presses).length > 0}>
        {PRESSES.map((g) => {
          const cmd = pressOf(p, g.id);
          const options = actionChoices(catalog, cmd);
          return (
            <Setting key={g.id} id={`gesture-${g.id}`} title={g.title} sub={g.sub}
              control={<Select ariaLabel={g.title} width={SELECT_W} value={cmd ?? NOTHING} options={options} disabled={!catalog}
                onChange={(v) => { void save(setPress(gesturePrefs.peek(), g.id, v === NOTHING ? null : v), `${g.title}: ${options.find((o) => o.value === v)?.label ?? v}.`); }} />} />
          );
        })}
        {changed > 0 && <Setting id="gestures-reset" title="Reset gestures" sub="The sidebar swipe switches workspaces again, and the rest do nothing."
          control={<Button onClick={() => { void save(EMPTY_GESTURES, "Gestures are back to their defaults."); }}>Reset</Button>} />}
      </MoreOptions>
    </SettingGroup>
  );
}
