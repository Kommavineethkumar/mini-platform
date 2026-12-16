// The frame layer's "place every frame now", held apart from the layer's component so a caller that only needs to ask
// for a placement (a grip drag, the sidebar's width) does not import the layer itself. The mounted layer sets the
// placer (frame/layer/FrameLayer.tsx) and clears it when it goes; with no layer mounted the call does nothing.
let placer: (force?: boolean) => void = () => {};

/** Set by the mounted frame layer; `null` when it unmounts. */
export function setFramePlacer(place: ((force?: boolean) => void) | null): void { placer = place ?? (() => {}); }

/**
 * Place every frame now, in this task, instead of on the next animation frame. A grip drag writes the grid's tracks and
 * calls this right after, so the iframes move in the same frame as the panes around them (no one-frame lag).
 */
export function syncFrameLayerNow(force?: boolean): void { placer(force); }

let follower: (ms: number) => void = () => {};

/** Set by the mounted frame layer; `null` when it unmounts. */
export function setFrameFollower(follow: ((ms: number) => void) | null): void { follower = follow ?? (() => {}); }

/**
 * Keep placing the frames on every animation frame for `ms` from now (0: once, on the next frame). A pane that settles
 * into place (frame/paneSettle.ts) asks for the length of its flight, so its frame follows it all the way.
 */
export function followFrameLayer(ms: number): void { follower(ms); }
