// The phone remote: a status bar, the selected tab, the Touch Bar strip at thumb reach, and a tab bar.
import { canSend, LiveOutput } from "./LiveOutput";
import { PhoneTerminal } from "./PhoneTerminal";
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { Icon, SETTLE_SM, useMakesRoom, useSettle } from "@mini/kit";
import type { LinkSource } from "../client";
import { AppGlyph, ConnBanner, ConnPill, Pops } from "./bits";
import { ActionsList, AppOptions, AppRail, FocusedApp } from "./Deck";
import { PagesSection } from "../pages/PagesSection";
import type { Pages } from "../pages/usePages";
import { NeedsList } from "./Requests";
import type { RemoteCtl } from "./state";
import { Capture } from "./Capture";
import { sessionOf, useSayLand } from "./sayLandQueue";
import { wireCommand, type SayWire } from "../sayland";
import { TouchBar } from "./TouchBar";
import { Pocket, usePocketPrefs } from "./Pocket";
import { Hand } from "./Hand";
import { handCommand, type HandWire } from "../remotehand";
import { PhonePad } from "./PhonePad";
import { padCommand, type PadWire } from "../phonepad";
import { MyStatus } from "./MyStatus";
import { CheckinCard } from "./CheckinCard";
import { Mates } from "./Mates";
import { Changes } from "./Changes";
import { TeamShelf } from "./TeamShelf";
import { TeamCards } from "./TeamCards";
import { statusCommand, type StatusWire } from "../mystatus";
import { checkinCommand, type CheckinWire } from "../checkinpad";
import { matesCommand, type MatesWire } from "../mates";
import { changesCommand, type ChangesWire } from "../changes";
import { shelfCommand, type ShelfWire } from "../teamshelf";
import { teamCommand, type TeamWire } from "../teamcard";
import { RunCards } from "./RunCards";
import { runCardCommand, type RunCardWire } from "../runcard";
import { REMINDER_SET, actionProvided, deviceName } from "../model";
import { RunningNow, SetTimer } from "./RunningNow";
import { toPhoneCommand, type ToPhoneWire } from "../tophone";
import { FromComputer, useFromComputer } from "./FromComputer";
import { untilWords } from "../phones";
import { Today } from "./Today";
import { WentOff, useWentOff } from "./WentOff";
import { updatesCommand, type UpdatesWire } from "../pageupdates";
import { PageUpdates, usePageUpdates } from "./PageUpdates";
import { Kept, forgetWords, wordsOf } from "./kept";

/** How long before its access ends the phone says so. */
export const ENDS_SOON_MS = 5 * 60_000;

type Tab = "controls" | "buttons" | "needs" | "apps" | "capture" | "hand";

