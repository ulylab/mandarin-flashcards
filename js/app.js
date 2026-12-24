import {release, swipeLimit} from './gesture.js';
import {state, saveHistory, saveStars, saveSettings, saveReview, exportProgress, importProgress, resetReviewHistory} from './storage.js';
import {nextCard, grade} from './scheduler.js';
import {resolveBanks, bankMemberships, compareBanks} from './banks.js';
import {initReview} from './review.js';
const $ = id => document.getElementById(id);
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
let cards = [], current = null, flipped = false, direction = 'zh', recent = [], session = 0;
let availableBanks = [];
let reviewUI = null;
let activeSpeech;
let selectionCounts = {};
let audioMuted = state.settings.audioMuted === true;
function renderMute() { $('autoAudio').checked = !audioMuted; }
const speechAvailable = typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
function stopAudio() {
  activeSpeech = null;
  $('audioBtn').classList.remove('playing');
  if (speechAvailable) window.speechSynthesis.cancel();
  const button = $('audioBtn');
  if (button) button.setAttribute('aria-label', 'Play Mandarin pronunciation');
}
function playAudio(text = current?.zh, rate = 0.85) {
  if (!text || !speechAvailable) return false;
  const synthesis = window.speechSynthesis;
  stopAudio();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'zh-CN';
  utterance.rate = Math.max(0.5,Math.min(1.2,rate));
  utterance.pitch = 1;
  const voices = synthesis.getVoices();
  const voice = voices.find(v => /^zh[-_]CN$/i.test(v.lang)) || voices.find(v => /^zh/i.test(v.lang));
  if (voice) utterance.voice = voice;
  activeSpeech = utterance;
  utterance.onstart = () => {
    if (activeSpeech === utterance) $('audioBtn').classList.add('playing');
  };
  utterance.onend = utterance.onerror = () => {
    if (activeSpeech === utterance) $('audioBtn').classList.remove('playing');
  };
  synthesis.speak(utterance);
  return true;
}

