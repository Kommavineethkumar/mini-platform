// The lanes of the session that is open (laneItems.ts), for the parts of its screen that name one: a plan's step, a warm-up's result.
import { createContext } from "preact";
import { useContext } from "preact/hooks";
import { LANES, type Kind, type Lane } from "./model";

export const LanesHere = createContext<readonly Lane[] | null>(null);
/** The lanes on the board; outside a session, the ones its kind starts with. */
export const useLanes = (kind: Kind): readonly Lane[] => useContext(LanesHere) ?? LANES[kind];
