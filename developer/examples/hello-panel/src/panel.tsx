// The three screens of a helper panel: starting, failed (with what the program printed, and Restart) and ready.
import { useEffect, useMemo, useState } from "preact/hooks";
import { Button, ErrorNote, Section, StatePanel } from "@mini/kit";
import { createHelper, type Helper, type HelperHost, type HelperOptions, type HelperState } from "@mini/sdk/helper";
import { HELPER_OPTIONS, type Hello } from "./helperScript";

// region helper-panel
// Start the helper when the view opens, show each state it goes through, stop listening when the view closes.
export function usePanelState(host: HelperHost, options: HelperOptions): { helper: Helper; state: HelperState } {
  const helper = useMemo(() => createHelper(host, options), [host, options]);
  const [state, setState] = useState<HelperState>(helper.state());
  useEffect(() => {
    const off = helper.subscribe(setState);
    void helper.start();
    return () => { off(); helper.dispose(); };
  }, [helper]);
  return { helper, state };
}
// endregion

function Answer({ helper }: { helper: Helper }) {
  const [hello, setHello] = useState<Hello | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function ask() {
    setError(null);
    try {
      const res = await helper.fetch("/");
      if (!res.ok) throw new Error(`The helper answered with an error (${res.status}).`);
      setHello((await res.json()) as Hello);
    } catch (e) { setError((e as Error).message); }
  }
  useEffect(() => { void ask(); }, [helper]);
  return (
    <Section title="Hello Panel" sub="This pane talks to a program that Mini keeps running for it.">
      {hello && <p>{hello.greeting} (process {hello.pid}), asked at {new Date(hello.at).toLocaleTimeString()}.</p>}
      <div style={{ display: "flex", gap: 8 }}>
        <Button onClick={() => void ask()}>Ask again</Button>
        <Button onClick={() => void helper.restart()}>Restart the helper</Button>
      </div>
      <ErrorNote error={error} />
    </Section>
  );
}

export function Panel({ host }: { host: HelperHost }) {
  const { helper, state } = usePanelState(host, HELPER_OPTIONS);
  if (state.phase === "ready") return <div class="mini-root" style={{ padding: 20, maxWidth: 480 }}><Answer helper={helper} /></div>;
  if (state.phase === "failed") {
    return (
      <div class="mini-root" style={{ padding: 20, maxWidth: 480, display: "flex", flexDirection: "column", gap: 12 }}>
        <StatePanel kind="error" title="The helper did not start" message={state.message} action={{ label: "Restart", onClick: () => void helper.restart() }} focusAction />
        {state.logTail && (
          <section aria-label="What the helper printed">
            {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the log scrolls, so a keyboard user must be able to focus it to read the rest */}
            <pre tabIndex={0} style={{ margin: 0, padding: 10, overflow: "auto", maxHeight: 160, fontFamily: "var(--mono)", fontSize: 12, background: "var(--wash)", border: "1px solid var(--line)", borderRadius: "var(--r-md)", whiteSpace: "pre-wrap" }}>{state.logTail}</pre>
          </section>
        )}
      </div>
    );
  }
  return <div class="mini-root" style={{ padding: 20, maxWidth: 480 }}><StatePanel kind="loading" title="Starting the helper" message="Waiting for it to open its port." rows={2} /></div>;
}