function selectedBanks() {
  return [...$('bankList').querySelectorAll('input[type="checkbox"]:checked')].map(input => input.value);
}
function updateBankCount() {
  const selected = selectedBanks().length;
  $('bankCount').textContent = selected === availableBanks.length
    ? `All ${selected} question banks selected`
    : `${selected} of ${availableBanks.length} question banks selected`;
}
function setSelectedBanks(selection) {
  const selected = new Set(selection);
  for (const input of $('bankList').querySelectorAll('input[type="checkbox"]'))
    input.checked = selected.has(input.value);
  updateBankCount();
}
function buildBankPicker() {
  const list = $('bankList');
  list.replaceChildren();
  for (const bank of availableBanks) {
    const label = document.createElement('label');
    label.className = 'bank-option';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.value = bank;
    const name = document.createElement('span');
    name.textContent = bank;
    label.append(input, name);
    list.appendChild(label);
  }
}
function options() {
  const selected = selectedBanks();
  return {starredOnly: $('starredOnly').checked,
    topics: selected.length === availableBanks.length ? 'all' : selected,
    direction: $('direction').value, pinyin: $('pinyin').checked,
    examples: $('examples').checked, mix: $('mix').value,
    sentencesEnabled: $('sentencesEnabled').checked};
}
function saveOptions() {state.settings = {...state.settings, ...options(), audioMuted}; saveSettings(); showStorageStatus();}
function restoreOptions() {
  const opts = state.settings;
  audioMuted = opts.audioMuted === true;
  renderMute();
  setSelectedBanks(resolveBanks(opts, availableBanks));
  for (const id of ['direction','mix']) {
    const selected = id === 'mix' && opts[id] === 'balanced' ? 'new' : opts[id];
    if (selected && [...$(id).options].some(o => o.value === selected)) $(id).value = selected;
  }
  $('starredOnly').checked = opts.starredOnly === true;
  $('sentencesEnabled').checked = opts.sentencesEnabled !== false;
  $('pinyin').checked = opts.pinyin !== false;
  $('examples').checked = opts.examples !== false;
}
async function loadVocabulary() {
  const response = await fetch('data/manifest.json', {cache:'no-cache'});
  if (!response.ok) throw new Error(`Manifest unavailable (${response.status})`);
  const manifest = await response.json();
  if (!Array.isArray(manifest.packs) || !manifest.packs.length) throw new Error('No vocabulary packs configured');
  const loaded = await Promise.all(manifest.packs.map(async entry => {
    if (!/^data\/packs\/[a-z0-9-]+\.json$/.test(entry.file)) throw new Error('Invalid pack path');
    const res = await fetch(entry.file);
    if (!res.ok) throw new Error(`Could not load ${entry.file}`);
    const data = await res.json();
    if (!Array.isArray(data.cards)) throw new Error(`Invalid vocabulary pack: ${entry.file}`);
    return data.cards;
  }));
  const seen = new Set();
  const result = [];
  for (const pack of loaded) for (const card of pack) {
    const commonValid = card && (typeof card.id === 'number' || typeof card.id === 'string') &&
      card.zh && card.py && card.en && card.topic;
    const sentenceValid = card?.type === 'sentence' && ['easy','medium','hard'].includes(card.difficulty) &&
      typeof card.sourcePack === 'string' && Array.isArray(card.breakdown) && card.breakdown.length >= 1 &&
      card.breakdown.every(part => part && part.zh && part.py && part.en);
    const testValid = card?.type === 'test' && ['listening', 'reading'].includes(card.section) &&
      typeof card.question === 'string' && card.question.trim() &&
      Array.isArray(card.choices) && card.choices.length === 3 &&
      card.choices.every(choice => typeof choice === 'string' && choice.trim()) &&
      Number.isInteger(card.answer) && card.answer >= 0 && card.answer < card.choices.length &&
      typeof card.explanation === 'string' && card.explanation.trim();
    const wordValid = card?.type !== 'sentence' && card?.type !== 'test' && Array.isArray(card?.examples) &&
      card.examples.length === 2 && card.examples.every(ex => Array.isArray(ex) && ex.length === 3 && ex.every(Boolean));
    if (!commonValid || !(sentenceValid || testValid || wordValid))
      throw new Error(`Malformed card ${card?.id ?? '(missing ID)'} in vocabulary data`);
    const id = String(card.id);
    if (seen.has(id)) throw new Error(`Duplicate card ID: ${id}`);
    seen.add(id);
    result.push(card);
  }
  return result;
}
function showStorageStatus(message = '') { $('storageStatus').textContent = message || state.error || ''; }
function renderHistory() {
  const reviews = state.reviews;
  const practiced = Object.keys(state.history).filter(id => cards.some(c => String(c.id) === id)).length;
  const correct = reviews.filter(r => r.correct).length;

  $('stats').textContent = `${practiced} of ${cards.length} cards practiced · ${reviews.length} saved reviews`;
  $('historyDetails').textContent = reviews.length ? `${Math.round(correct / reviews.length * 100)}% correct across recorded reviews` : 'Your review history will appear here.';
  const list = $('recentReviews'); list.replaceChildren();
  for (const event of reviews.slice(-8).reverse()) {
    const c = cards.find(card => String(card.id) === event.id);
    const li = document.createElement('li');
    li.textContent = `${event.correct ? '✓' : '×'} ${c?.zh || `Card ${event.id}`} · ${new Date(event.at).toLocaleDateString()}`;
    list.appendChild(li);
  }
  showStorageStatus();
}
function pick() {
  stopAudio();
  const result = nextCard(cards, state.history, state.stars, options(), recent, Date.now(), Math.random, selectionCounts);
  selectionCounts = result.counts;
  current = result.card;
  recent = result.recent;
  direction = ['sentence','test'].includes(current?.type) ? 'zh' : ($('direction').value === 'mix' ? (Math.random() < 0.5 ? 'zh' : 'en') : $('direction').value);
  flipped = false;
  if (current) session++;
  render();
  if (current && !audioMuted && !$('flashcardsView').hidden && direction !== 'en' && !(current.type === 'test' && current.section === 'reading')) playAudio(current.zh);
}
function render() {
  const c = current;
  const practiced = cards.reduce((n, item) => n + Number(!!state.history[item.id]), 0);
  $('coverage').max = Math.max(1, cards.length);
  $('coverage').value = practiced;
  $('coverage').title = practiced + ' of ' + cards.length + ' cards practiced';
  $('content').parentElement.scrollTop = 0;
  $('card').setAttribute('aria-label', flipped ? 'Show front' : 'Reveal answer');
  $('card').dataset.size = c?.zh?.length === 1 ? 'single' : c?.zh?.length <= 3 ? 'short' : 'long';
  $('flashcardsView').classList.toggle('experienced', state.reviews.length >= 3);
  $('total').textContent = cards.length + ' cards';
  $('card').classList.remove('sentence-card','sentence-easy','sentence-medium','sentence-hard','test-card','is-flipped');
  $('difficultyBadge').hidden = !c || !['sentence','test'].includes(c.type);
  $('seenBadge').hidden = !c || flipped;
  $('starCount').textContent = Object.values(state.stars).filter(Boolean).length + ' saved';
  $('star').hidden = !c;
  $('audioBtn').hidden = !c || flipped || direction === 'en';
  $('audioBtn').disabled = !speechAvailable;
  $('miss').disabled = !c; $('know').disabled = !c;
  if (!c) {
    $('topicLabel').textContent = '';
    $('difficultyBadge').textContent = '';
    $('content').innerHTML = '<div class="empty">No cards in this selection.<br><small>Change your filters in Settings.</small></div>';
    $('tip').textContent = '';
    $('progressText').textContent = 'No matching cards';
    $('reviewNote').textContent = 'Select question banks or adjust your filters';
    return;
  }
  $('star').textContent = state.stars[c.id] ? '★' : '☆';
  $('star').classList.toggle('active', Boolean(state.stars[c.id]));
  $('star').setAttribute('aria-pressed', state.stars[c.id] ? 'true' : 'false');
  $('star').setAttribute('aria-label', state.stars[c.id] ? 'Remove star' : 'Star this card');
  const isSentence = c.type === 'sentence';
  const isTest = c.type === 'test';
  $('topicLabel').textContent = isSentence ? (c.topic.startsWith('HSK 1 · Chapter ') ? c.topic.toUpperCase() : 'SENTENCE · ' + c.sourcePack.replace('extended-hsk1-', 'HSK 1 · ').replace('foundation-', 'Foundation · ')) : c.topic;
  if (isTest) {
    $('card').classList.add('test-card');
    $('difficultyBadge').textContent = c.section.toUpperCase();
  }
  if (isSentence) {
    $('card').classList.add('sentence-card', 'sentence-' + c.difficulty);
    $('difficultyBadge').textContent = c.difficulty.toUpperCase();
  }
  if (flipped) $('card').classList.add('is-flipped');
  $('tip').textContent = flipped ? 'Tap to see front' : 'Tap to reveal';
  $('progressText').textContent = `Card ${session} · ${practiced} practiced`;
  const h = state.history[c.id];
  const previousReviews = Math.max(0, Number(h?.seen) || 0);
  $('seenBadge').textContent = previousReviews ? `#${previousReviews + 1}` : 'New';
  $('seenBadge').setAttribute('aria-label', previousReviews ? `Card appearance ${previousReviews + 1}` : 'New card, first appearance');
  $('reviewNote').textContent = h ? (h.last === 'miss' ? 'Review again' : 'Previously correct') : (isSentence ? 'New sentence' : isTest ? 'New question' : 'New vocabulary');
  const wordClass = c.zh.length > 4 ? 'word phrase' : 'word';
  if (isTest) {
    const answers = c.choices.map((choice, i) =>
      `<div class="test-option${flipped && i === c.answer ? ' correct' : ''}"><strong>${'ABC'[i]}.</strong> ${escapeHTML(choice)}</div>`).join('');
    if (!flipped) {
      const front = c.section === 'listening'
        ? '<div class="test-instruction">Listen to the audio. The Chinese text stays hidden until you flip.</div>'
        : `<div class="test-zh" lang="zh-Hans">${escapeHTML(c.zh)}</div>${$('pinyin').checked ? `<div class="test-py">${escapeHTML(c.py)}</div>` : ''}`;
      $('content').innerHTML = `${front}<div class="test-question">${escapeHTML(c.question)}</div><div class="test-options">${answers}</div>`;
    } else {
      $('content').innerHTML = `<div class="test-solution">CORRECT ANSWER · ${'ABC'[c.answer]}</div><div class="test-options">${answers}</div><div class="test-explanation">${escapeHTML(c.explanation)}</div><div class="test-zh" lang="zh-Hans">${escapeHTML(c.zh)}</div><div class="test-py">${escapeHTML(c.py)}</div><div class="test-translation">${escapeHTML(c.en)}</div>`;
    }
    return;
  }
  if (isSentence) {
    if (!flipped) {
      $('content').innerHTML = `<div class="sentence-zh" lang="zh-Hans">${escapeHTML(c.zh)}</div>${$('pinyin').checked ? `<div class="sentence-py">${escapeHTML(c.py)}</div>` : ''}`;
    } else {
      const parts = c.breakdown.map((piece,i) => `<div class="breakdown-row"><span class="breakdown-num">${i+1}</span><div class="breakdown-zh" lang="zh-Hans">${escapeHTML(piece.zh)}</div><div class="breakdown-py">${escapeHTML(piece.py)}</div><div class="breakdown-en">${escapeHTML(piece.en)}</div></div>`).join('');
      $('content').innerHTML = `<div class="sentence-answer-label">TRANSLATION</div><div class="sentence-translation">${escapeHTML(c.en)}</div><div class="sentence-answer-zh" lang="zh-Hans">${escapeHTML(c.zh)}</div><div class="sentence-answer-py">${escapeHTML(c.py)}</div><div class="sentence-answer-label breakdown-title">WORD-BY-WORD</div><div class="breakdown" aria-label="Word by word meaning">${parts}</div>`;
    }
    return;
  }
  if (!flipped) {
    $('content').innerHTML = direction === 'zh'
      ? `<div class="${wordClass}" lang="zh-Hans">${escapeHTML(c.zh)}</div>${$('pinyin').checked ? `<div class="roman">${escapeHTML(c.py)}</div>` : ''}`
      : `<div class="meaning">${escapeHTML(c.en)}</div>`;
  } else {
    const primary = direction === 'zh'
      ? `<div class="meaning">${escapeHTML(c.en)}</div><div class="answer-zh" lang="zh-Hans">${escapeHTML(c.zh)}</div>`
      : `<div class="answer-zh" lang="zh-Hans">${escapeHTML(c.zh)}</div><div class="meaning">${escapeHTML(c.en)}</div>`;
    const examples = $('examples').checked
      ? `<div class="examples">${c.examples.map((ex,i) => `<div class="example"><div class="example-label">EXAMPLE ${i + 1}</div><div class="cn" lang="zh-Hans">${escapeHTML(ex[0])}</div><div class="py">${escapeHTML(ex[1])}</div><div class="en">${escapeHTML(ex[2])}</div><button class="example-play" type="button" data-example="${i}" aria-label="Play example ${i+1} in Mandarin">▶ Listen</button></div>`).join('')}</div>` : '';
    $('content').innerHTML = `${primary}<div class="answer-py">${escapeHTML(c.py)}</div>${examples}`;
  }
}
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let busy = false;
let drag = null;

