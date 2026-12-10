import { preferences, roomSession } from './browser-storage.js';
import { buildTilePyramid, progressiveMap } from './map-images.js';
import { mountRoundMap } from './round-map.js';
import { playSound, soundEnabled, toggleSound, unlockSound } from './sound.js';

const icons = {
  crosshair: '<circle cx="12" cy="12" r="7"/><path d="M12 2v5m0 10v5M2 12h5m10 0h5"/><circle cx="12" cy="12" r="1"/>',
  gamepad: '<path d="M6 7h12a4 4 0 0 1 4 4l1 5a2 2 0 0 1-3 2l-4-3H8l-4 3a2 2 0 0 1-3-2l1-5a4 4 0 0 1 4-4Z"/><path d="M7 9v5m-2-2.5h4m7-1.5h.01m3 3h.01"/>',
  chart: '<path d="M4 4v16h16M8 16v-3m5 3V9m5 7V5"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
  pin: '<path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  users: '<circle cx="9" cy="7" r="3"/><path d="M3 20v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3m2-16a3 3 0 0 1 0 6m4 10v-3a4 4 0 0 0-3-4"/>',
  swords: '<path d="m3 3 5 1 12 12-4 4L4 8 3 3Zm18 0-5 1-4 4m-4 4-4 4 4 4 4-4M14 22l8-8M2 14l8 8"/>',
  globe: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  map: '<path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3V6Zm6-3v15m6-12v15"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  expand: '<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>',
  collapse: '<path d="M3 8h5V3m8 0v5h5M8 21v-5H3m13 5v-5h5"/>',
  sound: '<path d="M4 9h4l5-4v14l-5-4H4zM16 9a4 4 0 0 1 0 6m2-8a7 7 0 0 1 0 10"/>',
  mute: '<path d="M4 9h4l5-4v14l-5-4H4zM16 10l5 5m0-5-5 5"/>',
  trophy: '<path d="M8 21h8m-4-4v4M7 4h10v7a5 5 0 0 1-10 0V4ZM7 6H3v2a4 4 0 0 0 4 4m10-6h4v2a4 4 0 0 1-4 4"/>'
};
const svg = name => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + icons[name] + '</svg>';
document.querySelectorAll('[data-icon]').forEach(node => { node.innerHTML = svg(node.dataset.icon); });
const app = document.querySelector('#app');
const modes = { '1v1': ['Duell', '2 Spieler', 'swords'], '2v2': ['Team-Duell', '4 Spieler', 'users'], free4all: ['Free-for-all', '1–20 Spieler', 'globe'] };
const safe = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
const number = value => Number(value).toLocaleString('de-DE');
let selected = '1v1';
let room;
let guess;
let homeMapSource;
let homeMap;
let lobbyGallery;
let actionPending = false;
let generation = 0;
let stored;
let roundMap;
let adminMap;
let roundImages;
let mapExpanded = false;
let lastSecond;
let serverOffset = 0;
const serverTime = () => Date.now() + serverOffset;
const livePhase = phase => ['preparing', 'countdown', 'playing'].includes(phase);
const roundIsOpen = () => Boolean(room.startsAt && serverTime() >= room.startsAt && serverTime() < room.deadline);
const soundButton = document.querySelector('#sound-toggle');
function updateSoundButton() {
  soundButton.innerHTML = svg(soundEnabled() ? 'sound' : 'mute');
  soundButton.setAttribute('aria-pressed', soundEnabled());
  soundButton.title = soundEnabled() ? 'Ton ausschalten' : 'Ton einschalten';
}
soundButton.onclick = () => { toggleSound(); updateSoundButton(); };
document.addEventListener('pointerdown', unlockSound);
document.addEventListener('keydown', unlockSound);
updateSoundButton();
try { stored = JSON.parse(roomSession.getItem('astroRoom')); } catch {}
const locationPath = window.location.pathname;
const embedded = window.self !== window.top;
if (embedded) document.querySelector('#nav-admin').remove();

async function api(path, data) {
  const sentAt = Date.now();
  const options = path.startsWith('admin/') ? {} : { credentials: 'omit' };
  if (data !== undefined) Object.assign(options, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
  });
  const response = await fetch('/api/' + path, options);
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  if (typeof result.serverNow === 'number') serverOffset = result.serverNow - (sentAt + Date.now()) / 2;
  return result;
}
const errorAt = (target, error) => {
  const node = document.querySelector(target);
  if (node) node.textContent = error?.message || '';
};
const markerAt = (p, cls, label = '') => '<span title="' + safe(label) + '" class="marker ' + cls + '" style="left:' + p.x * 100 + '%;top:' + p.y * 100 + '%">' + svg('pin') + '</span>';

function interactiveMap(id, markers) {
  return `<div class="interactive-map">
    <div id="${id}" class="map-viewport" tabindex="0" role="region" aria-label="Interaktive Karte. Mit Pfeiltasten verschieben, mit Plus und Minus zoomen, mit Enter einen Pin setzen.">
      <div class="round-map-surface"><img alt="Karte des Spielgebiets" draggable="false"><div class="map-tiles" aria-hidden="true"></div>${markers}</div>
    </div>
    <div class="map-controls">
      <button type="button" data-map-zoom="in" aria-label="Hineinzoomen">${svg('plus')}</button>
      <button type="button" data-map-zoom="out" aria-label="Herauszoomen">${svg('minus')}</button>
    </div>
  </div>`;
}
function bindMap(id, onPoint, source) {
  const viewport = app.querySelector('#' + id);
  const controls = viewport.parentElement;
  const image = progressiveMap(viewport.querySelector('img'), { ...source, onError: error => errorAt('#error', error) });
  const controller = mountRoundMap(viewport, onPoint, image.detail);
  controls.querySelector('[data-map-zoom="in"]').onclick = () => controller.zoom(1.5);
  controls.querySelector('[data-map-zoom="out"]').onclick = () => controller.zoom(1 / 1.5);
  return { centerOn: controller.centerOn, destroy() { controller.destroy(); image.destroy(); } };
}

