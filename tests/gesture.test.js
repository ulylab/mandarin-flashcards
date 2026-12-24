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

import {bindGestures, playMotion} from '../js/gesture.js';

function setup() {
  const win = new EventTarget(), doc = new EventTarget(), card = new EventTarget();
  doc.defaultView = win;
  Object.assign(card, {ownerDocument:doc, offsetWidth:360, closest:()=>null,
    setPointerCapture(){throw Error('capture unavailable');}});
  const results = [];
  bindGestures(card, {
    enabled:()=>true, draw:()=>results.push('draw'), reset:()=>results.push('reset'),
    flip:()=>results.push('flip'), grade:correct=>results.push(correct?'know':'miss')
  });
  function send(target, name, x=0, pointerId=1) {
    target.dispatchEvent(Object.assign(new Event(name), {
      pointerId, isPrimary:true, button:0, clientX:x, clientY:0, detail:1
    }));
  }
  function down(id=1) {
    send(win,'pointerdown',0,id);
    send(card,'pointerdown',0,id);
  }
  return {win,doc,card,results,send,down};
}

test('a missing release cannot block the next tap, even without capture or click', () => {
  const {win,card,results,send,down} = setup();
  down(); send(win,'pointermove',-120);
  down(2); send(win,'pointerup',-120); send(win,'pointerup',0,2);
  assert.deepEqual(results,['draw','reset','reset','flip']);
  send(card,'click');
  assert.equal(results.filter(r=>r==='flip').length,1);
});

test('interruptions discard the drag and allow the next swipe exactly once', () => {
  for (const name of ['pointercancel','lostpointercapture','blur','pagehide','visibilitychange']) {
    const {win,doc,card,results,send,down} = setup();
    down(); send(win,'pointermove',-100);
    send(name==='visibilitychange'?doc:name==='lostpointercapture'?card:win,name);
    send(win,'pointerup',-100);
    down(); send(win,'pointerup',120); send(card,'click');
    assert.deepEqual(results,['draw','reset','know'],name);
  }
});

test('dragging out and back neither grades nor reveals', () => {
  const {win,card,results,send,down} = setup();
  down(); send(win,'pointermove',-130); send(win,'pointermove',20);
  send(win,'pointerup',2); send(card,'click');
  assert.deepEqual(results,['draw','draw','reset']);
});

test('an unfinished animation releases the card', {timeout:1500}, async () => {
  let cancelled = false;
  await playMotion({animate:()=>({finished:new Promise(()=>{}),cancel(){cancelled=true;}})}, [], 1);
  assert.equal(cancelled,true);
});
