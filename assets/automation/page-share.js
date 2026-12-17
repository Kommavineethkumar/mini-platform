/*
 * Mini page share tracker  (host Chromium engine, `webview.event` kind `sharing`)
 * =====================================================================================================
 * Runs in the PAGE world, at document start, in every frame: `engines/chromium/media.rs` inlines this file into its
 * document hook and calls it as `(this file)(window, send)`, where `send({sharing: bool})` reports over the hook's
 * secret binding. It is one function expression so the host can inline it and node can test it with fakes.
 *
 * It watches the lifetime of the video tracks that `getDisplayMedia` hands out, and nothing else: a refused
 * request or a cancelled picker rejects, so nothing is watched and nothing is reported. The wrapper returns the same
 * promise outcome (same stream, same rejection) and adds no await before the call, so the user gesture and the
 * permission ask behave as without it. Nothing is exposed on the window.
 *
 * A share can end three ways that need care: the person presses "Stop sharing" (an `ended` event), a script calls
 * `track.stop()` (the platform fires no event for that, so `stop` is wrapped), and a clone keeps capturing after
 * the original stops (so `clone` is wrapped on tracks and on streams). A one second check covers a missed event, and
 * runs only while a track is tracked.
 */
(g, send) => {
  const MD = g.MediaDevices && g.MediaDevices.prototype;
  const real = MD && MD.getDisplayMedia;
  if (typeof real !== 'function') return;
  const MST = g.MediaStreamTrack && g.MediaStreamTrack.prototype;
  const MS = g.MediaStream && g.MediaStream.prototype;
  const setTimer = g.setInterval;
  const clearTimer = g.clearInterval;
  const tracks = new Set();
  let last = false;
  let timer = 0;

  const recompute = () => {
    for (const t of [...tracks]) if (t.readyState !== 'live') tracks.delete(t);
    const live = tracks.size > 0;
    if (live !== last) {
      last = live;
      try { send({ sharing: live }); } catch (e) { /* the page closed the binding: never throw into page code */ }
    }
    if (live && !timer) timer = setTimer.call(g, recompute, 1000);
    else if (!live && timer) { clearTimer.call(g, timer); timer = 0; }
  };
  const add = (t) => {
    if (tracks.has(t)) return;
    tracks.add(t);
    try { t.addEventListener('ended', recompute); } catch (e) { /* the one second check still sees it end */ }
  };
  const watch = (stream) => {
    try {
      for (const t of stream.getVideoTracks()) add(t);
    } catch (e) { /* not a stream: nothing to watch */ }
    recompute();
  };

  MD.getDisplayMedia = function getDisplayMedia() {
    const out = real.apply(this, arguments);
    return out && typeof out.then === 'function' ? out.then((stream) => { watch(stream); return stream; }) : out;
  };

  if (MST && typeof MST.stop === 'function') {
    const stop = MST.stop;
    MST.stop = function () {
      try { return stop.apply(this, arguments); } finally { recompute(); }
    };
  }
  if (MST && typeof MST.clone === 'function') {
    const clone = MST.clone;
    MST.clone = function () {
      const copy = clone.apply(this, arguments);
      if (tracks.has(this)) add(copy);
      return copy;
    };
  }
  if (MS && typeof MS.clone === 'function') {
    const clone = MS.clone;
    MS.clone = function () {
      const copy = clone.apply(this, arguments);
      try {
        const sharing = this.getVideoTracks().some((t) => tracks.has(t));
        if (sharing) watch(copy);
      } catch (e) { /* not a stream */ }
      return copy;
    };
  }
}