function mountHomeMap() {
  const viewport = app.querySelector('.landing-map');
  if (!viewport || !homeMapSource?.map) return;
  const image = viewport.querySelector('#home-map');
  const surface = image.parentElement;
  const controller = progressiveMap(image, {
    path: homeMapSource.map, sizes: homeMapSource.mapSizes, tileLevels: homeMapSource.tileLevels,
    onError: () => { viewport.hidden = true; }
  });
  const positionMap = () => {
    if (!image.naturalWidth) return;
    const viewportWidth = viewport.clientWidth;
    const viewportHeight = viewport.clientHeight;
    if (!viewportWidth || !viewportHeight) return;
    const scale = Math.max(viewportWidth / image.naturalWidth, viewportHeight / image.naturalHeight);
    const width = image.naturalWidth * scale;
    const height = image.naturalHeight * scale;
    const x = (viewportWidth - width) / 2;
    const y = (viewportHeight - height) * .55;
    surface.style.width = width + 'px';
    surface.style.height = height + 'px';
    surface.style.transform = `translate(${x}px, ${y}px)`;
    controller.detail({ x, y, width, height, viewportWidth, viewportHeight });
  };
  image.addEventListener('load', positionMap);
  const observer = new ResizeObserver(positionMap);
  observer.observe(viewport);
  homeMap = { destroy() { observer.disconnect(); controller.destroy(); } };
}

function home() {
  document.querySelector('#room-settings-dialog')?.close();
  clearRound();
  clearLobbyGallery();
  pagerObserver.disconnect();
  listPages.clear();
  homeMap?.destroy();
  homeMap = null;
  app.classList.add('home-page');
  app.innerHTML = `
    <section class="landing" aria-labelledby="landing-title">
      <div class="landing-map" aria-hidden="true"><div class="round-map-surface"><img id="home-map" alt=""><div class="map-tiles"></div></div></div>
      <div class="landing-content">
        <div class="landing-intro">
          <div class="eyebrow">${svg('crosshair')} GEO CHALLENGE</div>
          <h1 id="landing-title">Wo bist du in <em>Los Santos?</em></h1>
          <p>Erkenne den Ort, setze deinen Pin und zeig deiner Crew, wer die Karte am besten kennt.</p>
        </div>
        <section class="landing-lobby panel" aria-labelledby="landing-lobby-title">
          <div class="landing-lobby-title"><div class="square">${svg('users')}</div><h2 id="landing-lobby-title">Multiplayer</h2></div>
          <button class="primary landing-action wide" id="open-create">${svg('plus')} Lobby erstellen ${svg('arrow')}</button>
          <div class="divider"></div>
          <form id="open-join">
            <label for="code">Raumcode</label>
            <div class="join">
              <input id="code" maxlength="4" minlength="4" pattern="[A-Za-z0-9]{4}" placeholder="ABCD" required>
              <button class="secondary" type="submit">Beitreten ${svg('arrow')}</button>
            </div>
          </form>
          <p class="error" id="error" role="status"></p>
        </section>
      </div>
    </section>
    <dialog class="lobby-dialog panel" aria-labelledby="dialog-title">
      <form class="lobby-panel" id="lobby-settings">
        <div class="dialog-head"><h2 id="dialog-title">Lobby erstellen</h2><button class="icon-button" id="close-settings" type="button" aria-label="Schließen">${svg('close')}</button></div>
        <label for="name">Spielername</label>
        <input id="name" maxlength="24" autocomplete="nickname" placeholder="Dein Name im Spiel" value="${safe(preferences.getItem('astroName') || '')}">
        <div id="mode-settings">
          <div class="field-label">Spielmodus</div>
          <div class="mode-list">${Object.entries(modes).map(([id, mode]) => `<button class="mode ${selected === id ? 'selected' : ''}" type="button" data-mode="${id}" aria-pressed="${selected === id}"><span class="mode-icon">${svg(mode[2])}</span><span><strong>${id === 'free4all' ? mode[0] : id}</strong><small>${id === 'free4all' ? 'Jeder gegen jeden' : mode[0]}</small></span><span class="capacity">${mode[1]}</span></button>`).join('')}</div>
        </div>
        <button class="primary wide" id="confirm-lobby"></button>
        <p class="error" id="dialog-error" role="status"></p>
      </form>
    </dialog>`;
  mountHomeMap();
  const dialog = app.querySelector('dialog');
  const name = dialog.querySelector('#name');
  let joinCode;
  const open = code => {
    joinCode = code;
    dialog.querySelector('h2').textContent = code ? 'Raum ' + code + ' beitreten' : 'Lobby erstellen';
    dialog.querySelector('#mode-settings').hidden = Boolean(code);
    dialog.querySelector('#confirm-lobby').textContent = code ? 'Lobby beitreten' : 'Lobby erstellen';
    errorAt('#dialog-error');
    dialog.showModal();
  };
  app.querySelector('#open-create').onclick = () => open();
  app.querySelector('#open-join').onsubmit = event => {
    event.preventDefault();
    open(app.querySelector('#code').value.toUpperCase());
  };
  dialog.querySelector('#close-settings').onclick = () => dialog.close();
  name.oninput = () => preferences.setItem('astroName', name.value);
  dialog.querySelectorAll('[data-mode]').forEach(btn => btn.onclick = () => {
    selected = btn.dataset.mode;
    dialog.querySelectorAll('[data-mode]').forEach(item => {
      item.classList.toggle('selected', item === btn);
      item.setAttribute('aria-pressed', item === btn);
    });
  });
  dialog.querySelector('form').onsubmit = event => {
    event.preventDefault();
    enter(joinCode ? 'join' : 'create', { name: name.value, mode: selected, code: joinCode });
  };
}
async function enter(action, data) {
  if (actionPending) return;
  actionPending = true;
  try {
    const next = await api('room/' + action, data);
    stored = { code: next.code, player: next.session };
    roomSession.setItem('astroRoom', JSON.stringify(stored));
    generation++;
    guess = null;
    room = next;
    renderRoom();
  } catch (error) { errorAt(app.querySelector('dialog[open]') ? '#dialog-error' : '#error', error); }
  finally { actionPending = false; }
}
const teamTotals = players => [1, 2].map(team => players.filter(p => p.team === team).reduce((sum, p) => sum + p.score, 0));
const listPages = new Map();
const pagerCallbacks = new WeakMap();
const pagerObserver = new ResizeObserver(entries => {
  for (const { target } of entries) pagerCallbacks.get(target)?.();
});
function paged(key, list, label) {
  return `<div class="paged-list" data-pager="${key}">
    <div class="page-window">${list}</div>
    <div class="pager" role="group" aria-label="${label}">
      <button class="secondary" type="button" data-page-step="-1" aria-label="Vorherige Seite">‹</button>
      <span data-page-status aria-live="polite"></span>
      <button class="secondary" type="button" data-page-step="1" aria-label="Nächste Seite">›</button>
    </div>
  </div>`;
}
function connectPagers() {
  pagerObserver.disconnect();
  app.querySelectorAll('[data-pager]').forEach(pager => {
    const key = pager.dataset.pager;
    const window = pager.querySelector('.page-window');
    const rows = [...pager.querySelector('[data-page-rows]').children];
    const [previous, next] = pager.querySelectorAll('[data-page-step]');
    const status = pager.querySelector('[data-page-status]');
    const header = window.querySelector('thead');
    pager.classList.toggle('single-item', rows.length < 2);
    let index = listPages.get(key) || 0;
    function draw() {
      if (!window.clientHeight) return;
      const rowHeight = parseFloat(getComputedStyle(window).getPropertyValue('--page-row'));
      const count = Math.max(1, Math.floor((window.clientHeight - (header?.offsetHeight || 0)) / rowHeight));
      const total = Math.max(1, Math.ceil(rows.length / count));
      index = Math.min(index, total - 1);
      listPages.set(key, index);
      rows.forEach((row, i) => { row.hidden = i < index * count || i >= (index + 1) * count; });
      previous.disabled = index === 0;
      next.disabled = index === total - 1;
      const label = (index + 1) + ' / ' + total;
      if (status.textContent !== label) status.textContent = label;
      pager.querySelector('.pager').classList.toggle('single-page', total === 1);
    }
    previous.onclick = () => { index--; draw(); };
    next.onclick = () => { index++; draw(); };
    pagerCallbacks.set(window, draw);
    pagerObserver.observe(window);
    draw();
  });
}

