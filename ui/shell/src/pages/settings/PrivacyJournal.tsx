// Settings, Privacy and data: the Journal lab (sidebar.html#journal). Keep my entries is off by default, so drafts dissolve at
// midnight; kept lines last 1, 7 or 30 days. Everything stays on this device. Shown only while the Journal lab is on.
import { Button, Select, Toggle } from "@mini/kit";
import { KEEP_LADDER, type KeepDays } from "../../state/journal";
import { daysWord, deviceWord, forgetJournal, journal, journalPrefs, setKeepMyEntries, setKeptFor } from "../../state/journalStore";
import { labJournal } from "../../state/labs";
import { Setting, SettingGroup } from "./SettingsUi";

export function JournalSection() {
  if (!labJournal.value) return null;
  const prefs = journalPrefs.value;
  const s = journal.value;
  const kept = s.entries.filter((e) => e.state === "kept").length;
  const where = deviceWord();
  return (
    <SettingGroup id="journal" title="Journal" sub={`Drafted on ${where} from rooms, titles and times. Nothing in it leaves ${where}.`}>
      <Setting id="journal-keep" title="Keep my entries" sub={prefs.keepAll ? `On: every draft is kept for ${daysWord(prefs.keepFor)}.` : "Off: drafts dissolve at midnight unless you press Keep."}
        help="Private windows never leave a line, with this on or off. Not this on an entry stops Mini drafting about that room until you press Draft again."
        control={<Toggle on={prefs.keepAll} label="Keep my entries" onChange={(v) => setKeepMyEntries(v)} />} />
      <Setting id="journal-keep-for" title="Kept entries last" sub={`${kept} ${kept === 1 ? "entry is" : "entries are"} kept now.`}
        control={<Select<string> label="Kept entries last" value={String(prefs.keepFor)} width={130} options={KEEP_LADDER.map((d) => ({ value: String(d), label: daysWord(d) }))} onChange={(v) => setKeptFor(Number(v) as KeepDays)} />} />
      <Setting id="journal-forget" title="Forget the journal" sub="Removes every draft, kept line and Not this rule in this workspace."
        control={<Button size="sm" kind="ghost" disabled={!s.entries.length && !s.quiet.length} onClick={() => { forgetJournal(); }}>Forget</Button>} />
    </SettingGroup>
  );
}
