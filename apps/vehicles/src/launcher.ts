// What the command bar finds in Car and bike: each vehicle, and each thing that runs out (its insurance, the next service). Pure.
import type { LauncherAnswer, LauncherItem } from "@mini/types";
import type { DueState, Kind, VehicleRow } from "./core";

const ROWS = 200;
const KIND_WORDS: Record<Kind, string> = { car: "Car", scooter: "Scooter", bike: "Bike" };
interface Runs { id: string; vehicle: string; name: string; what: string; state: DueState; text: string }

const open = (title: string, vehicle: string): LauncherItem["actions"] => [{ do: "open", title, view: "main", params: { vehicle } }];

/** `coming`: next first, as the app lists them. A vehicle says the first of them that is late or soon. */
export function findScreen(cars: readonly VehicleRow[], coming: readonly Runs[]): LauncherAnswer {
  const vehicles = cars.map((c): LauncherItem => {
    const next = coming.find((r) => r.vehicle === c.id && r.state !== "later");
    return { id: c.id, title: c.name, subtitle: [KIND_WORDS[c.kind], ...(next ? [`${next.what}: ${next.text}`] : [])].join(" · "), icon: "key", keywords: ["vehicle"], actions: open("Open the vehicle", c.id) };
  });
  const papers = coming.map((r): LauncherItem => ({
    id: r.id, title: r.what, subtitle: `${r.name} · ${r.text}`, icon: r.state === "later" ? "cal" : "warn", keywords: ["due", "runs out", "expires"],
    ...(r.state === "over" ? { tags: [{ text: "Overdue", tone: "warn" }] } : {}), actions: open("Open the vehicle", r.vehicle),
  }));
  return {
    screen: "list", placeholder: "Find a vehicle or a paper",
    sections: [{ title: "Vehicles", items: vehicles }, { title: "What runs out", items: papers.slice(0, ROWS - vehicles.length) }].filter((s) => s.items.length),
    empty: { title: "No vehicles yet", text: "Open Car and bike to add your car, scooter or bike." },
  };
}
