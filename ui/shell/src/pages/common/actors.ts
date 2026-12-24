import type { Actor } from "@mini/types";
import { askingApp } from "../../state/askWords";

/** Read here, not from the shell's store: the pure logic of Requests and Activity imports this file. */
const onMac = typeof window !== "undefined" && (window as unknown as { __MINI__?: { platform?: string } }).__MINI__?.platform === "macos";

export type AppNames = Record<string, string>;

export function actorLabel(actor: Actor, apps: AppNames = {}): string {
  switch (actor.kind) {
    case "user": return "You";
    case "app": return askingApp(actor.appId, apps[actor.appId]);
    case "agent": return "Agent";
    case "external": return actor.name || "External agent";
    case "system": return "Mini";
  }
}

export function actorSub(actor: Actor, apps: AppNames = {}): string | undefined {
  switch (actor.kind) {
    case "user": return onMac ? "This Mac" : "This computer";
    case "agent": return "Acting for you";
    case "external": return "External agent";
    case "app": return "Mini app";
    default: return undefined;
  }
}

export function actorIcon(actor: Actor): string {
  switch (actor.kind) {
    case "user": return "user";
    case "agent": return "agent";
    case "external": return "link";
    case "app": return "box";
    case "system": return "cpu";
  }
}

/** Coarse group used by filters: You, Agent (built-in and external), Apps, Mini. */
export type ActorGroup = "you" | "agent" | "app" | "system";
export function actorGroup(actor: Actor): ActorGroup {
  return actor.kind === "user" ? "you" : actor.kind === "agent" || actor.kind === "external" ? "agent" : actor.kind === "app" ? "app" : "system";
}