function playerList() {
  const canKick = room.host && room.phase !== 'finished';
  return paged(room.code + '-players', `<ul class="players" data-page-rows>${[...room.players].sort((a, b) => b.score - a.score).map(p => `
    <li><span><strong>${safe(p.name)}</strong><small>${p.id === room.me ? 'Du' : ''}${p.team ? (p.id === room.me ? ' · ' : '') + 'Team ' + p.team : ''}${room.phase === 'playing' && p.submitted ? ' · Tipp abgegeben' : ''}</small></span>
    <div class="player-actions"><span>${number(p.score)} Pkt.</span>
      ${canKick && p.id !== room.me ? `<button type="button" class="icon-button kick-player" data-kick="${p.id}" aria-label="${safe(p.name)} entfernen" title="Spieler entfernen">${svg('close')}</button>` : ''}</div></li>`).join('')}</ul>`, 'Spielerliste');
}

function clearRound() {
  if (roundImages) {
    roundImages.controller.abort();
    roundImages.urls.forEach(url => URL.revokeObjectURL(url));
    roundImages = null;
  }
  roundMap?.destroy();
  roundMap = null;
  document.body.classList.remove('in-round', 'round-starting', 'guess-locked', 'round-urgent');
}

function clearLobbyGallery() {
  if (!lobbyGallery) return;
  lobbyGallery.controller.abort();
  for (const url of lobbyGallery.urls.values()) URL.revokeObjectURL(url);
  lobbyGallery = null;
}

function mountLobbyGallery() {
  if (!room.lobbyPhotos.length) return;
  if (lobbyGallery?.code !== room.code) {
    clearLobbyGallery();
    lobbyGallery = { code: room.code, controller: new AbortController(), urls: new Map(), pending: new Map(), index: 0 };
  }
  const gallery = lobbyGallery;
  const image = app.querySelector('.invite-photo');
  const next = app.querySelector('#next-lobby-photo');
  async function fetchPhoto(path) {
    const response = await fetch(path, {
      credentials: 'omit',
      headers: { Authorization: 'Bearer ' + stored.player },
      signal: gallery.controller.signal
    });
    if (!response.ok) throw new Error('Das Standortfoto konnte nicht geladen werden.');
    const blob = await response.blob();
    if (gallery.controller.signal.aborted) return;
    const url = URL.createObjectURL(blob);
    gallery.urls.set(path, url);
    return url;
  }
  async function showPhoto() {
    const index = gallery.index;
    const path = room.lobbyPhotos[index];
    if (next) next.disabled = true;
    try {
      let url = gallery.urls.get(path);
      if (!url) {
        if (!gallery.pending.has(path)) gallery.pending.set(path, fetchPhoto(path).finally(() => gallery.pending.delete(path)));
        url = await gallery.pending.get(path);
      }
      if (url && gallery.index === index && image.isConnected) image.src = url;
    } catch (error) {
      if (image.isConnected && !gallery.controller.signal.aborted) errorAt('#error', error);
    } finally {
      if (next) next.disabled = false;
    }
  }
  if (next) next.onclick = () => {
    gallery.index = (gallery.index + 1) % room.lobbyPhotos.length;
    showPhoto();
  };
  showPhoto();
}

