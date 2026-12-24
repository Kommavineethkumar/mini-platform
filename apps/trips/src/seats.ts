// Free seats in a car on a shared trip. Whoever drives says how many there are, and the others take one: they are then among those it
// is for. A booking keeps how many ride in all, so that every seat that is taken is one less, also when two people take one at once. Pure.
import { type Booking, isFor, problem, type Teammate, type Trip } from "./core";

export const SEATS_MAX = 20;

/** How many seats are left, or undefined where nobody offers any. */
export const freeSeats = (b: Pick<Booking, "seats" | "for">): number | undefined => (b.seats === undefined ? undefined : Math.min(SEATS_MAX, Math.max(0, b.seats - (b.for?.length ?? 0))));

/** "2 seats free" */
export const seatsText = (free: number): string => (free ? `${free} ${free === 1 ? "seat" : "seats"} free` : "No seat free");

/** The same with `free` seats beside those who ride already. Left out, they stay as they are, as far as it is still a car for some of them. */
export function withSeats(b: Booking, { team }: Pick<Trip, "team">, free: unknown): Booking {
  const { seats, ...rest } = b, offers = !!team && b.type === "car" && !!b.for;
  if (free !== undefined && (!Number.isInteger(free) || (free as number) < 0 || (free as number) > SEATS_MAX)) throw problem(`Free seats can be from 0 to ${SEATS_MAX}.`);
  if (free && team && !offers) throw problem(b.type === "car" ? "Say who goes in the car first, and then how many seats are free." : "Only a car can have free seats.");
  // Without a free seat it still brings those along who took one, so that stays known while there is anyone.
  const riding = b.for?.length ?? 0, all = free === undefined ? seats : free || (seats !== undefined && riding > 1) ? (free as number) + riding : undefined;
  return offers && all !== undefined ? { ...rest, seats: all } : rest;
}

/** The same with the person among those it is for, or without them. */
export function withMe(b: Booking, { team }: Pick<Trip, "team">, forMe: boolean | undefined): Booking {
  if (!team || typeof forMe !== "boolean" || isFor(b, team.self.id) === forMe) return b;
  const its = (b.for ?? team.going).filter((p) => p.id !== team.self.id);
  if (!forMe && !its.length) throw problem("It is for you alone. Say whom it is for instead.", "conflict");
  if (forMe && freeSeats(b) === 0) throw problem(`No seat is free in “${b.title}” any more.`, "conflict");
  return { ...b, for: forMe ? [...its, team.self] : its };
}

/** Whose car it is, for "Ride with Ben": who booked it, when they are in it, else the first of those who are. */
export const driverOf = (b: Pick<Booking, "for" | "who" | "by">): Teammate | undefined => { const who = b.who ?? b.by; return b.for?.find((p) => p.id === who?.id) ?? b.for?.[0]; };
