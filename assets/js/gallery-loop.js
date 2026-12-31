// A page owns one frame request. Re-evaluate the destination when the frame fires.
/**
 * @param {{preview: (time: number) => boolean | void, stage: (time: number) => boolean | void,
 *   inViewer: () => boolean, hasPreview: () => boolean, reduced: () => boolean,
 *   hidden: () => boolean}} view
 * @param {Pick<Window, "requestAnimationFrame" | "cancelAnimationFrame">} clock
 */
export function createGalleryLoop(view, clock = window) {
  /** @type {number | null} */
  let pending = null;
  let suspended = false;

  function stop() {
    if (pending !== null) clock.cancelAnimationFrame(pending);
    pending = null;
  }

  function runnable() {
    return (
      !suspended && !view.hidden() && (view.inViewer() || view.hasPreview())
    );
  }

  function refresh() {
    if (!runnable()) return stop();
    if (pending === null) pending = clock.requestAnimationFrame(tick);
  }

  /** @param {number} now */
  function tick(now) {
    pending = null;
    if (!runnable()) return;
    // A static fallback paints once. Events can still request a fresh frame.
    const animate = view.inViewer() ? view.stage(now) : view.preview(now);
    // Reduced motion keeps thumbnails static. Opening a scene is explicit playback.
    if (animate !== false && (view.inViewer() || !view.reduced())) refresh();
  }

  function suspend() {
    suspended = true;
    stop();
  }

  function resume() {
    suspended = false;
    refresh();
  }

  return { refresh, stop, suspend, resume };
}