function renderRoom() {
  homeMap?.destroy();
  homeMap = null;
  app.classList.remove('home-page');
  if (room.phase !== 'lobby' || !room.host) document.querySelector('#room-settings-dialog')?.close();
  clearRound();
  if (room.phase !== 'lobby') {
    clearLobbyGallery();
    renderRound();
    return;
  }
  const { code, mode, players, settings } = room;
  const capacity = { '1v1': 2, '2v2': 4, free4all: 20 }[mode];
  app.innerHTML = `
    <div class="dashboard lobby-dashboard">
      <section class="panel invite"><span class="eyebrow">RAUMCODE</span><strong>${code}</strong>
        <div class="invite-actions"><button class="secondary" id="copy">Code kopieren</button>
          ${room.lobbyPhotos.length > 1 ? `<button class="icon-button" id="next-lobby-photo" type="button" aria-label="Nächstes Standortfoto" title="Nächstes Standortfoto">${svg('arrow')}</button>` : ''}
        </div>
        ${room.lobbyPhotos.length ? '<img class="invite-photo" alt="">' : ''}
      </section>
      <aside class="panel lobby-panel lobby-players">
        <div class="lobby-title"><div><h1>Deine <em>Lobby</em></h1><p>${safe(modes[mode][0])} · ${players.length} / ${capacity} Plätze belegt</p></div></div>
        ${playerList()}
        <dl class="room-settings-summary">
          <div><dt>Rundenzahl</dt><dd>${settings.roundCount}</dd></div>
          <div><dt>Zeit pro Runde</dt><dd>${settings.roundTime} s</dd></div>
        </dl>
        <div class="lobby-actions">
          ${room.host ? `<button class="secondary" id="open-room-settings" type="button">Lobby-Einstellungen</button><button class="primary" data-action="start">Partie starten ${svg('arrow')}</button>` : '<span class="subtle">Warte auf den Host.</span>'}
          <button class="secondary" data-action="leave">Lobby verlassen</button>
        </div>
        <p class="error" id="error" role="status"></p>
      </aside>
    </div>`;
  bindRoomActions();
  connectPagers();
  mountLobbyGallery();
  const settingsButton = app.querySelector('#open-room-settings');
  if (settingsButton) settingsButton.onclick = openRoomSettings;
  const copy = app.querySelector('#copy');
  copy.onclick = async () => {
    try { await navigator.clipboard.writeText(code); copy.textContent = 'Kopiert'; }
    catch { copy.textContent = code; }
  };
}

function openRoomSettings() {
  const { roundCount, roundTime, availableRounds } = room.settings;
  const dialog = document.createElement('dialog');
  dialog.className = 'lobby-dialog panel';
  dialog.id = 'room-settings-dialog';
  dialog.setAttribute('aria-labelledby', 'room-settings-title');
  dialog.innerHTML = `
    <form class="lobby-panel">
      <div class="dialog-head"><h2 id="room-settings-title">Lobby-Einstellungen</h2><button class="icon-button" id="close-room-settings" type="button" aria-label="Schließen">${svg('close')}</button></div>
      <label for="room-mode">Spielmodus</label>
      <select id="room-mode" name="mode">
        ${Object.entries(modes).map(([id, details]) => `<option value="${id}" ${room.mode === id ? 'selected' : ''}>${id === 'free4all' ? details[0] : id} · ${details[1]}</option>`).join('')}
      </select>
      <label for="room-round-count">Rundenzahl</label>
      <input id="room-round-count" name="roundCount" type="number" min="1" max="${Math.max(1, availableRounds)}" value="${Math.min(roundCount, Math.max(1, availableRounds))}" aria-describedby="room-round-hint" required>
      <p class="subtle room-round-hint" id="room-round-hint">${availableRounds ? 'Bis zu ' + availableRounds + ' Runden mit unterschiedlichen Standorten.' : 'Für den Spielstart fehlt ein Standort.'}</p>
      <label for="room-round-time">Zeit pro Runde</label>
      <select id="room-round-time" name="roundTime">
        ${[30, 60, 90, 120].map(time => `<option value="${time}" ${roundTime === time ? 'selected' : ''}>${time} Sekunden</option>`).join('')}
      </select>
      <button class="primary wide" type="submit">Einstellungen speichern</button>
      <p class="error" id="room-settings-error" role="status"></p>
    </form>`;
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.querySelector('#close-room-settings').onclick = () => dialog.close();
  const form = dialog.querySelector('form');
  form.onsubmit = async event => {
    event.preventDefault();
    const fields = new FormData(form);
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    const saved = await roomAction('settings', {
      mode: fields.get('mode'), roundCount: Number(fields.get('roundCount')), roundTime: Number(fields.get('roundTime'))
    }, '#room-settings-error');
    if (saved) {
      dialog.close();
      app.querySelector('#open-room-settings')?.focus();
    } else submit.disabled = false;
  };
  document.body.append(dialog);
  dialog.showModal();
}

function outcome() {
  const me = room.players.find(p => p.id === room.me);
  if (room.mode === '2v2') {
    const [first, second] = teamTotals(room.players);
    const bothTeams = room.players.some(p => p.team === 1) && room.players.some(p => p.team === 2);
    if (first === second && bothTeams) return { title: 'Unentschieden', description: 'Beide Teams haben gleich viele Punkte.' };
    const team = bothTeams ? (first > second ? 1 : 2) : me.team;
    return { won: me.team === team, title: me.team === team ? 'Team-Sieg!' : 'Partie beendet', description: 'Team ' + team + ' gewinnt mit ' + number(Math.max(first, second)) + ' Punkten.' };
  }
  const highest = Math.max(...room.players.map(p => p.score));
  const winners = room.players.filter(p => p.score === highest);
  const won = winners.includes(me);
  if (winners.length > 1) return { title: 'Geteilter erster Platz', description: winners.length + ' Spieler teilen sich Platz 1 mit jeweils ' + number(highest) + ' Punkten.' };
  return { won, title: won ? (room.players.length === 1 ? 'Runde geschafft!' : 'Du gewinnst!') : 'Partie beendet', description: won ? number(me.score) + ' Punkte' : winners[0].name + ' gewinnt mit ' + number(highest) + ' Punkten.' };
}
function confetti() {
  return `<div class="confetti" aria-hidden="true">${Array.from({ length: 28 }, (_, i) =>
    `<span style="--x:${(i * 37) % 100}%;--drift:${(i % 7 - 3) * 28}px;--delay:${(i % 9) * 80}ms;--color:${['#ab8aff', '#ffc86e', '#5be4bd', '#ff8cb4'][i % 4]}"></span>`).join('')}</div>`;
}
function roundControls() {
  const me = room.players.find(p => p.id === room.me);
  if (livePhase(room.phase)) {
    return `<button class="primary wide" id="guess" ${!guess || room.submitted ? 'disabled' : ''}>${room.submitted ? 'Tipp abgegeben' : 'Tipp abgeben'}</button>`;
  }
  return `<span class="round-points">${svg('pin')} ${number(me.roundScore)} Punkte in dieser Runde</span>`;
}
function bindRoomActions() {
  app.querySelectorAll('[data-action]').forEach(btn => btn.onclick = () => roomAction(btn.dataset.action));
  bindKickButtons();
}
function bindKickButtons() {
  app.querySelectorAll('[data-kick]').forEach(button => button.onclick = () => {
    const target = room.players.find(p => p.id === button.dataset.kick);
    if (target && confirm(target.name + ' aus der Lobby entfernen?')) roomAction('kick', { target: target.id });
  });
}
function otherMarkers() {
  return room.players.filter(p => p.id !== room.me && p.guess).map(p => markerAt(p.guess, 'other-marker', p.name)).join('');
}
function updateRoundPanel(rosterChanged) {
  if (rosterChanged) {
    app.querySelector('#round-roster').innerHTML = playerList();
    bindKickButtons();
    connectPagers();
  }
  const markers = app.querySelector('#other-markers');
  if (markers) markers.innerHTML = otherMarkers();
  const submit = app.querySelector('#guess');
  if (submit) {
    submit.disabled = !roundIsOpen() || !guess || room.submitted;
    submit.textContent = room.submitted ? 'Tipp abgegeben' : 'Tipp abgeben';
  }
  updateTimer();
}