/** `top`: inside Mini in a narrow pane, what was sent to the phone (SentToPhone), above the rest. */
export function Mobile({ ctl, onPair, top, pages }: { ctl: RemoteCtl; onPair?: () => void; top?: ComponentChildren; pages?: Pages }) {
  const [tab, setTab] = useState<Tab>("controls");
  // Labs, Pocket Mini: a one-thumb fan of the bar's own commands, floating above the strip or docked into it.
  const [pocketPrefs, setPocketPrefs] = usePocketPrefs();
  const pocket = ctl.settings.labsPocket && !!ctl.target.app;
  const s = ctl.snapshot;
  const activeShell = ctl.target.source === "relay" && s.relayShell ? s.relayShell : s.shell;
  const desktopApp = s.apps.find((a) => a.id === activeShell.activeAppId) ?? null;
  const [kept] = useState(() => wordsOf(ctl.source));
  const disconnect = () => { forgetWords(ctl.source); (ctl.source as LinkSource).forget?.(); };
  // Said a few minutes before, so that nobody is cut off in the middle of something without knowing why.
  const until = ctl.via === "mini" ? null : (ctl.source as LinkSource).until?.() ?? null;
  useEffect(() => {
    const wait = until === null ? -1 : until - ENDS_SOON_MS - Date.now();
    if (until === null || wait < 0 || wait > 2 ** 31 - 1) return;
    const t = setTimeout(() => ctl.say(`This phone stays connected until ${untilWords(until, Date.now())}. After that it needs a new code from your computer. What you typed stays here.`, "info"), wait);
    return () => clearTimeout(t);
  }, [until, ctl.say]);
  const pick = (t: Tab) => { ctl.haptic(); setTab(t); };
  const [timing, setTiming] = useState(false);
  // Say it, land it (labs.sayland): only on a paired phone, and only while the Mac publishes its Rooms. With the lab
  // off there is no tab at all: captures still on their way stay in this phone's queue and go when the lab is back.
  const phone = ctl.via !== "mini";
  // What teammates handed over or ask counts too: only on a paired phone.
  const team = phone ? s.team ?? null : null;
  const needs = s.requests.length + (team?.count ?? 0);
  const sendSay = useCallback((params: SayWire) => ctl.source.send(wireCommand(params), null), [ctl.source]);
  const land = useSayLand({
    sessionId: sessionOf(ctl.source), digest: phone ? (s.sayland ?? null) : null,
    online: phone && ctl.conn === "live" && s.hostOnline !== false, send: sendSay, say: ctl.say,
  });
  // Phone as a remote hand (labs.remotehand): only on a paired phone, and only while the Mac publishes the hand's state.
  const hand = phone && !!s.remotehand;
  const sendHand = useCallback((params: HandWire) => ctl.source.send(handCommand(params), null), [ctl.source]);
  const capture = phone && land.on;
  // The run on the phone (labs.runcard): pinned run cards, only on a paired phone and only while the Mac publishes them.
  const sendRunCard = useCallback((params: RunCardWire) => ctl.source.send(runCardCommand(params), null), [ctl.source]);
  // Send to my phone: what the person sent from their computer, on the paired phone only.
  const sendFrom = useCallback((w: ToPhoneWire) => ctl.source.send(toPhoneCommand(w), null), [ctl.source]);
  const from = useFromComputer({
    sessionId: sessionOf(ctl.source), digest: phone ? (s.tophone ?? null) : null,
    online: phone && ctl.conn === "live" && s.hostOnline !== false, send: sendFrom,
  });
  // What is new on the pages the person has Mini watch. Kept here, so what was seen goes on to the computer from any tab.
  const sendUpdates = useCallback((params: UpdatesWire) => ctl.source.send(updatesCommand(params), null), [ctl.source]);
  const buzz = useCallback(() => { if (ctl.settings.hapticFeedback) { try { globalThis.navigator?.vibrate?.(120); } catch { /* unsupported */ } } }, [ctl.settings.hapticFeedback]);
  const updates = usePageUpdates({
    sessionId: sessionOf(ctl.source), digest: phone ? (s.pageupdates ?? null) : null, online: phone && ctl.conn === "live" && s.hostOnline !== false,
    visible: ctl.visible, dnd: s.shell.dnd.enabled, send: sendUpdates, say: ctl.say, buzz,
  });
  // The pad an app puts on the phone while it presents: only on a paired phone.
  const sendPad = useCallback((params: PadWire) => ctl.source.send(padCommand(params), null), [ctl.source]);
  const sendTeam = useCallback((params: TeamWire) => ctl.source.send(teamCommand(params), null), [ctl.source]);
  const sendMates = useCallback((params: MatesWire) => ctl.source.send(matesCommand(params), null), [ctl.source]);
  const sendChanges = useCallback((params: ChangesWire) => ctl.source.send(changesCommand(params), null), [ctl.source]);
  const sendShelf = useCallback((params: ShelfWire) => ctl.source.send(shelfCommand(params), null), [ctl.source]);
  const sendCheckin = useCallback((params: CheckinWire) => ctl.source.send(checkinCommand(params), null), [ctl.source]);
  const sendStatus = useCallback((params: StatusWire) => ctl.source.send(statusCommand(params), null), [ctl.source]);
  // Presenting and the top bar are one tap away in the strip: its alerts pill, or More → "Top bar and system".
  const toggleDnd = () => {
    ctl.haptic();
    const enabled = !s.shell.dnd.enabled;
    const show = (on: boolean) => ctl.patchSnapshot((x) => ({ ...x, shell: { ...x.shell, dnd: { enabled: on } } }));
    show(enabled);
    // A small bell with nothing beside it: say what it did, and put it back when it did not.
    void ctl.send({ op: "set_dnd", enabled }, "set_dnd").then((r) => { if (r.ok) ctl.say(`Do Not Disturb is ${enabled ? "on" : "off"}`, "ok"); else show(!enabled); });
  };
  // Kept here, not on the first tab, so a timer that ends while another tab is open is still said and kept.
  const went = useWentOff(ctl, phone);
  const tabs: { id: Tab; label: string; icon: string; badge?: number }[] = [
    { id: "controls", label: "Controls", icon: "keyboard", badge: tab === "controls" ? 0 : from.fresh + went.list.length + updates.fresh },
    // The person's own pages: on a phone once there is one, in a narrow Remote inside Mini always, since that is where they are made.
    ...(pages && (pages.canEdit || pages.doc.pages.length > 0) ? [{ id: "buttons" as const, label: "My buttons", icon: "dock", badge: 0 }] : []),
    // Needs you only while something does (or while it is the open tab, so answering the last one does not jump away).
    ...(needs > 0 || tab === "needs" ? [{ id: "needs" as const, label: "Needs you", icon: "bell", badge: needs }] : []),
    { id: "apps", label: "Apps", icon: "grid" },
    ...(capture ? [{ id: "capture" as const, label: "Capture", icon: "mic", badge: land.queue.filter((x) => x.state === "waiting").length }] : []),
    ...(hand ? [{ id: "hand" as const, label: "Trackpad", icon: "cursor" }] : []),
  ];
  // A tab that has gone (its lab switched off) falls back to Controls.
  const shownTab: Tab = tabs.some((t) => t.id === tab) ? tab : "controls";
  const body = useRef<HTMLElement>(null);
  useSettle(body, tab, SETTLE_SM);
  // Timers and reminders open above what runs now, and give the room back.
  useMakesRoom(body, shownTab === "controls" && timing ? "timers" : "", ":scope > .set-timer");
  return (
    <div class="mobile">
      <header class="m-top">
        <ConnPill via={ctl.via} conn={ctl.conn} />
        <span class="m-desk" title={ctl.target.source === "relay" && s.relayShell ? "Active in Mini Relay" : "Active on your desktop"}>
          {desktopApp ? <><AppGlyph app={desktopApp} size={14} via={ctl.via} /><span>{desktopApp.name}</span></> : <span class="muted">{s.context.workspaceName ?? "Mini"}</span>}
        </span>
        {ctl.via !== "mini" && s.apps.length > 0 && actionProvided(s, REMINDER_SET) && (
          <button type="button" class={`tb-btn icon${timing ? " on" : ""}`} aria-expanded={timing} aria-label="Timers and reminders" title="Timers and reminders" onClick={() => { pick("controls"); setTiming(!timing || shownTab !== "controls"); }}><Icon name="clock" size={16} /></button>
        )}
        <button type="button" class={`tb-btn icon${s.shell.dnd.enabled ? " on" : ""}`} aria-pressed={s.shell.dnd.enabled} aria-label="Do Not Disturb" title="Do Not Disturb" onClick={toggleDnd}><Icon name="bell" size={16} /></button>
        {onPair && <button type="button" class="tb-btn icon" aria-label="Connect a phone" title="Connect a phone" onClick={onPair}><Icon name="qr" size={16} /></button>}
      </header>
      {ctl.conn !== "live" && ctl.conn !== "unpaired" && <ConnBanner conn={ctl.conn} detail={ctl.connError} onRetry={() => void ctl.source.refresh()} />}

      <main ref={body} class="m-body" role="tabpanel" aria-label={tabs.find((t) => t.id === shownTab)!.label}>
        <Kept.Provider value={kept}>
        {shownTab === "controls" && (
          <>
            {top}
            {phone && <PhonePad digest={s.phonepad ?? null} online={ctl.conn === "live" && s.hostOnline !== false} send={sendPad} haptic={ctl.haptic} />}
            {phone && <Today ctl={ctl} online={ctl.conn === "live" && s.hostOnline !== false} onNeeds={() => pick("needs")} />}
            {phone && <FromComputer from={from} apps={s.apps} say={ctl.say} haptic={ctl.haptic} />}
            {phone && <PageUpdates updates={updates} online={ctl.conn === "live" && s.hostOnline !== false} send={sendUpdates} haptic={ctl.haptic} />}
            {phone && <RunCards digest={s.runcard ?? null} online={ctl.conn === "live" && s.hostOnline !== false} send={sendRunCard} haptic={ctl.haptic} />}
            {timing && <SetTimer ctl={ctl} onClose={() => setTiming(false)} />}
            {phone && <WentOff ctl={ctl} went={went} />}
            {phone && <RunningNow ctl={ctl} runCards={!!s.runcard?.runs.length} />}
            <FocusedApp ctl={ctl} />
            {canSend(ctl) && <LiveOutput ctl={ctl} />}<PhoneTerminal ctl={ctl} />
            {phone && (
              <div class="ms-group">
                <MyStatus digest={s.mystatus ?? null} online={ctl.conn === "live" && s.hostOnline !== false} send={sendStatus} haptic={ctl.haptic} />
                <Mates digest={s.mates ?? null} online={ctl.conn === "live" && s.hostOnline !== false} send={sendMates} haptic={ctl.haptic} />
                <Changes digest={s.changes ?? null} online={ctl.conn === "live" && s.hostOnline !== false} send={sendChanges} haptic={ctl.haptic} />
                <TeamShelf digest={s.shelf ?? null} online={ctl.conn === "live" && s.hostOnline !== false} send={sendShelf} haptic={ctl.haptic} />
                <CheckinCard digest={s.checkin ?? null} online={ctl.conn === "live" && s.hostOnline !== false} send={sendCheckin} haptic={ctl.haptic} />
              </div>
            )}
            {ctl.target.app && <h2 class="m-h">Actions</h2>}
            <ActionsList ctl={ctl} />
            <AppOptions ctl={ctl} />
          </>
        )}
        {shownTab === "buttons" && pages && <PagesSection ctl={ctl} pages={pages} phone={phone} onNeeds={() => pick("needs")} />}
        {shownTab === "needs" && (
          <>
            <NeedsList ctl={ctl} empty={!team?.count} />
            {phone && <TeamCards digest={team} online={ctl.conn === "live" && s.hostOnline !== false} send={sendTeam} haptic={ctl.haptic} />}
          </>
        )}
        {shownTab === "capture" && <Capture land={land} say={ctl.say} haptic={ctl.haptic} />}
        {shownTab === "hand" && (
          <Hand send={sendHand} digest={s.remotehand ?? null} online={ctl.conn === "live" && s.hostOnline !== false} haptic={ctl.haptic}
            device={deviceName(globalThis.navigator?.userAgent ?? "", globalThis.navigator?.platform ?? "")}
            onUnpair={disconnect} />
        )}
        {shownTab === "apps" && (
          <>
            <AppRail ctl={ctl} />
            {ctl.via !== "mini" && (
              <>{until !== null && until > Date.now() && <p class="muted m-until">This phone stays connected until {untilWords(until, Date.now())}.</p>}
              <button type="button" class="tb-btn danger m-forget" onClick={disconnect}><Icon name="logout" size={14} />Disconnect this phone</button></>
            )}
          </>
        )}
        </Kept.Provider>
      </main>

      <div class={`m-strip${pocket && pocketPrefs.docked ? ` pocket-docked hand-${pocketPrefs.hand}` : ""}`}>
        <TouchBar ctl={ctl} layout="mobile" pages={pages} />
        {pocket && <Pocket ctl={ctl} prefs={pocketPrefs} setPrefs={setPocketPrefs} />}
      </div>

      <nav class="m-tabs" role="tablist" aria-label="Remote">
        {tabs.map((t) => (
          <button type="button" role="tab" aria-selected={shownTab === t.id} class={shownTab === t.id ? "on" : ""} onClick={() => pick(t.id)}>
            <span class="m-tab-ic"><Icon name={t.icon} size={18} />{t.badge ? <Pops n={t.badge} class="m-badge num" /> : null}</span>
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
