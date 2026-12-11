// Replay tour in the palette (flow ONB-15, state/welcomeTour.ts). Spread into frame/commands.ts. Always listed: the tour
// only shows cards and changes nothing.
import { startTour } from "../state/welcomeTour";

export const TOUR_REPLAY = "tour.replay";

export const TOUR_COMMANDS: Record<string, () => void> = {
  // After the palette has closed and given focus back, so the tour returns focus there when it ends.
  [TOUR_REPLAY]: () => { requestAnimationFrame(() => startTour()); },
};

export const TOUR_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean }[] = [
  { name: TOUR_REPLAY, title: "Replay tour", sub: "Walk first run's steps again as a short tour. Nothing is changed or reinstalled", keywords: ["replay", "tour", "welcome", "welcome tour", "onboarding", "first run", "intro", "show me around", "help", "learn"], icon: "play", available: () => true },
];