function renderRound() {
  document.body.classList.add('in-round');
  const { phase, location, players, me, submitted } = room;
  const live = livePhase(phase);
  const finished = phase === 'finished';
  const result = finished ? outcome() : null;
  const localGuess = players.find(p => p.id === me).guess || guess;
  const mapPanel = `
    <aside class="round-map-panel panel ${mapExpanded ? 'expanded' : ''}" aria-label="Kartenbereich">
      <div class="round-map-heading"><h2>${svg('map')} ${live ? 'Karte' : 'Auflösung'}</h2>${live ? '<button class="icon-button" id="expand-map" type="button" aria-controls="round-map"></button>' : ''}</div>
      ${interactiveMap('round-map', `<div id="local-marker">${localGuess ? markerAt(localGuess, 'guess-marker') : ''}</div>
        ${live ? '' : `${markerAt(location, 'answer-marker')}<div id="other-markers">${otherMarkers()}</div>`}`)}
      <div class="round-map-footer">${roundControls()}<p class="error" id="error" role="status"></p></div>
    </aside>`;
  app.innerHTML = live ? `
    <section class="round-stage" aria-label="Spielrunde">
      <img class="round-photo" alt="Foto des gesuchten Standorts">
      <div class="round-hud">
        <div class="round-counter">${svg('crosshair')} Runde ${room.round} / ${room.total} <span id="timer"></span></div>
        <details class="round-roster panel">
          <summary>${svg('users')} Spieler <span>${players.length}</span></summary>
          <div class="roster-inner"><div id="round-roster">${playerList()}</div>
            <button class="secondary wide" data-action="leave">Lobby verlassen</button></div>
        </details>
      </div>
      ${mapPanel}
      <section class="round-cover" aria-label="Rundenstart" ${roundIsOpen() ? 'hidden' : ''}>
        <img src="/favicon.svg" crossorigin="anonymous" width="70" height="70" alt="">
        <p>Runde ${room.round} / ${room.total}</p>
        <strong id="countdown" role="status"></strong>
      </section>
    </section>` : `
    <section class="round-stage results-stage" data-result-view="points" aria-label="Rundenauswertung">
      <div class="result-switch view-switch" role="group" aria-label="Ansicht der Auswertung">
        <button class="secondary" type="button" data-result="points" aria-pressed="true">Punkte</button>
        <button class="secondary" type="button" data-result="map" aria-pressed="false">Karte</button>
      </div>
      <div class="results-layout">
        <section class="round-result panel ${result?.won ? 'is-victory' : ''}">
          <p class="eyebrow">${finished ? 'Endergebnis' : `Runde ${room.round} / ${room.total} abgeschlossen`}</p>
          <h1>${safe(result?.title || location.name)}</h1>
          <p>${safe(result?.description || 'Der grüne Pin zeigt den gesuchten Ort.')}</p>
          ${finished ? `<p class="result-location">Letzter Standort: ${safe(location.name)}</p>` : ''}
          ${paged(room.code + '-results-' + room.round, `<ol class="players result-players" data-page-rows>${[...players].sort((a, b) => b.score - a.score).map(p => `<li>
              <span><strong>${safe(p.name)}</strong><small>${p.id === me ? 'Du · ' : ''}${number(p.roundScore)} in dieser Runde</small></span><span>${number(p.score)} Pkt.</span>
            </li>`).join('')}</ol>`, 'Rundenergebnisse')}
        </section>
        ${mapPanel}
      </div>
      <div class="result-actions">
        ${finished ? '<button class="primary" data-action="leave">Zur Startseite</button>' : room.host ? '<button class="primary" data-action="next">Nächste Runde ' + svg('arrow') + '</button>' : '<span class="subtle">Warte auf den Host.</span>'}
        ${finished ? '' : '<button class="secondary" data-action="leave">Lobby verlassen</button>'}
      </div>
      ${result?.won ? confetti() : ''}
    </section>`;
  bindRoomActions();
  connectPagers();
  const results = app.querySelector('.results-stage');
  results?.querySelectorAll('[data-result]').forEach(button => button.onclick = () => {
    results.dataset.resultView = button.dataset.result;
    results.querySelectorAll('[data-result]').forEach(item => item.setAttribute('aria-pressed', item === button));
    connectPagers();
  });
  const images = live ? { controller: new AbortController(), urls: [], loaded: 0, readySent: false } : null;
  roundImages = images;
  if (live) loadRoundImage(app.querySelector('.round-photo'), location.image, images);
  const panel = app.querySelector('.round-map-panel');
  const expand = app.querySelector('#expand-map');
  if (expand) {
    const labelToggle = () => {
      expand.innerHTML = svg(mapExpanded ? 'collapse' : 'expand');
      expand.setAttribute('aria-label', mapExpanded ? 'Karte verkleinern' : 'Karte vergrößern');
      expand.setAttribute('aria-expanded', mapExpanded);
    };
    expand.onclick = () => {
      mapExpanded = !mapExpanded;
      panel.classList.toggle('expanded', mapExpanded);
      labelToggle();
    };
    labelToggle();
  }
  roundMap = bindMap('round-map', point => {
    if (!live || !roundIsOpen() || room.submitted || actionPending) return;
    guess = point;
    app.querySelector('#local-marker').innerHTML = markerAt(point, 'guess-marker');
    app.querySelector('#guess').disabled = false;
    playSound('pin');
  }, {
    path: room.map, sizes: room.mapSizes, tileLevels: room.tileLevels,
    headers: { Authorization: 'Bearer ' + stored.player },
    onReady: live ? () => { images.loaded++; } : undefined
  });
  if (live && !submitted) app.querySelector('#guess').onclick = () => {
    if (roundIsOpen() && guess) roomAction('guess', { ...guess, round: room.round });
  };
  updateTimer();
}