async function animateCard(frames, duration, easing = 'ease-out') {
  const card = $('card');
  if (reduced() || !card.animate) return;
  const animation = card.animate(frames, {duration, easing});
  await animation.finished.catch(() => {});
}

async function flip() {
  if (!current || busy || drag) return;
  busy = true;
  stopAudio();
  const before = current;
  const angle = flipped ? -1 : 1;
  try {
    await animateCard([{transform:'none'}, {transform:`perspective(1200px) rotateY(${angle*88}deg)`}], 130, 'ease-in');
    if (before !== current) return;
    flipped = !flipped;
    render();
    await animateCard([{transform:`perspective(1200px) rotateY(${-angle*88}deg)`}, {transform:'none'}], 150);
  } finally { busy = false; }
}

function feedback(dx, strength) {
  const badge = $('verdict');
  badge.textContent = dx > 0 ? 'Got it' : 'Study again';
  badge.classList.toggle('known', dx > 0);
  badge.style.opacity = strength;
  $('card').parentElement.style.setProperty('--pull', strength);
}

function clearDrag() {
  $('card').style.transform = '';
  $('verdict').style.opacity = 0;
  $('card').parentElement.style.removeProperty('--pull');
}

async function rate(correct) {
  if (!current || busy || drag) return;
  busy = true;
  const card = $('card');
  const before = current;
  const id = String(current.id);
  const sign = correct ? 1 : -1;
  try {
    stopAudio();
    // Persist immediately, even if the tab closes during the exit.
    state.history[id] = grade(state.history[id], correct);
    saveHistory(); saveReview(id, correct, state.history[id].due);
    feedback(sign, 1);
    await animateCard([
      {transform:card.style.transform || 'none', opacity:1},
      {transform:`translateX(${sign * (innerWidth + card.offsetWidth) / 2}px) rotate(${sign*12}deg)`, opacity:0}
    ], 190, 'ease-in');
    clearDrag();
    if (current !== before) return;
    pick();
    await animateCard([{transform:'scale(.96)', opacity:.6}, {transform:'none', opacity:1}], 160);
  } finally { clearDrag(); busy = false; }
}

