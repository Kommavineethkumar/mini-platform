// Remote's root: picks the transport (inside Mini, or a phone opened from a pairing link), then the layout
// (Touch Bar strip, Control Deck, or the phone remote) from the slot and the room it has.
import { render } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { useExit, useFocusScope } from "@mini/kit";
import { mini as sdkMini, type Mini, type MiniPoint } from "@mini/sdk";
import { createLinkSource, createMiniSource, defaultLinkEnv, isLinkPage, resolveBootstrap, type LinkEnv, type LinkOptions, type LinkSource, type MiniApi, type MiniSourceOptions, type RemoteSource } from "../client";
import { focusRefused, isObj, layoutFor, resolveTarget, type Layout } from "../model";
import type { RemoteSnapshot } from "../protocol";
import { ActionSheet, FIRST_FIELD } from "./ActionSheet";
import { ConnBanner } from "./bits";
import { NoticePill } from "./NoticePill";
import { useAsked, type AskHost } from "../pages/keys/useAsked";
import { usePages } from "../pages/usePages";
import { watchPointParts } from "../pointParts";
import { lazyComponent } from "./lazy";
import { linkStore, miniStore, useRemote, type PrefStore, type RemoteCtl, type SheetRequest } from "./state";
import { SentStrip, SentToPhone, useSentToPhone } from "./SentToPhone";
import { TouchBar } from "./TouchBar";

const Deck = lazyComponent(() => import("./Deck").then((m) => m.Deck));
const Mobile = lazyComponent(() => import("./Mobile").then((m) => m.Mobile));
const PairEntry = lazyComponent(() => import("./PairEntry").then((m) => m.PairEntry));
const RunAsk = lazyComponent(() => import("../pages/keys/RunAsk").then((m) => m.RunAsk));
const PairingModal = lazyComponent(() => import("./PairingModal").then((m) => m.PairingModal));

export type MiniHost = MiniApi & Pick<Mini, "handle" | "kv" | "status" | "ready" | "ui">;

function useViewport(slot: string | null, stripPref: boolean, link: boolean): Layout {
  const readLayout = () => layoutFor({ slot, width: globalThis.innerWidth || 1024, height: globalThis.innerHeight || 768, stripPref, link });
  const layout = readLayout();
  const layoutRef = useRef<Layout>(layout);
  layoutRef.current = layout;
  const [, setTick] = useState(0);
  useEffect(() => {
    const onResize = () => {
      const next = readLayout();
      if (next !== layoutRef.current) {
        layoutRef.current = next;
        setTick((n) => n + 1);
      }
    };
    globalThis.addEventListener?.("resize", onResize);
    return () => globalThis.removeEventListener?.("resize", onResize);
  }, [slot, stripPref, link]);
  return layout;
}

/** The pairing dialog with its code needs about this much height. */
const PAIR_MIN_H = 420;
/** A view opened to pair a phone says when it was asked, so opening Mini again later does not bring the dialog back. */
const PAIR_PARAM = "pairAt";
export function asksToPair(params: unknown, now = Date.now()): boolean {
  const at = isObj(params) ? params[PAIR_PARAM] : undefined;
  return typeof at === "number" && Math.abs(now - at) < 15_000;
}

const STRIP_KEY = "mini.remote.stripMode";
const readStrip = () => { try { return globalThis.localStorage?.getItem(STRIP_KEY) === "1"; } catch { return false; } };

/** The sheet an action opens for its details or its confirmation: a modal dialog, so focus goes in and stays in, Escape cancels it,
 *  and focus goes back to the action after. */
function SheetModal({ ctl, sheet, bottom }: { ctl: RemoteCtl; sheet: SheetRequest; bottom: boolean }) {
  const ref = useRef<HTMLDivElement>(null), wrap = useRef<HTMLDivElement>(null);
  const close = () => ctl.setSheet(null);
  useFocusScope(ref, { onEscape: close, trap: true, first: FIRST_FIELD });
  useExit(wrap);
  return (
    <div ref={wrap} class={`modal-wrap sheet-wrap${bottom ? " bottom" : ""}`}>
      <div class="scrim" aria-hidden="true" onClick={close} />
      <div ref={ref} class="modal sheet-modal" role="dialog" aria-modal="true" aria-label={sheet.title}>
        <ActionSheet ctl={ctl} req={sheet} />
      </div>
    </div>
  );
}

export interface RemoteAppProps {
  source: RemoteSource;
  store: PrefStore;
  mini?: MiniHost;
  slot?: string | null;
  settings?: Record<string, unknown> | null;
}