async function loadRoundImage(image, path, images) {
  try {
    const response = await fetch(path, {
      credentials: 'omit',
      headers: { Authorization: 'Bearer ' + stored.player },
      signal: images.controller.signal
    });
    if (!response.ok) throw new Error('Das Rundenbild konnte nicht geladen werden.');
    const blob = await response.blob();
    if (images !== roundImages) return;
    const url = URL.createObjectURL(blob);
    images.urls.push(url);
    image.src = url;
    await image.decode();
    if (images === roundImages) images.loaded++;
  } catch (error) {
    if (images === roundImages) errorAt('#error', error);
  }
}

function updateTimer() {
  const timer = app.querySelector('#timer');
  if (!timer) return;
  const now = serverTime();
  const cover = app.querySelector('.round-cover');
  const waiting = !room.startsAt || now < room.startsAt;
  if (waiting) {
    const counter = app.querySelector('#countdown');
    const value = room.startsAt ? String(Math.min(3, Math.ceil((room.startsAt - now) / 1000))) : 'Bilder werden geladen …';
    if (counter.textContent !== value) {
      counter.textContent = value;
      counter.classList.toggle('countdown-number', Boolean(room.startsAt));
      if (room.startsAt) playSound('tick');
    }
    const images = roundImages;
    if (room.phase === 'preparing' && images?.loaded === 2 && !images.readySent && !actionPending) {
      images.readySent = true;
      roomAction('ready', { round: room.round });
    }
  } else if (!cover.hidden) {
    playSound('start');
  }
  cover.hidden = !waiting;
  document.body.classList.toggle('round-starting', waiting);
  app.querySelector('.round-hud').inert = waiting;
  app.querySelector('.round-map-panel').inert = waiting;
  app.querySelector('#guess').disabled = !roundIsOpen() || !guess || room.submitted;
  const seconds = room.deadline ? Math.max(0, Math.ceil((room.deadline - now) / 1000)) : null;
  const label = seconds === null ? '' : seconds + ' s';
  if (timer.textContent !== label) timer.textContent = label;
  const urgent = !waiting && seconds > 0 && seconds <= 5;
  timer.classList.toggle('urgent', urgent);
  document.body.classList.toggle('guess-locked', !waiting && room.submitted);
  document.body.classList.toggle('round-urgent', urgent);
  if (!waiting && seconds !== lastSecond && seconds > 0 && seconds <= 5 && !room.submitted) playSound('tick');
  lastSecond = seconds;
}
function applyRoom(next) {
  const previous = room;
  const sameStage = previous && next.phase === previous.phase && next.round === previous.round;
  const rosterChanged = !previous || next.host !== previous.host || JSON.stringify(next.players) !== JSON.stringify(previous.players);
  if (sameStage && !rosterChanged && next.mode === previous.mode &&
      next.startsAt === previous.startsAt && next.deadline === previous.deadline &&
      JSON.stringify(next.settings) === JSON.stringify(previous.settings)) return;
  const keepRound = previous && next.round === previous.round && livePhase(next.phase) && livePhase(previous.phase);
  if (!previous || next.round !== previous.round || (previous.phase === 'lobby' && livePhase(next.phase))) {
    guess = null;
    lastSecond = null;
  }
  room = next;
  if (keepRound) updateRoundPanel(rosterChanged);
  else renderRoom();
  if (!sameStage && previous) {
    if (next.phase === 'finished') playSound(outcome().won ? 'victory' : 'reveal');
    else if (next.phase === 'reveal') playSound('reveal');
  }
}
async function roomAction(action, data = {}, errorTarget = '#error') {
  if (!stored || actionPending) return;
  actionPending = true;
  generation++;
  try {
    const next = await api('room/' + action, { ...stored, ...data });
    if (action === 'leave') {
      roomSession.removeItem('astroRoom');
      stored = room = guess = null;
      mapExpanded = false;
      home();
    } else {
      if (action === 'guess' && next.phase === 'playing') playSound('submit');
      applyRoom(next);
    }
    return true;
  } catch (error) {
    errorAt(errorTarget, error);
    return false;
  }
  finally { actionPending = false; }
}
let polling = false;
async function sync() {
  if (!stored || actionPending || polling) return;
  polling = true;
  const current = generation;
  try {
    const next = await api('room/state', stored);
    if (current === generation) applyRoom(next);
  } catch (error) {
    if (current !== generation) return;
    if ([403, 404].includes(error.status)) {
      stored = room = guess = null;
      mapExpanded = false;
      roomSession.removeItem('astroRoom');
      home();
    }
    errorAt('#error', error);
  } finally { polling = false; }
}