function wireCard(card) {
  let suppressClick = false;
  card.addEventListener('click', e => {
    if (e.target.closest('button')) return;
    if (!suppressClick || e.detail === 0) flip();
    suppressClick = false;
  });
  card.addEventListener('pointerdown', e => {
    if (busy || drag || !current || !e.isPrimary || e.button !== 0 || e.target.closest('button')) return;
    suppressClick = false;
    drag = {id:e.pointerId, x:e.clientX, y:e.clientY, t:e.timeStamp, width:card.offsetWidth, moved:false};
    card.setPointerCapture(e.pointerId);
  });
  card.addEventListener('pointermove', e => {
    if (drag?.id !== e.pointerId) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 9 && !drag.moved) return;
    drag.moved = true;
    if (Math.abs(dx) <= Math.abs(dy) * 1.3) return clearDrag();
    feedback(dx, Math.min(1, Math.abs(dx) / swipeLimit(drag.width)));
    if (!reduced()) card.style.transform = `translateX(${dx}px) rotate(${Math.max(-10, Math.min(10, dx / drag.width * 22))}deg)`;
  });
  function finish(e) {
    if (drag?.id !== e.pointerId) return;
    const action = e.type === 'pointerup'
      ? release(e.clientX-drag.x, e.clientY-drag.y, e.timeStamp-drag.t, drag.width)
      : 'cancel';
    suppressClick = drag.moved || action !== 'tap';
    drag = null;
    if (action === 'know' || action === 'miss') return rate(action === 'know');
    const transform = card.style.transform;
    clearDrag();
    if (transform) animateCard([{transform}, {transform:'none'}], 210, 'cubic-bezier(.2,.9,.3,1.15)');
  }
  for (const name of ['pointerup','pointercancel','lostpointercapture']) card.addEventListener(name, finish);
}
function wireEvents() {
  $('autoAudio').addEventListener('change', () => { audioMuted = !$('autoAudio').checked; saveOptions(); if (audioMuted) stopAudio(); else if (current && !flipped && !$('flashcardsView').hidden && direction !== 'en') playAudio(current.zh); });
  $('content').addEventListener('pointerdown', e => { if(e.target.closest('.example-play')) e.stopPropagation(); });
  $('content').addEventListener('pointerup', e => { if(e.target.closest('.example-play')) e.stopPropagation(); });
  $('content').addEventListener('click', e => { const btn=e.target.closest('.example-play'); if(!btn)return; e.preventDefault();e.stopPropagation(); const example=current?.examples?.[Number(btn.dataset.example)]; if(example) playAudio(example[0]); });
  $('audioBtn').addEventListener('pointerdown', e => e.stopPropagation());
  $('audioBtn').addEventListener('pointerup', e => e.stopPropagation());
  $('audioBtn').addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); playAudio(); });
  const banksChanged = () => {
    updateBankCount(); saveOptions(); recent=[]; selectionCounts={}; pick();
  };
  $('bankList').addEventListener('change', banksChanged);
  $('banksAll').onclick = () => {setSelectedBanks(availableBanks); banksChanged();};
  $('banksNone').onclick = () => {setSelectedBanks([]); banksChanged();};
  for (const id of ['starredOnly','direction','pinyin','examples','mix','sentencesEnabled']) {
    $(id).addEventListener('change', () => {
      saveOptions();
      if (['starredOnly','direction','mix','sentencesEnabled'].includes(id)) {
        if (['starredOnly','mix','sentencesEnabled'].includes(id)) {recent=[]; selectionCounts={};}
        pick();
      } else render();
    });
  }
  $('settingsBtn').onclick = () => {$('overlay').classList.add('open'); renderHistory();};
  $('close').onclick = () => $('overlay').classList.remove('open');
  $('overlay').onclick = e => {if(e.target === $('overlay')) $('overlay').classList.remove('open');};
  $('reset').onclick = () => {
    if (confirm('Reset all reviews and learning history on this device? Starred cards will be kept.')) {
      resetReviewHistory(); recent=[]; selectionCounts={}; session=0; pick();
    }
  };
  $('star').addEventListener('pointerdown', e => e.stopPropagation());
  $('star').addEventListener('pointerup', e => e.stopPropagation());
  $('star').onclick = e => {
    e.stopPropagation(); if (!current || busy) return;
    const id=String(current.id); state.stars[id]=!state.stars[id];saveStars();
    if ($('starredOnly').checked && !state.stars[id]) pick();
    else {
      $('star').textContent = state.stars[id] ? '★' : '☆';
      $('star').classList.toggle('active', state.stars[id]);
      $('star').setAttribute('aria-pressed', String(state.stars[id]));
      $('star').setAttribute('aria-label', state.stars[id] ? 'Remove star' : 'Star this card');
      $('starCount').textContent = Object.values(state.stars).filter(Boolean).length + ' saved';
    }
  };
  $('miss').onclick = () => rate(false);
  $('know').onclick = () => rate(true);
  const card = $('card');
  wireCard(card);
  document.addEventListener('keydown',e=>{
    if ($('flashcardsView').hidden) return;
    if (e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
    if ($('overlay').classList.contains('open')) {if(e.key==='Escape') $('overlay').classList.remove('open');return;}
    if(e.key==='ArrowLeft'){e.preventDefault();rate(false);}
    else if(e.key==='ArrowRight'){e.preventDefault();rate(true);}
    else if((e.code==='Space'||e.key==='Enter')&&(e.target===card||e.target===document.body)){e.preventDefault();flip();}
  });
  $('export').onclick = () => {
    const data = JSON.stringify(exportProgress(), null, 2);
    const url = URL.createObjectURL(new Blob([data],{type:'application/json'}));
    const a = document.createElement('a');a.href=url;a.download=`mandarin-progress-${new Date().toISOString().slice(0,10)}.json`;
    document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);
    showStorageStatus('Backup file created. Keep it somewhere safe.');
  };
  $('import').onclick = () => $('importFile').click();
  $('importFile').onchange = async e => {
    const file=e.target.files?.[0];if(!file)return;
    try {
      const data=JSON.parse(await file.text());
      if(!confirm('Replace the progress and stars on this device with the imported backup?'))return;
      importProgress(data);
      restoreOptions();recent=[];selectionCounts={};pick();reviewUI?.refresh();showStorageStatus('Progress imported.');
    } catch (err) {showStorageStatus(err.message || 'Unable to import this backup.');}
    finally {e.target.value='';}
  };
}
async function start() {
  reviewUI = initReview({getCards: () => cards, playAudio, stopAudio, canPlayAudio: speechAvailable});
  wireEvents();
  try {
    cards = await loadVocabulary();
    availableBanks = [...new Set(cards.flatMap(bankMemberships))].sort(compareBanks);
    buildBankPicker();
    restoreOptions(); pick(); reviewUI.refresh();
    if ('serviceWorker' in navigator && location.protocol === 'https:')
      navigator.serviceWorker.register('sw.js').catch(()=>{});
  } catch (err) {
    $('progressText').textContent='Could not load vocabulary';
    $('content').innerHTML=`<div class="empty">${escapeHTML(err.message || 'Loading failed')}<br><small>Check your internet connection and refresh.</small></div>`;
    $('tip').textContent='';
    showStorageStatus('Vocabulary files are required for this version.');
  }
}
start();
