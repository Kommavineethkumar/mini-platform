// Hosts a core page (src/pages, owned by shell-pages). Pages are isolated by an error boundary.
import { Component } from "preact";
import { Button, Empty } from "@mini/kit";
import { navigate } from "../state/store";
import { resolvePage, type PageProps } from "../state/pages";

class Boundary extends Component<{ id: string; children: any }, { error: string | null }> {
  state = { error: null as string | null };
  componentDidCatch(e: unknown) { console.error(`[mini] page "${this.props.id}" crashed`, e); this.setState({ error: e instanceof Error ? e.message : String(e) }); }
  render() {
    if (this.state.error === null) return this.props.children;
    return (
      <div style={{ padding: "var(--sp-6)" }}>
        <Empty icon="warn" title="This page ran into a problem" sub={this.state.error} action={<Button size="sm" onClick={() => this.setState({ error: null })}>Try again</Button>} />
      </div>
    );
  }
}

export function CorePage({ pageId, params }: { pageId: string; params?: unknown }) {
  const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
  const sub = typeof p.sub === "string" ? p.sub : "";
  const { def } = resolvePage(pageId);
  if (!def?.component) {
    return (
      <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Empty icon="doc" title="This page is not available yet" sub={`The "${pageId}" page has not been installed in this build of Mini.`} />
      </div>
    );
  }
  const Page = def.component;
  const props: PageProps = { route: sub ? `${pageId}/${sub}` : pageId, sub, params: p, navigate };
  return (
    <div style={{ height: "100%", overflow: "auto" }}>
      <Boundary id={pageId}><Page {...props} /></Boundary>
    </div>
  );
}