function fileData(file) {
  if (!file) return Promise.reject(new Error('Bitte wähle ein Bild aus.'));
  if (file.size > 10 * 1024 * 1024) return Promise.reject(new Error('Maximal 10 MB pro Bild.'));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Die Datei konnte nicht gelesen werden.'));
    reader.readAsDataURL(file);
  });
}
let adminPane = 'editor';
async function admin() {
  let content;
  try { content = await api('admin/content'); } catch (error) {
    if (error.status !== 401) throw error;
  }
  adminMap?.destroy();
  adminMap = null;
  app.innerHTML = `<section class="intro page-intro compact-intro"><h1>AstroGeo <em>Setup</em></h1>
    ${content ? '<button id="logout" type="button" class="secondary">Abmelden</button>' : ''}</section>`;
  if (!content) {
    app.insertAdjacentHTML('beforeend', `<form class="panel lobby-panel login" id="login"><h2>Admin-Login</h2><label for="password">Passwort</label><input id="password" type="password" autocomplete="current-password" required><button class="primary wide">Anmelden ${svg('arrow')}</button><p class="error" id="error" role="status"></p></form>`);
    document.querySelector('#login').onsubmit = async event => {
      event.preventDefault();
      try { await api('admin/login', { password: document.querySelector('#password').value }); await admin(); }
      catch (error) { errorAt('#error', error); }
    };
    return;
  }
  let selectedPoint;
  let editing;
  const accept = 'accept="image/png,image/jpeg,image/webp"';
  app.insertAdjacentHTML('beforeend', `
    <div class="view-switch admin-switch" role="group" aria-label="Adminbereich">
      ${[['editor', 'Standort'], ['places', 'Ortsliste'], ['map', 'Kartenimport'], ['stats', 'Statistiken']].map(([key, title]) =>
        `<button class="secondary" type="button" data-admin-view="${key}" aria-pressed="${adminPane === key}">${title}</button>`).join('')}
    </div>
    <div class="admin-dashboard">
      <div class="admin-editor" data-admin-pane="editor">
        <section class="panel map-panel">
          <div class="panel-head"><h2>${svg('map')} Standort markieren</h2></div>
          ${content.map ? interactiveMap('admin-map', '<div id="admin-marker"></div>') : '<div class="map-empty">Lade zuerst eine Spielkarte hoch.</div>'}
          ${content.map ? '<p class="map-tip" id="coordinates" aria-live="polite">Ziehe zum Verschieben, zoome und tippe auf den Standort.</p>' : ''}
        </section>
        <form class="panel lobby-panel" id="place">
          <h2 id="place-heading">Neuer Standort</h2>
          <div class="place-fields">
            <div><label for="place-name">Name</label><input id="place-name" maxlength="80" required></div>
            <div><label for="photo">Standortfoto</label><input id="photo" type="file" ${accept} required></div>
          </div>
          <p id="photo-hint" class="subtle" hidden>Ohne Upload bleibt das bisherige Foto.</p>
          <div class="place-actions">
            <button id="save-place" class="primary" disabled>Ort speichern</button>
            <button id="cancel-edit" class="secondary" type="button" hidden>Abbrechen</button>
          </div>
        </form>
      </div>
      <section class="panel lobby-panel admin-places" data-admin-pane="places" hidden>
        <h2>Gespeicherte Orte <span class="location-total">(${number(content.locations.length)})</span></h2>
        ${paged('places', `<ul class="players" data-page-rows>${content.locations.map(place => `<li><span><strong title="${safe(place.name)}">${safe(place.name)}</strong><small>${(place.x * 100).toFixed(1)} % / ${(place.y * 100).toFixed(1)} %</small></span><div class="place-actions"><button class="secondary" data-edit="${safe(place.id)}">Bearbeiten</button><button class="secondary" data-delete="${safe(place.id)}">Löschen</button></div></li>`).join('') || '<li>Keine Orte gespeichert.</li>'}</ul>`, 'Gespeicherte Orte')}
      </section>
      <form class="panel lobby-panel" id="replace-map" data-admin-pane="map" hidden>
        <h2>Spielkarte importieren</h2>
        <label for="map-file">Kartendatei</label><input id="map-file" type="file" ${accept} required>
        <div class="place-actions">
          <button class="secondary">Karte speichern</button>
          ${content.map && !content.tilesReady ? '<button id="optimize-map" type="button" class="secondary">Kartenkacheln erstellen</button>' : ''}
        </div>
      </form>
      <section class="panel lobby-panel" data-admin-pane="stats" hidden>
        <h2>Statistiken</h2>
        <p class="subtle">Löscht die gespeicherten Ergebnisse abgeschlossener Partien.</p>
        <button id="reset-stats" class="secondary danger wide" type="button">Statistiken zurücksetzen</button>
        <p class="subtle" id="reset-status" role="status" hidden></p>
      </section>
    </div>
    <p class="error admin-error" id="error" role="status"></p>`);
  function showAdminPane(key) {
    adminPane = key;
    app.querySelectorAll('[data-admin-pane]').forEach(pane => { pane.hidden = pane.dataset.adminPane !== key; });
    app.querySelectorAll('[data-admin-view]').forEach(button => button.setAttribute('aria-pressed', button.dataset.adminView === key));
    errorAt('#error');
    connectPagers();
  }
  app.querySelectorAll('[data-admin-view]').forEach(button => button.onclick = () => showAdminPane(button.dataset.adminView));
  showAdminPane(adminPane);
  function selectPoint(point) {
    selectedPoint = point;
    const radius = content.fullScoreRadius * 200;
    app.querySelector('#admin-marker').innerHTML = `<span class="score-radius" aria-hidden="true" style="left:${point.x * 100}%;top:${point.y * 100}%;width:${radius}%;height:${radius}%"></span>` + markerAt(point, 'guess-marker');
    app.querySelector('#save-place').disabled = false;
    app.querySelector('#coordinates').textContent = 'Position: ' + (point.x * 100).toFixed(1) + ' % / ' + (point.y * 100).toFixed(1) + ' % · Kreis: 5.000 Punkte';
  }
  if (content.map) {
    adminMap = bindMap('admin-map', selectPoint, { path: content.map, sizes: content.mapSizes, tileLevels: content.tileLevels });
  }
  const form = app.querySelector('#place');
  function editPlace(place) {
    editing = place;
    form.reset();
    form.querySelector('#place-heading').textContent = place ? 'Standort bearbeiten' : 'Neuer Standort';
    form.querySelector('#place-name').value = place?.name ?? '';
    form.querySelector('#photo').required = !place;
    form.querySelector('#photo-hint').hidden = !place;
    form.querySelector('#cancel-edit').hidden = !place;
    form.querySelector('#save-place').textContent = place ? 'Änderungen speichern' : 'Ort speichern';
    if (place) {
      showAdminPane('editor');
      selectPoint({ x: place.x, y: place.y });
      requestAnimationFrame(() => adminMap?.centerOn(place));
      form.querySelector('#place-name').focus();
    } else {
      selectedPoint = null;
      app.querySelector('#admin-marker').replaceChildren();
      app.querySelector('#save-place').disabled = true;
      app.querySelector('#coordinates').textContent = 'Ziehe zum Verschieben, zoome und tippe auf den Standort.';
    }
  }
  form.querySelector('#cancel-edit').onclick = () => editPlace();
  app.querySelectorAll('[data-edit]').forEach(button => button.onclick = () => {
    if (!actionPending) editPlace(content.locations.find(place => place.id === button.dataset.edit));
  });
  const change = async (endpoint, payload) => {
    if (actionPending) return;
    actionPending = true;
    try {
      await api('admin/' + endpoint, await payload());
      if (endpoint.startsWith('location')) adminPane = 'places';
      await admin();
    }
    catch (error) { errorAt('#error', error); }
    finally { actionPending = false; }
  };
  form.onsubmit = event => {
    event.preventDefault();
    change(editing ? 'location/edit' : 'location', async () => {
      if (!selectedPoint) throw new Error('Markiere zuerst den Standort auf der Karte.');
      const file = form.querySelector('#photo').files[0];
      return {
        ...selectedPoint, name: form.querySelector('#place-name').value,
        id: editing?.id, image: file || !editing ? await fileData(file) : undefined
      };
    });
  };
  const mapForm = app.querySelector('#replace-map');
  const optimize = app.querySelector('#optimize-map');
  async function saveOptimizedMap(source, upload) {
    if (actionPending) return;
    actionPending = true;
    const button = upload ? mapForm.querySelector('button') : optimize;
    const label = button.textContent;
    button.disabled = true;
    button.textContent = 'Karte wird optimiert …';
    try {
      const original = upload ? source : await fetch(content.map).then(response => {
        if (!response.ok) throw new Error('Das Original der Karte konnte nicht geladen werden.');
        return response.blob();
      });
      const map = upload ? (await api('admin/map', { image: await fileData(source) })).map : content.map;
      try {
        await buildTilePyramid(original,
          variants => api('admin/map-variants', { map, variants }),
          batch => {
            button.textContent = 'Kacheln werden erstellt · ' + number(batch.size) + ' px';
            return api('admin/map-tiles', { map, ...batch });
          }
        );
      } catch (error) {
        if (upload) await admin();
        throw error;
      }
      await admin();
    } catch (error) {
      errorAt('#error', error);
    } finally {
      button.disabled = false;
      button.textContent = label;
      actionPending = false;
    }
  }
  mapForm.onsubmit = event => {
    event.preventDefault();
    const file = mapForm.querySelector('#map-file').files[0];
    if (!file || file.size > 10 * 1024 * 1024) {
      errorAt('#error', new Error('Bitte wähle ein Kartenbild mit höchstens 10 MB.'));
      return;
    }
    saveOptimizedMap(file, true);
  };
  if (optimize) optimize.onclick = () => saveOptimizedMap(null, false);
  document.querySelectorAll('[data-delete]').forEach(btn => btn.onclick = () => {
    if (confirm('Diesen Standort löschen?')) change('delete', () => ({ id: btn.dataset.delete }));
  });
  document.querySelector('#logout').onclick = () => change('logout', () => ({}));
  const reset = document.querySelector('#reset-stats');
  reset.onclick = async () => {
    if (actionPending || !confirm('Alle gespeicherten Spielergebnisse endgültig löschen?')) return;
    actionPending = reset.disabled = true;
    const status = document.querySelector('#reset-status');
    status.hidden = false;
    status.classList.remove('error');
    status.textContent = 'Statistiken werden zurückgesetzt …';
    try {
      const { deleted } = await api('admin/stats/reset', { confirm: true });
      status.textContent = deleted ? 'Statistiken wurden zurückgesetzt.' : 'Es waren keine Ergebnisse gespeichert.';
    } catch (error) {
      status.classList.add('error');
      status.textContent = error.message;
    } finally {
      actionPending = reset.disabled = false;
    }
  };
}

