// Scope activation to editable content; empty canvas and other navigation modes keep their current view.
export function shouldShowSlidesForClick(mode, sidebarOpen, event) {
  return mode === 'files' && sidebarOpen && event.button === 0 && event.isPrimary !== false &&
    Boolean(event.target?.closest?.('.slide-title-input, .slide-heading h1, article[data-block-id]'));
}

export function isSameCanvasPress(press, event) {
  return Boolean(press && press.pointerId === event.pointerId &&
    Math.hypot(event.clientX-press.clientX,event.clientY-press.clientY) <= 6);
}
