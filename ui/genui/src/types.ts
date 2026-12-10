// The A2UI v1.0 subset Mini speaks (https://a2ui.org/specification/v1.0-a2ui/). Every wire message is
// {"version":"1.0", <one message key>}.

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

/** A property value read from the surface's data model at an RFC 6901 pointer. */
export interface Binding { "@path": string }

/** One entry of the flat component list. Parents name children by id in `child` / `children`. */
export interface ComponentDef { id: string; component: string; [prop: string]: Json }

/** What an actionable component declares. Context values are literals or bindings, resolved when it fires. */
export interface ActionDef { event: { name: string; context?: JsonObject } }

export interface CreateSurface { surfaceId: string; catalogId?: string; components?: ComponentDef[]; dataModel?: JsonObject }
export interface UpdateComponents { surfaceId: string; components: ComponentDef[] }
/** `path` omitted, "" or "/" replaces the whole model; `value: null` deletes the key at `path`. */
export interface UpdateDataModel { surfaceId: string; path?: string; value: Json }
export interface DeleteSurface { surfaceId: string }

export type AgentMessage =
  | { version: "1.0"; createSurface: CreateSurface }
  | { version: "1.0"; updateComponents: UpdateComponents }
  | { version: "1.0"; updateDataModel: UpdateDataModel }
  | { version: "1.0"; deleteSurface: DeleteSurface };

export interface Action { name: string; surfaceId: string; sourceComponentId: string; timestamp: string; context: JsonObject }
export interface ActionMessage { version: "1.0"; action: Action }
