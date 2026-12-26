// A live card in a window of its own (`?livecard=1`; Labs: Live cards for websites, `labs.sitecards`; docs/design/live-cards.md). The
// window has no title bar and the card fills it, edge to edge; two buttons and the site's name come up over it while the pointer or
// the keyboard is in the window. A press anywhere else moves it, a double press opens the page. It never reads Mini's state or calls
// the host: it asks the main window's shell every few seconds what the card says (state/floatCard.ts) and draws that.
import { useEffect, useRef, useState } from "preact/hooks";
import { IconButton, PageCopyView, WidgetBody, copyText, type WgData } from "@mini/kit";
import { FLOAT_ASK_MS, FLOAT_CHANNEL, FLOAT_GAP, FLOAT_GONE_MS, FLOAT_MOST, readFloatTold, type FloatAsk } from "../../state/floatCard";
import { liveCardLine, sameLook } from "../../state/liveCardView";
import { postWindowOp, windowChromePlatform } from "../../state/windowOps";
import { isDesktop } from "../../state/popWindows";
import { LIVE_ROWS, type LiveCard } from "../../state/siteCard";
import "./livecard.css";

const closeSelf = (): void => { if (isDesktop()) postWindowOp("close"); else window.close(); };

/** Everything but a button moves the window. macOS moves it from the press itself; on Linux a drag starts once the pointer moves. */
function onDown(e: MouseEvent, open: () => void): void {
  if (e.button !== 0 || (e.target instanceof Element && e.target.closest("button"))) return;
  if (e.detail === 2) { open(); return; }
  if (windowChromePlatform() !== "linux") { postWindowOp("startDrag"); return; }
  const stop = new AbortController(), { clientX: x, clientY: y } = e;
  window.addEventListener("mousemove", (m) => { if (Math.hypot(m.clientX - x, m.clientY - y) > 3) { stop.abort(); postWindowOp("startDrag"); } }, { signal: stop.signal });
  window.addEventListener("mouseup", () => stop.abort(), { signal: stop.signal });
}

export function LiveCardWindow() {
  const [shown, setShown] = useState<{ site: string; card: LiveCard } | null>(null);
  const [width, setWidth] = useState(window.innerWidth);
  const say = useRef<(t: FloatAsk["t"]) => void>(() => {});
  useEffect(() => {
    document.documentElement.classList.add("livecard-root");
    const channel = new BroadcastChannel(FLOAT_CHANNEL);
    let heard = Date.now();
    say.current = (t) => { try { channel.postMessage({ t }); } catch { /* closing */ } };
    channel.onmessage = (m: MessageEvent) => {
      const told = readFloatTold(m.data);
      // Another card window of this Mini asks on the same channel; only an answer says that the shell is there.
      if (m.data?.t === "card" || told) heard = Date.now();
      if (!told) return;
      if (told.t === "bye") closeSelf();
      else if (told.t === "hide") setShown(null);
      else { const { site, card } = told; setShown((was) => ({ site, card: sameLook(was?.card ?? null, card) ?? card })); }
    };
    const ask = () => { if (Date.now() - heard > FLOAT_GONE_MS) closeSelf(); else say.current("ask"); };
    ask();
    const timer = setInterval(ask, FLOAT_ASK_MS);
    const size = () => setWidth(window.innerWidth);
    window.addEventListener("resize", size);
    return () => { clearInterval(timer); channel.close(); window.removeEventListener("resize", size); document.documentElement.classList.remove("livecard-root"); };
  }, []);
  const card = shown?.card ?? null;
  useEffect(() => { document.title = card?.name ?? "Live card"; }, [card?.name]);
  const open = () => say.current("open");
  const copies = card?.data ? card.copies : undefined;
  const old = card && (!card.data || card.kept);
  return (
    <main class="lcw" aria-label={card ? `${card.name}, ${shown!.site}` : "Live card"} onMouseDown={(e) => onDown(e as unknown as MouseEvent, open)}
      style={copies?.[0]?.bg ? { background: copies[0].bg } : undefined}>
      <div class="lcw-body" data-plain={copies ? undefined : ""} data-kept={card?.data && card.kept ? "" : undefined} style={{ gap: `${FLOAT_GAP}px` }}>
        {copies
          ? copies.map((c, i) => <PageCopyView key={i} copy={c} width={width} height={Infinity} most={FLOAT_MOST} label={copyText(c.root)} />)
          : card && <><span class="lcw-name">{card.name}</span>{card.data && <WidgetBody data={card.data as WgData} size="m" rows={LIVE_ROWS} />}</>}
      </div>
      {old && <span class="lcw-old">{liveCardLine(card, Date.now())}</span>}
      <div class="lcw-bar">
        <span class="lcw-site">{shown?.site}</span>
        <IconButton icon="popout" size={13} label="Open the page" onClick={open} />
        <IconButton icon="x" size={13} label="Close" onClick={() => { say.current("close"); closeSelf(); }} />
      </div>
    </main>
  );
}
