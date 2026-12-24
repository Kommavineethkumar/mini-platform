// Settings, Privacy and data: Glance-safe (labs.glance). Who might be looking, how long without input counts as away, and what Mini
// notices by itself versus what you set. Shown only while the lab is on. The model is state/glanceSafe.ts.
import { Segmented, Select } from "@mini/kit";
import { AUDIENCES, AUDIENCE_LABEL, AWAY_AFTER_CHOICES, DETECTED_NOTE, awayAfterLabel, type Audience } from "../../state/glanceSafe";
import { glancePrefs, glanceState, setAwayAfter, setGlanceAudience } from "../../state/glanceSafeStore";
import { labGlance } from "../../state/labs";
import { Setting, SettingGroup } from "./SettingsUi";

export function GlanceSection() {
  if (!labGlance.value) return null;
  const st = glanceState.value;
  const after = glancePrefs.value.awayAfterMin;
  return (
    <SettingGroup id="glance" title="Who's looking" sub="Notices, requests, sidebar titles and thumbnails show less while anyone else could see your screen. Kept on this computer.">
      <Setting id="glance-audience" title="Right now" sub={st.reasons.length ? st.reasons.map((r) => r.text).join(" ") : AUDIENCE_LABEL[st.audience].sub}
        help={<><p style={{ margin: 0 }}>{DETECTED_NOTE}</p><ul style={{ margin: "var(--sp-2) 0 0", paddingLeft: "var(--sp-4)" }}>{AUDIENCES.map((a) => <li key={a}><b>{AUDIENCE_LABEL[a].name}:</b> {AUDIENCE_LABEL[a].sub}</li>)}</ul><p style={{ margin: "var(--sp-2) 0 0" }}>Mini picks the quietest of what it notices and what you set, so noticing something can only hide more. The chip at the top of the window switches with one tap.</p></>}
        control={<Segmented<Audience> kind="choice" label="Who's looking" value={st.audience} onChange={(v) => setGlanceAudience(v)} items={AUDIENCES.map((a) => ({ value: a, label: AUDIENCE_LABEL[a].chip }))} />} />
      <Setting id="glance-away-after" title="Treat no input as away" sub={after ? `After ${after} minutes with no input in Mini's window, until you move or type.` : "Off: only the lock and your own choice make Mini away."}
        help="Input inside a native page, such as typing in a Browser tab, does not reach Mini's window, so a long spell of it can read as away until you press something in Mini."
        control={<Select<string> label="Treat no input as away" value={String(after)} width={220} options={AWAY_AFTER_CHOICES.map((m) => ({ value: String(m), label: awayAfterLabel(m) }))} onChange={(v) => setAwayAfter(Number(v))} />} />
    </SettingGroup>
  );
}
