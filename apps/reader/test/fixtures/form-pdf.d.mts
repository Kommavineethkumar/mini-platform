type Four = [number, number, number, number];
export const PLACES: Record<"child" | "born" | "postcode" | "meals" | "notes" | "swimYes" | "swimNo" | "photos" | "clubs" | "sign" | "office" | "phone", Four>;
export function formPdf(o?: { xfa?: boolean; only?: boolean; signed?: boolean; tabs?: string; name?: string }): Promise<Uint8Array>;
export function plainPdf(o?: { turn?: number; size?: [number, number] }): Promise<Uint8Array>;
