import test from 'node:test';
import assert from 'node:assert/strict';
import {release, swipeLimit} from '../js/gesture.js';

test('taps allow jitter but short drags never flip', () => {
  assert.equal(release(4, 5, 100, 340), 'tap');
  assert.equal(release(40, 0, 30, 340), 'cancel');
  assert.equal(release(-50, 0, 400, 340), 'cancel');
});
test('scrolling and diagonals never grade', () => {
  assert.equal(release(30, -200, 100, 340), 'cancel');
  assert.equal(release(-100, 90, 70, 340), 'cancel');
});
test('width-aware swipes and quick flicks grade in the correct direction', () => {
  assert.equal(swipeLimit(200), 58);
  assert.equal(swipeLimit(800), 112);
  assert.equal(release(-80, 5, 320, 340), 'miss');
  assert.equal(release(80, 5, 320, 600), 'cancel');
  assert.equal(release(60, 5, 75, 600), 'know');
});