export function RemoteApp({ source, store, mini, slot, settings }: RemoteAppProps) {
  const ctl = useRemote({ source, store, slot: slot ?? null, settings: settings ?? null });
  const pages = usePages(ctl, store.pages);
  const [stripPref, setStripPrefState] = useState(readStrip);
  const [pairOpen, setPairOpen] = useState(() => asksToPair(mini?.view?.params));
  useEffect(() => mini?.on?.("params", (p: unknown) => { if (asksToPair(p)) setPairOpen(true); }), [mini]);
  const link = source.via !== "mini";
  const layout = useViewport(ctl.slot, stripPref, link);

  const setStripPref = (on: boolean) => { setStripPrefState(on); try { globalThis.localStorage?.setItem(STRIP_KEY, on ? "1" : "0"); } catch { /* blocked */ } };

  // A button picked in Mini's command bar. A phone has no command bar, and takes no params.
  const ask = useAsked({ ctl, pages, mini: mini as AskHost | undefined, on: !!mini && !link, seen: layout === "deck" });

  // Send to my phone (intents `share.url` and `share.text`): only the view inside Mini is ever handed one.
  const sent = useSentToPhone(ctl, mini);

  // `remote.focus.v1`: answered by this view (handler "ui").
  const snapRef = useRef<RemoteSnapshot>(ctl.snapshot);
  snapRef.current = ctl.snapshot;
  const applyRef = useRef(ctl.applyFocus);
  applyRef.current = ctl.applyFocus;
  useEffect(() => {
    if (!mini) return;
    return mini.handle("remote.focus.v1", (input: unknown) => {
      const refused = focusRefused(snapRef.current.apps, input);
      if (refused) throw refused;
      const p = applyRef.current(input);
      return {
        focusedAppId: resolveTarget(snapRef.current, p).app?.id ?? null,
        followActive: p.followActive,
        ...(p.followSource === "relay" ? { followSource: "relay" as const } : {}),
      };
    });
  }, [mini]);

  // A standing indicator in the top bar while phones are paired.
  const devices = ctl.pairing?.devices.length ?? 0;
  useEffect(() => {
    if (!mini?.status) return;
    try {
      const p = devices > 0
        ? mini.status.set({ icon: "qr", text: String(devices), tooltip: `${devices} phone${devices === 1 ? "" : "s"} connected with Remote`, tint: "ok" })
        : mini.status.clear();
      void Promise.resolve(p).catch(() => {});
    } catch { /* older host */ }
  }, [mini, devices]);

  // The view's title says in words what the bar is: the buttons of the app in front.
  const forApp = ctl.target.app?.name;
  useEffect(() => { try { mini?.ui.setTitle?.(forApp ? `Buttons for ${forApp}` : "Remote"); } catch { /* the title is a nicety */ } }, [mini, forApp]);

  // Sent to the phone with none paired: pairing one is what the person came for, so it opens by itself once the thing is kept here
  // (the dialog names it). Once for each thing sent; closed, the notice still offers it.
  const pairFor = sent.arrival?.state === "sent" && sent.reach === "none" && !sent.doneOn ? sent.arrival.id : null;
  const paired = useRef<string | null>(null);
  const onPairRef = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    if (!pairFor || paired.current === pairFor) return;
    paired.current = pairFor;
    onPairRef.current?.();
  }, [pairFor]);

  if (link && ctl.conn === "unpaired") return <PairEntry source={source as LinkSource} error={ctl.connError} />;

  const inMini = !!mini && !link;
  const lookFirst = ask.asked && <RunAsk ctl={ctl} ask={ask} runs={pages.runs} strip={layout === "strip"} />;
  const openWindow = () => mini?.ui.openView({ view: "main", slot: "window" });
  // The bar at the bottom of the window is too low for the code a phone reads, so it opens the full Remote for it.
  const onPair = !inMini || !source.pairing ? undefined : () => {
    if (layout === "strip" && window.innerHeight < PAIR_MIN_H) mini?.ui.openView({ view: "main", slot: "full-page", params: { [PAIR_PARAM]: Date.now() } });
    else setPairOpen(true);
  };
  onPairRef.current = onPair;
  let onExpand: (() => void) | undefined, expandLabel: string | undefined, onDetach: (() => void) | undefined;
  if (inMini && layout === "strip") {
    if (stripPref && ctl.slot !== "dock") { onExpand = () => setStripPref(false); expandLabel = "Show control deck"; }
    else { onExpand = openWindow; expandLabel = "Open control deck"; }
  } else if (inMini && layout === "deck") {
    onExpand = () => setStripPref(true); expandLabel = "Use compact bar";
    if (ctl.slot !== "window") onDetach = openWindow;
  }

  const sheetModal = ctl.sheet && layout !== "strip" ? <SheetModal key={ctl.sheet.key} ctl={ctl} sheet={ctl.sheet} bottom={layout === "mobile"} /> : null;

  const toPhone = inMini ? <SentToPhone s={sent} onPair={onPair} /> : null;

  // A press that went well is a tick on its button for a moment, and nothing a screen reader hears. What needs more words is a notice.
  // A step of a person's own button is no end of it: My buttons says how that goes, and on the bar only its end is said.
  const done = !ctl.notice && Object.entries(ctl.feedback).some(([key, f]) => f === "ok" && !key.startsWith("req:") && !key.startsWith("page:"));
  const own = layout === "strip" ? pages.runs.all[0] : undefined;

  // The phone layout has its own main part, between its header and its tabs.
  const Root = layout === "mobile" ? "div" : "main";
  return (
    <Root class={`remote layout-${layout} via-${source.via}${ctl.loaded ? "" : " loading"}`} data-layout={layout}>
      {layout !== "mobile" && <h1 class="sr-only">Remote</h1>}
      {layout === "mobile" ? <Mobile ctl={ctl} onPair={onPair} top={toPhone} pages={pages} /> : layout === "strip" && inMini && lookFirst ? lookFirst : layout === "strip" && inMini && sent.arrival ? <SentStrip s={sent} onPair={onPair} /> : (
        <>
          <TouchBar ctl={ctl} layout={layout} onPair={onPair} onExpand={onExpand} expandLabel={expandLabel} onDetach={onDetach} pages={pages} />
          {layout === "deck" && <Deck ctl={ctl} top={toPhone} pages={pages} />}
        </>
      )}
      {layout !== "mobile" && ctl.conn !== "live" && ctl.conn !== "unpaired" && <ConnBanner conn={ctl.conn} detail={ctl.connError} onRetry={() => void source.refresh()} />}
      {sheetModal}
      {layout !== "strip" && lookFirst}
      {pairOpen && <PairingModal ctl={ctl} waiting={inMini ? sent.items : undefined} onClose={() => setPairOpen(false)} />}
      <p class="sr-only" role="status">{done ? "Done." : own?.state === "done" ? `${own.button.label}: Done.` : ""}</p>
      <NoticePill notice={ctl.notice} />
    </Root>
  );
}

