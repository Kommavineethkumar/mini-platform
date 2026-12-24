// Settings › General › Tabs: how tabs open, sleep and tidy up. The values are the Browser's own settings (dev.mini.browser), so the
// card and the Browser (and the Library page for it) show one stored value. The one row that is the shell's own, the Tidy line in the
// sidebar, is a core setting (state/tidyOffer.ts) and sits under More options.
// Toggles and the choice save when changed; a number saves when you leave the field or press Enter, never per keystroke.
import { useEffect, useRef, useState } from "preact/hooks";
import { ErrorNote, NumberField, Select, Toggle } from "@mini/kit";
import { api } from "../../api/client";
import { appById, eventTaps } from "../../state/store";
import { setTidyOfferMin, tidyOfferMin } from "../../state/tidyOffer";
import { humanError } from "../common/errors";
import { useLoad } from "../common/hooks";
import type { PageProps } from "../common/shell";
import { ErrorState, Loading } from "../common/ui";
import { BROWSER_APP } from "./engineLogic";
import { AppMissing } from "./AppMissing";
import { MoreOptions, SectionHead, Setting, SettingGroup } from "./SettingsUi";
import { OFFER_CHOICES, STRIP_CHOICES, STRIP_HINTS, TAB_LIMITS, checkWhole, tabValues, type TabKey, type TabNumberKey, type TabStrip } from "./tabsModel";

type Saved = Record<string, unknown>;

/** A count that is saved when the person leaves the field or presses Enter. Anything that is not a whole number in range stays typed, with the reason, until corrected or Escape. */
function WholeField({ label, unit, value, max, onCommit }: { label: string; unit: string; value: number; max: number; onCommit: (n: number) => void }) {
  const [draft, setDraft] = useState<number | null | undefined>(undefined);
  const [problem, setProblem] = useState<string | undefined>();
  const stop = () => { setDraft(undefined); setProblem(undefined); };
  const commit = () => {
    if (draft === undefined) return;
    const checked = checkWhole(draft, max);
    if (!checked) return stop();
    if (!checked.ok) return setProblem(checked.message);
    stop();
    if (checked.value !== value) onCommit(checked.value);
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the box only hears leaving and Enter/Escape from the number field inside it; the field is the control
    <div
      onFocusOut={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") { e.preventDefault(); commit(); }
        else if (e.key === "Escape" && draft !== undefined) { e.preventDefault(); e.stopPropagation(); stop(); }
      }}
    >
      <NumberField ariaLabel={label} unit={unit} min={0} max={max} width={130} value={draft === undefined ? value : draft} error={problem}
        onInput={(v) => { setDraft(v); setProblem(undefined); }} />
    </div>
  );
}

