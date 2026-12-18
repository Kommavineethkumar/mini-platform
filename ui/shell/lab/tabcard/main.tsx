// A host-free page for src/frame/sidebar/tab-card.browser.mjs: three tab rows that use the real kit hover card and the real tab
// card body, beside a block that stands in for a native page (the kit's tooltip obstacles). Not part of the shipped bundle
// (index.html is the only entry).
import { render } from "preact";
import { setTooltipObstacles, useHoverCard } from "@mini/kit";
import "../../src/styles.css";
import "../../src/sidebar.css";
import { TabCardBody, tabCardOf } from "../../src/frame/sidebar/tabCard";
import type { SbEntry } from "../../src/state/sidebarModel";

// A 1x1 PNG.
const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const entry = (id: string, over: Partial<SbEntry>): SbEntry => ({ id, kind: "tab", title: id, ...over }) as SbEntry;
const ENTRIES = [
  entry("one", { title: "A long page title that should be cut after a few lines when it does not fit the card at all", url: "https://example.com/a", thumbnail: PIXEL }),
  entry("two", { title: "Second", url: "https://news.example.org/b" }),
  entry("three", { title: "Hidden", url: "https://secret.example/c", private: true }),
];

function Row({ e }: { e: SbEntry }) {
  const card = tabCardOf(e, { audience: "you", dragging: false, picking: false });
  const hc = useHoverCard({ id: e.id, disabled: !card });
  return (
    <div class="sb-item" style={{ width: 240, height: 28 }}>
      {card && <TabCardBody hc={hc} card={card} />}
      <button type="button" class="sb-r" id={`row-${e.id}`} aria-describedby={hc.describedBy} title={card ? undefined : e.title} {...(card ? hc.props : {})}>{e.title}</button>
    </div>
  );
}

function App() {
  return <div style={{ position: "absolute", left: 8, top: 100, display: "flex", flexDirection: "column", gap: 12 }}>{ENTRIES.map((e) => <Row key={e.id} e={e} />)}</div>;
}

const w = window as unknown as { __cover: (on: boolean) => void };
const cover = document.createElement("div");
cover.id = "native-page";
cover.style.cssText = "position:fixed;left:0;top:0;width:1px;height:1px;";
document.body.appendChild(cover);
setTooltipObstacles(() => [cover.getBoundingClientRect()]);
w.__cover = (on) => { cover.style.cssText = on ? "position:fixed;left:0;top:0;width:100vw;height:100vh;" : "position:fixed;left:0;top:0;width:1px;height:1px;"; };
render(<App />, document.getElementById("root") as HTMLElement);
(window as unknown as { __ready: boolean }).__ready = true;