/** Follow the system theme on a phone (inside Mini the shell sets the `dark` class). */
function followSystemTheme() {
  const mq = globalThis.matchMedia?.("(prefers-color-scheme: dark)");
  if (!mq) return;
  const apply = () => document.documentElement.classList.toggle("dark", mq.matches);
  apply();
  mq.addEventListener?.("change", apply);
}

export interface MountDeps { mini?: MiniHost; linkEnv?: LinkEnv; linkOptions?: LinkOptions; miniOptions?: MiniSourceOptions }

/** Start Remote in `el`: a phone pairing link if this page is one, otherwise inside Mini. */
export async function mount(el: HTMLElement, deps: MountDeps = {}): Promise<RemoteSource> {
  const env = deps.linkEnv ?? defaultLinkEnv();
  if (isLinkPage(env)) {
    const boot = await resolveBootstrap(env);
    if (boot) {
      followSystemTheme();
      const source = createLinkSource(boot, env, deps.linkOptions);
      const hasAuth = /(?:^|[#&])pair=/.test(env.location.hash ?? "") || !!env.storage?.some((s) => { try { return !!s.getItem(`mini.remote.client.${boot.sessionId}`); } catch { return false; } });
      await (hasAuth ? Mobile : PairEntry).preload().catch(() => {});
      render(<RemoteApp source={source} store={linkStore(boot.sessionId)} />, el);
      // A paired phone needs the page for a new code the moment Mini closes, and by then there is nobody left to load it from.
      if (hasAuth) void PairEntry.preload().catch(() => {});
      return source;
    }
  }
  const m = deps.mini ?? (sdkMini as unknown as MiniHost);
  await m.ready();
  const source = createMiniSource(m, deps.miniOptions);
  const initialLayout = layoutFor({ slot: m.view.slot, width: globalThis.innerWidth || 1024, height: globalThis.innerHeight || 768, stripPref: readStrip(), link: false });
  if (initialLayout === "deck") await Deck.preload().catch(() => {});
  else if (initialLayout === "mobile") await Mobile.preload().catch(() => {});
  render(<RemoteApp source={source} store={miniStore(m)} mini={m} slot={m.view.slot} settings={m.settings} />, el);
  // Name the Touch Bar's and the deck's parts for pointing, once they are drawn; a phone's pairing page has no shell to point from.
  watchPointParts((m as { point?: MiniPoint }).point);
  return source;
}
