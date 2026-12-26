// Hosts a core page (src/pages, owned by shell-pages). Pages are isolated by an error boundary.
import { Component } from "preact";
import { useRef } from "preact/hooks";
import { Button, Empty, ErrorCard, SETTLE_SM, useSettle } from "@mini/kit";
import { navigate } from "../state/store";
import { resolvePage, type PageProps } from "../state/pages";

/** Where a person goes when a page cannot be shown: Library, the shell's own start page. */
const HOME = "library";

/** The quiet second way out under a failed page: back to Library (left out on Library itself, where it would do nothing). */
function GoHome({ from }: { from: string }) {
  if (from === HOME) return null;
  return <Button size="sm" kind="ghost" icon="grid" onClick={() => navigate(HOME)}>Go to Library</Button>;
}

class Boundary extends Component<{ id: string; children: any }, { error: string | null }> {
  state = { error: null as string | null };
  componentDidCatch(e: unknown) { console.error(`[mini] page "${this.props.id}" crashed`, e); this.setState({ error: e instanceof Error ? e.message : String(e) }); }
  render() {
    if (this.state.error === null) return this.props.children;
    const home = this.props.id !== HOME;
    // The kit's three-part card: announced (role=alert), focus on Try again, the raw message only behind Details.
    return (
      <div style={{ padding: "var(--sp-6)", display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "var(--sp-3)" }}>
        <ErrorCard
          title="This page ran into a problem"
          level={1}
          happened="Something in this page stopped working."
          safe="Your data and other pages are not affected."
          todo={home ? "Try again, or go to Library." : "Try again."}
          action={{ label: "Try again", icon: "refresh", onClick: () => this.setState({ error: null }) }}
          details={this.state.error || undefined}
          focusAction
        />
        <GoHome from={this.props.id} />
      </div>
    );
  }
}

export function CorePage({ pageId, params }: { pageId: string; params?: unknown }) {
  const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
  const sub = typeof p.sub === "string" ? p.sub : "";
  const { def } = resolvePage(pageId);
  // Another page in the same pane (Library to an app's settings, a link from one page to another) settles into place. A page's
  // own sections are its own to settle (pages/settings), and a pane that opens settles as a pane (paneSettle.ts).
  const box = useRef<HTMLDivElement>(null);
  useSettle(box, `${pageId}|${typeof p.appId === "string" ? p.appId : ""}`, SETTLE_SM);
  if (!def?.component) {
    // The id stays out of the words; it is kept as the screen's tooltip for anyone reporting it.
    return (
      <div title={`Page: ${pageId}`} style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Empty level={1} icon="doc" title="This page is not available yet"
          sub={pageId === HOME ? "This version of Mini does not include it. Update Mini to get it." : "This version of Mini does not include it. Update Mini, or go back to Library."}
          action={<GoHome from={pageId} />} />
      </div>
    );
  }
  const Page = def.component;
  const props: PageProps = { route: sub ? `${pageId}/${sub}` : pageId, sub, params: p, navigate };
  return (
    <div ref={box} style={{ height: "100%", overflow: "auto" }}>
      <Boundary id={pageId}><Page {...props} /></Boundary>
    </div>
  );
}
