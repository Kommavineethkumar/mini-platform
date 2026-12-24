/**
 * Apps that need no pretend version here, because they keep everything in their own storage: their real workers answer, each on
 * a test host of its own. What they ask of other apps goes where the agent's own calls go.
 */
import { type TestHost, createTestHost } from "../../../../../sdk/js/src/testing";
import costsManifest from "../../../../sharedcosts/manifest.json";
import costs from "../../../../sharedcosts/src/worker";
import tripsManifest from "../../../../trips/manifest.json";
import trips from "../../../../trips/src/worker";

const APPS = { trips: { manifest: tripsManifest, worker: trips }, sharedcosts: { manifest: costsManifest, worker: costs } };
type Name = keyof typeof APPS;
const nameOf = (action: string): Name | undefined => (Object.keys(APPS) as Name[]).find((n) => action.startsWith(`${n}.`));

export class AppHosts {
  private hosts = new Map<Name, TestHost>();
  /** Calls under way: the clock is the pretend Mini's while there are any. */
  private busy = 0;
  private putBack: (() => void) | undefined;
  constructor(private now: number, private other: (action: string, input: unknown) => unknown) {}

  plays = (action: string): boolean => !!nameOf(action);

  private host(name: Name): TestHost {
    let h = this.hosts.get(name);
    if (!h) {
      const { manifest } = APPS[name], uses = manifest.capabilities.find((c) => c.id === "actions.invoke") as { actions?: string[] } | undefined;
      h = createTestHost({ manifest, now: this.now, actions: Object.fromEntries((uses?.actions ?? []).map((a) => [a, (input: unknown) => (this.plays(a) ? this.run(a, input) : this.other(a, input))])) });
      this.hosts.set(name, h);
    }
    return h;
  }
  async run(action: string, input: unknown): Promise<unknown> {
    const name = nameOf(action) as Name, h = this.host(name);
    h.clock.advance(1);
    if (!this.busy++) this.putBack = h.clock.install();
    try { return await h.run(APPS[name].worker, action, input, { actor: { kind: "agent", runId: "run", appId: "dev.mini.agent" }, task: "run" }); }
    finally { if (!--this.busy) this.putBack?.(); }
  }
}
