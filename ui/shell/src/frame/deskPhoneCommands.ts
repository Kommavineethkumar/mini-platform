// Leaving the desk and coming back, in the launcher: what is open here goes to the phone (takeWithMe.ts), and what was last open on the
// phone opens here (state/carryOn.ts). Kept together and spread into frame/commands.ts at the end of each list.
import { carryOn, carryOnHere, carryOnNow } from "../state/carryOn";
import { canTake, takeWithMe } from "./takeWithMe";

export const DESK_PHONE_COMMANDS: Record<string, () => void> = {
  "phone.take": () => { void takeWithMe(); },
  "phone.carryOn": () => { carryOnHere(); },
};

export const DESK_PHONE_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean }[] = [
  { name: "phone.take", title: "Take this with me", sub: "What is open here goes to your phone", keywords: ["phone", "leave", "take", "away", "mobile", "send to my phone", "desk", "handoff"], icon: "phone", available: canTake },
  { name: "phone.carryOn", title: "Carry on from your phone", sub: "Opens what you last had open there", keywords: ["phone", "continue", "resume", "back", "mobile", "carry on", "handoff"], icon: "phone", available: () => !!carryOn.value && !!carryOnNow() },
];
