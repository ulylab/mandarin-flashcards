// Keep native vertical scrolling independent of horizontal grading.
export function swipeLimit(width) {
  return Math.max(58, Math.min(112, width * .23));
}

export function release(dx, dy, elapsed, width) {
  const distance = Math.abs(dx);
  if (Math.max(distance, Math.abs(dy)) < 9) return 'tap';
  if (distance <= Math.abs(dy) * 1.3) return 'cancel';
  const flick = distance >= 48 && distance / Math.max(1, elapsed) >= .7;
  if (!flick && distance < swipeLimit(width)) return 'cancel';
  return dx > 0 ? 'know' : 'miss';
}

// A backgrounded WebKit animation may never settle. Motion must never hold
// the review lock indefinitely, especially after the grade was saved.
export async function playMotion(card, frames, duration, easing) {
  let timer, animation;
  try {
    animation = card.animate(frames, {duration, easing});
    await Promise.race([
      animation.finished,
      new Promise(resolve => { timer = setTimeout(resolve, duration + 180); })
    ]);
  } catch {
    // Cancellation or unavailable animation support: finish without motion.
  } finally {
    clearTimeout(timer);
    animation?.cancel();
  }
}

export function bindGestures(card, {enabled, draw, reset, grade, flip}) {
  const doc = card.ownerDocument;
  const win = doc.defaultView;
  let drag = null, suppressClick = false;

  function abort() {
    if (!drag) return;
    drag = null;
    suppressClick = true;
    reset(false);
  }

  // A fresh primary press supersedes any pointer whose end event was lost.
  // Capture phase also covers presses on grading buttons or nested controls.
  win.addEventListener('pointerdown', e => {
    if (e.isPrimary) abort();
  }, true);
  win.addEventListener('blur', abort);
  win.addEventListener('pagehide', abort);
  doc.addEventListener('visibilitychange', abort);

  card.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.button !== 0 || e.target.closest('button')) return;
    suppressClick = true;
    if (!enabled()) return;
    drag = {id:e.pointerId, x:e.clientX, y:e.clientY, t:e.timeStamp, width:card.offsetWidth, moved:false};
    try { card.setPointerCapture(e.pointerId); }
    catch { /* Window listeners still receive releases outside the card. */ }
  });
  win.addEventListener('pointermove', e => {
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 9 && !drag.moved) return;
    drag.moved = true;
    if (Math.abs(dx) <= Math.abs(dy) * 1.3) return reset(false);
    draw(dx, drag.width);
  }, true);

  win.addEventListener('pointerup', e => {
    if (!drag || drag.id !== e.pointerId) return;
    const {x,y,t,width,moved} = drag;
    drag = null;
    const action = release(e.clientX-x, e.clientY-y, e.timeStamp-t, width);
    if (action === 'know' || action === 'miss') return grade(action === 'know');
    reset(moved);
    // iOS can omit click after a captured touch. Handle the tap here once.
    if (!moved && action === 'tap') flip();
  }, true);
  function cancel(e) {
    if (drag?.id === e.pointerId) abort();
  }
  win.addEventListener('pointercancel', cancel, true);
  card.addEventListener('lostpointercapture', e => { if (e.target === card) cancel(e); });
  card.addEventListener('click', e => {
    if (e.target.closest('button')) return;
    if (!suppressClick || e.detail === 0) flip();
    suppressClick = false;
  });
  return abort;
}