async function stats() {
  const { totals, leaders } = await api('stats');
  app.innerHTML = `<section class="intro page-intro compact-intro"><h1>Spieler<em>statistiken</em></h1></section>
    <div class="stat-grid">${[['Partien', totals.games, 'gamepad'], ['Spielteilnahmen', totals.entries, 'users'], ['Punkterekord', totals.record, 'trophy']].map(([label, amount, icon]) => `<div class="panel stat"><div class="square">${svg(icon)}</div><div><span>${label}</span><strong>${number(amount)}</strong></div></div>`).join('')}</div>
    <section class="panel leaderboard">
      <div class="panel-head"><h2>${svg('trophy')} Bestenliste</h2></div>
      ${leaders.length ? paged('leaderboard', `<table>
        <thead><tr><th scope="col">Platz</th><th scope="col">Spieler</th><th scope="col">Modus</th><th scope="col">Punkte</th><th scope="col">Ergebnis</th></tr></thead>
        <tbody data-page-rows>${leaders.map((row, i) => `<tr><td class="rank">${i + 1}</td><th scope="row">${safe(row.name)}</th><td>${safe(modes[row.mode]?.[0] || row.mode)}</td><td class="score">${number(row.score)}</td><td><span class="result-label ${row.won ? 'win' : ''}">${row.won ? 'Sieg' : 'Teilnahme'}</span></td></tr>`).join('')}</tbody>
      </table>`, 'Bestenliste') : `<div class="leaderboard-empty">${svg('trophy')}<p>Hier erscheinen die Ergebnisse nach der ersten abgeschlossenen Partie.</p><a class="primary" href="/">Jetzt spielen ${svg('arrow')}</a></div>`}
    </section>`;
  connectPagers();
}

try {
  if (locationPath === '/setup') {
    if (embedded) app.textContent = 'Der Adminbereich ist nur in einem eigenen Browserfenster verfügbar.';
    else await admin();
  }
  else if (locationPath === '/statistiken') {
    document.querySelector('#nav-stats').classList.add('active');
    document.querySelector('#nav-stats').setAttribute('aria-current', 'page');
    await stats();
  } else {
    document.querySelector('#nav-play').classList.add('active');
    document.querySelector('#nav-play').setAttribute('aria-current', 'page');
    home();
    api('meta').then(meta => {
      homeMapSource = meta;
      mountHomeMap();
    }).catch(() => {});
    await sync();
    const poll = async () => {
      await sync();
      setTimeout(poll, room?.phase === 'preparing' ? 350 : 1200);
    };
    setTimeout(poll, 1200);
    setInterval(updateTimer, 100);
  }
} catch (error) {
  app.innerHTML = '<section class="intro"><h1>Astro<em>Geo</em></h1><p role="status">' + safe(error.message) + '</p></section>';
}