export function TabsSettings(props: PageProps) {
  const installed = appById.value.has(BROWSER_APP);
  const load = useLoad(() => (installed ? api.settings(BROWSER_APP) : Promise.resolve(undefined)), [installed]);
  // `saved` is what the host holds; `want` is a change on its way there, shown at once and dropped if the save fails.
  const [saved, setSaved] = useState<Saved | undefined>();
  const [want, setWant] = useState<Saved>({});
  const [failure, setFailure] = useState<string | undefined>();
  const queue = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => { if (load.data) setSaved(load.data); }, [load.data]);
  // Another window, or the Library page, changed the Browser's settings: follow it.
  useEffect(() => {
    const tap = (ev: { type?: string; appId?: string; settings?: unknown }) => {
      if (ev.type !== "app.settings" || ev.appId !== BROWSER_APP) return;
      if (ev.settings && typeof ev.settings === "object" && !Array.isArray(ev.settings)) setSaved(ev.settings as Saved);
    };
    eventTaps.add(tap);
    return () => { eventTaps.delete(tap); };
  }, []);

  if (!installed) {
    return (
      <>
        <SectionHead title="Tabs" sub="How tabs open, sleep and tidy up." />
        <SettingGroup>
          <AppMissing id="tabs-missing" appId={BROWSER_APP} name="The Browser" to="choose how tabs open, sleep and tidy up" primary navigate={props.navigate} />
        </SettingGroup>
      </>
    );
  }
  // The page's line stays over a failed or a slow read, so nothing moves down when the settings arrive.
  const head = <SectionHead title="Tabs" sub="How tabs open, sleep and tidy up." />;
  if (load.error && !saved) return <>{head}<ErrorState error={load.error} cause={load.cause} onRetry={() => void load.reload()} title="Mini cannot read the tab settings" safe="Your tab settings were not changed." /></>;
  if (!saved) return <>{head}<Loading rows={3} /></>;

  const v = tabValues({ ...saved, ...want });

  // One change at a time, in the order they were made, so two quick changes cannot overwrite each other. The host merges the one
  // key into the stored settings, so everything else the Browser keeps (including keys this card never shows) stays as it is.
  const save = (key: TabKey, value: string | number | boolean) => {
    setFailure(undefined);
    setWant((w) => ({ ...w, [key]: value }));
    const settle = (w: Saved) => { if (w[key] !== value) return w; const { [key]: _gone, ...rest } = w; return rest; };
    queue.current = queue.current.then(async () => {
      try {
        await api.saveSettings(BROWSER_APP, { [key]: value });
        setSaved((s) => ({ ...(s ?? {}), [key]: value }));
      } catch (e) {
        setFailure(humanError(e));
      }
      setWant(settle);
    });
  };
  const count = (key: TabNumberKey, label: string, unit: string) => (
    <WholeField label={label} unit={unit} value={v[key]} max={TAB_LIMITS[key]} onCommit={(n) => save(key, n)} />
  );

  return (
    <>
      {head}
      <SettingGroup>
        <Setting id="tab-layout" title="Tab layout" sub={STRIP_HINTS[v.tabStrip]}
          control={<Select<TabStrip> width={220} ariaLabel="Tab layout" value={v.tabStrip} options={[...STRIP_CHOICES]} onChange={(x) => save("tabStrip", x)} />} />
        <Setting id="tab-new-top" title="Open new tabs at the top" sub={v.newTabsOnTop ? "A new tab goes above your other tabs." : "A new tab goes below your other tabs."}
          control={<Toggle on={v.newTabsOnTop} label="Open new tabs at the top" onChange={(x) => save("newTabsOnTop", x)} />} />
        <Setting id="tab-new-group" title="Open new tabs in the current group" sub={v.newTabsInGroup ? "A new tab joins the group you are in." : "A new tab starts outside any group."}
          control={<Toggle on={v.newTabsInGroup} label="Open new tabs in the current group" onChange={(x) => save("newTabsInGroup", x)} />} />
        <Setting id="tab-sleep" title="Sleep idle tabs after" sub="Sleeping tabs free their memory and wake when you click them. 0 turns this off."
          control={count("sleepAfterMinutes", "Sleep idle tabs after", "minutes")} />
        <Setting id="tab-tidy-days" title="Count tabs as inactive after" sub="1 to 365. Pinned, grouped and private tabs never count. 0 turns this off."
          control={count("tidyAfterDays", "Count tabs as inactive after", "days")} />
        <Setting id="tab-tidy-auto" title="Tidy inactive tabs automatically"
          sub={v.tidyAfterDays === 0 ? "Set the days above first." : "Once a day, close a few inactive tabs and say so, with a way to bring them back."}
          control={<Toggle on={v.autoTidy} label="Tidy inactive tabs automatically" disabled={v.tidyAfterDays === 0 && !v.autoTidy} onChange={(x) => save("autoTidy", x)} />} />
        <MoreOptions summary="More options" name="tabs-more">
          <Setting id="tab-memory" title="Tabs kept awake" sub="Idle tabs beyond this many sleep. 0 means no limit."
            control={count("maxLiveTabs", "Tabs kept awake", "tabs")} />
          <Setting id="tab-tidy-offer" title="Offer to tidy untouched tabs" sub="A quiet line above your ungrouped tabs. It only offers; nothing moves until you press Group all."
            control={<Select<string> width={220} ariaLabel="Offer to tidy untouched tabs" value={String(tidyOfferMin.value)} options={[...OFFER_CHOICES]} onChange={(x) => setTidyOfferMin(Number(x))} />} />
        </MoreOptions>
      </SettingGroup>
      {failure && <ErrorNote error={`${failure} Your change was not saved.`} />}
    </>
  );
}
