// EUX1: the lines an engine pack adds to its Library card and details sheet.
import type { EnginePackView } from "./logic";
/** EUX1: what an engine pack's card and details add: that it is a browser engine, its download size, and why it cannot be used here. */
export function EngineFacts({ engine }: { engine: EnginePackView }) {
  return <>
    <div class="lib-sum muted" data-engine-size>{["Browser engine", engine.size].filter(Boolean).join(" · ")}</div>
    {engine.reason && <div class="lib-sum" role="note" data-engine-reason>{engine.reason}</div>}
  </>;
}
