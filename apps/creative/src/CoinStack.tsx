// Several votes on a card (Labs, coins.ts): the coins this person has put on a card, as a small stack beside its vote,
// and the setting that turns the lab on, followed live.
import type { JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { coinsLab } from "./coins";

/** Creative's `labsCoins` setting, followed live; off when Creative is not hosted. */
export function useCoinsLab(): boolean {
  const [on, setOn] = useState(() => { try { return coinsLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(coinsLab(s))); } catch { return undefined; } }, []);
  return on;
}

/**
 * This person's coins on a card, stacked like coins dropped into a slot: the newest drops in last. Drawn only; the
 * vote button's label says how many.
 */
export function CoinStack({ n }: { n: number }) {
  if (n < 1) return null;
  return (
    <span class="coin-stack" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => <span key={i} class="coin" style={{ "--i": i } as JSX.CSSProperties} />)}
    </span>
  );
}
