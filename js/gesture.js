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
