// Settings › General › Tabs: how tabs open, sleep and tidy up. The values are the Browser's own settings (dev.mini.browser), so the
// card and the Browser (and the Library page for it) show one stored value. The one row that is the shell's own, the Tidy line in the
// sidebar, is a core setting (state/tidyOffer.ts) and sits under More options.
// Everything saves when changed.
import { useEffect, useRef, useState } from "preact/hooks";
import { ErrorNote, Select, Toggle } from "@mini/kit";
import { api } from "../../api/client";
import { appById, eventTaps } from "../../state/store";
import { setTidyOfferMin, tidyOfferMin } from "../../state/tidyOffer";
import { humanError } from "../common/errors";
import { useLoad } from "../common/hooks";
import type { PageProps } from "../common/shell";
import { ErrorState, Loading } from "../common/ui";
import { BROWSER_APP } from "./engineLogic";
import { AppMissing } from "./AppMissing";
import { MoreOptions, SectionHead, Setting, SettingGroup, useWanted } from "./SettingsUi";
import { OFFER_CHOICES, STRIP_CHOICES, STRIP_HINTS, countOptions, tabValues, type TabKey, type TabNumberKey, type TabStrip } from "./tabsModel";

type Saved = Record<string, unknown>;

export function TabsSettings(props: PageProps) {
  const installed = appById.value.has(BROWSER_APP);
  const load = useLoad(() => (installed ? api.settings(BROWSER_APP) : Promise.resolve(undefined)), [installed]);
  // `saved` is what the host holds; `want` is a change on its way there, shown at once and dropped if the save fails.
  const [saved, setSaved] = useState<Saved | undefined>();
  const [want, setWant] = useState<Saved>({});
  const [failure, setFailure] = useState<string | undefined>();
  const queue = useRef<Promise<void>>(Promise.resolve());
  const tidyAsked = useWanted("tab-tidy-auto");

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
  const count = (key: TabNumberKey, label: string) => (
    <Select<string> width={220} ariaLabel={label} value={String(v[key])} options={countOptions(key, v[key])} onChange={(x) => save(key, Number(x))} />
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
        <Setting id="tab-sleep" title="Sleep idle tabs after" sub="A sleeping tab wakes when you click it."
          control={count("sleepAfterMinutes", "Sleep idle tabs after")} />
        <Setting id="tab-tidy-days" title="Count tabs as inactive after" sub="Pinned, grouped and private tabs never count."
          control={count("tidyAfterDays", "Count tabs as inactive after")} />
        {/* No tab counts as inactive until the row above has a number of days, so there is nothing to tidy until then. */}
        {(v.tidyAfterDays > 0 || v.autoTidy || tidyAsked) && <Setting id="tab-tidy-auto" title="Tidy inactive tabs automatically"
          sub={v.tidyAfterDays === 0 ? "Set the days above first." : "Once a day, Mini closes a few and offers to bring them back."}
          control={<Toggle on={v.autoTidy} label="Tidy inactive tabs automatically" disabled={v.tidyAfterDays === 0 && !v.autoTidy} onChange={(x) => save("autoTidy", x)} />} />}
        <MoreOptions summary="More options" name="tabs-more">
          <Setting id="tab-memory" title="Tabs kept awake" sub="Idle tabs beyond this many go to sleep."
            control={count("maxLiveTabs", "Tabs kept awake")} />
          <Setting id="tab-tidy-offer" title="Offer to tidy untouched tabs" sub="A line above your ungrouped tabs. Nothing moves until you press Group all."
            control={<Select<string> width={220} ariaLabel="Offer to tidy untouched tabs" value={String(tidyOfferMin.value)} options={[...OFFER_CHOICES]} onChange={(x) => setTidyOfferMin(Number(x))} />} />
        </MoreOptions>
      </SettingGroup>
      {failure && <ErrorNote error={`${failure} Your change was not saved.`} />}
    </>
  );
}
