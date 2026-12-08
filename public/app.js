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
let zoom = 1;
let mapSource = '/map.webp';
let scroll = [0, 0];
let actionPending = false;
let generation = 0;
let stored;
try { stored = JSON.parse(sessionStorage.getItem('astroRoom')); } catch {}
const locationPath = window.location.pathname;

async function api(path, data) {
  const response = await fetch('/api/' + path, data === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  return result;
}
const errorAt = (target, error) => {
  const node = document.querySelector(target);
  if (node) node.textContent = error?.message || '';
};
const map = (source, marker, answer, others = []) => `
  <div class="map-frame">
    <div class="map-scroll">
      <div class="map-image" style="width:${zoom * 100}%">
        <img src="${safe(source)}" alt="Karte des Spielgebiets" draggable="false">
        ${marker ? markerAt(marker, 'guess-marker') : ''}
        ${answer ? markerAt(answer, 'answer-marker') : ''}
        ${others.map(p => markerAt(p.guess, 'other-marker', p.name)).join('')}
      </div>
    </div>
    <div class="map-controls"><button type="button" data-zoom="in" aria-label="Karte vergrößern">${svg('plus')}</button><button type="button" data-zoom="out" aria-label="Karte verkleinern">${svg('minus')}</button></div>
  </div>`;
const markerAt = (p, cls, label = '') => '<span title="' + safe(label) + '" class="marker ' + cls + '" style="left:' + p.x * 100 + '%;top:' + p.y * 100 + '%">' + svg('pin') + '</span>';

function mapEvents(onPoint, fit = false) {
  const image = document.querySelector('.map-image');
  const scroller = document.querySelector('.map-scroll');
  if (!image) return;
  const sizeImage = () => {
    image.style.width = fit ? Math.min(scroller.clientWidth, 380) * zoom + 'px' : zoom * 100 + '%';
  };
  if (fit) {
    sizeImage();
    new ResizeObserver((_, observer) => {
      if (image.isConnected) sizeImage();
      else observer.disconnect();
    }).observe(scroller);
  }
  scroller.scrollLeft = scroll[0];
  scroller.scrollTop = scroll[1];
  scroller.addEventListener('scroll', () => { scroll = [scroller.scrollLeft, scroller.scrollTop]; });
  if (onPoint) image.addEventListener('click', event => {
    const rect = image.getBoundingClientRect();
    onPoint({ x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height });
  });
  document.querySelectorAll('[data-zoom]').forEach(btn => btn.addEventListener('click', () => {
    const previous = zoom;
    zoom = Math.max(1, Math.min(3, zoom + (btn.dataset.zoom === 'in' ? .5 : -.5)));
    const x = (scroller.scrollLeft + scroller.clientWidth / 2) * zoom / previous - scroller.clientWidth / 2;
    const y = (scroller.scrollTop + scroller.clientHeight / 2) * zoom / previous - scroller.clientHeight / 2;
    sizeImage();
    scroller.scrollLeft = x;
    scroller.scrollTop = y;
  }));
}

function home() {
  const name = localStorage.getItem('astroName') || '';
  app.innerHTML = `
    <section class="intro">
      <div class="eyebrow">${svg('crosshair')} GTA RP · GEO CHALLENGE</div>
      <h1>Wo bist du in <em>Los Santos?</em></h1>
      <p>Erkenne den Ort, setze deinen Pin und zeig deiner Crew, wer die Karte am besten kennt.</p>
    </section>
    <div class="dashboard">
      <div class="left-column">
        <section class="panel scene-panel">
          <div class="panel-head"><h2>${svg('crosshair')} Standortansicht</h2><span class="pill"><b></b> VORSCHAU</span></div>
          <div class="scene"><img src="/scene.webp" alt="Nächtliche Küstenstadt mit Palmen und beleuchtetem Highway"><div class="scene-tag">${svg('pin')} <span>UNBEKANNTER STANDORT</span></div></div>
        </section>
        <section class="panel map-panel">
          <div class="panel-head"><h2>${svg('map')} Karte</h2><span class="subtle">Dein Tipp</span></div>
          <div id="home-map">${map(mapSource, guess)}</div>
          <p class="map-tip">${svg('pin')} Klicke auf die Karte, um einen Pin zu setzen.</p>
        </section>
      </div>
      <aside class="right-column">
        <section class="panel lobby-panel">
          <div class="lobby-title"><div class="square">${svg('users')}</div><div><h2>Multiplayer-Lobby</h2><p>Spiele mit deiner Crew</p></div></div>
          <label for="name">Spielername</label>
          <input id="name" maxlength="24" autocomplete="nickname" placeholder="Dein Name im Spiel" value="${safe(name)}">
          <div class="field-label">Spielmodus</div>
          <div class="mode-list">${Object.entries(modes).map(([id, mode]) => `<button class="mode ${selected === id ? 'selected' : ''}" type="button" data-mode="${id}" aria-pressed="${selected === id}"><span class="mode-icon">${svg(mode[2])}</span><span><strong>${id === 'free4all' ? mode[0] : id}</strong><small>${id === 'free4all' ? 'Jeder gegen jeden' : mode[0]}</small></span><span class="capacity">${mode[1]}</span></button>`).join('')}</div>
          <button class="primary wide" id="create">${svg('plus')} Lobby erstellen ${svg('arrow')}</button>
          <div class="divider"><span>ODER BEITRETEN</span></div>
          <form id="join" class="join"><input id="code" aria-label="Raumcode" maxlength="4" minlength="4" pattern="[A-Za-z0-9]{4}" placeholder="Raumcode" required><button class="secondary" type="submit">Beitreten ${svg('arrow')}</button></form>
          <p class="error" id="error" role="status"></p>
        </section>
        <section class="panel help"><div class="square">${svg('pin')}</div><div><h2>So funktioniert’s</h2><p>Schau dir das Foto an und markiere den vermuteten Standort. Je näher dein Pin liegt, desto mehr Punkte bekommst du.</p></div></section>
      </aside>
    </div>`;
  const nameField = document.querySelector('#name');
  nameField.oninput = () => localStorage.setItem('astroName', nameField.value);
  document.querySelectorAll('[data-mode]').forEach(btn => btn.onclick = () => {
    selected = btn.dataset.mode;
    document.querySelectorAll('[data-mode]').forEach(item => {
      item.classList.toggle('selected', item === btn);
      item.setAttribute('aria-pressed', item === btn);
    });
  });
  document.querySelector('#create').onclick = () => enter('create', { name: nameField.value, mode: selected });
  document.querySelector('#join').onsubmit = event => {
    event.preventDefault();
    enter('join', { name: nameField.value, code: document.querySelector('#code').value.trim().toUpperCase() });
  };
  bindHomeMap();
}
function bindHomeMap() {
  mapEvents(p => {
    guess = p;
    document.querySelector('#home-map').innerHTML = map(mapSource, guess);
    bindHomeMap();
  });
}
async function enter(action, data) {
  if (actionPending) return;
  actionPending = true;
  try {
    const next = await api('room/' + action, data);
    stored = { code: next.code, player: next.me };
    sessionStorage.setItem('astroRoom', JSON.stringify(stored));
    generation++;
    guess = null;
    zoom = 1;
    scroll = [0, 0];
    room = next;
    renderRoom();
  } catch (error) { errorAt('#error', error); }
  finally { actionPending = false; }
}
const teamTotals = players => [1, 2].map(team => players.filter(p => p.team === team).reduce((sum, p) => sum + p.score, 0));
function renderRoom() {
  const { phase, players, code, location } = room;
  const lobby = phase === 'lobby';
  const playing = phase === 'playing';
  const revealed = phase === 'reveal' || phase === 'finished';
  const mode = modes[room.mode];
  const winnerScore = Math.max(...players.map(p => p.score));
  const teams = teamTotals(players);
  const winners = room.mode === '2v2' ? (teams[0] === teams[1] ? 'Unentschieden' : 'Team ' + (teams[0] > teams[1] ? '1' : '2') + ' gewinnt') :
    players.filter(p => p.score === winnerScore).map(p => p.name).join(' · ');
  app.innerHTML = `
    <section class="intro room-intro"><div class="eyebrow">${svg('users')} ${safe(mode[0])} · RAUM ${code}</div>
    <h1>${lobby ? 'Deine <em>Lobby</em>' : phase === 'finished' ? 'Partie <em>beendet</em>' : 'Runde <em>' + room.round + ' / ' + room.total + '</em>'}</h1>
    <p>${lobby ? 'Teile den Raumcode mit deinen Mitspielern.' : phase === 'finished' ? 'Ergebnis: ' + safe(winners) : 'Finde den Standort und setze deinen Tipp auf der Karte.'}</p></section>
    <div class="dashboard">
      <div class="left-column">
        ${lobby ? `<section class="panel invite"><span class="eyebrow">RAUMCODE</span><strong>${code}</strong><button class="secondary" id="copy">Code kopieren</button><img src="/scene.webp" alt=""></section>` : `
        <section class="panel scene-panel"><div class="panel-head"><h2>${svg('crosshair')} ${revealed ? safe(location.name) : 'Standortansicht'}</h2><span class="pill" id="timer"></span></div>
        <div class="scene"><img src="${safe(location.image)}" alt="Foto des gesuchten Standorts"></div></section>
        <section class="panel map-panel"><div class="panel-head"><h2>${svg('map')} Karte</h2><span class="subtle">${revealed ? 'Grün: Zielort' : 'Dein Tipp'}</span></div>
          <div id="round-map">${map(room.map, guess || players.find(p => p.id === room.me)?.guess, revealed ? location : null, revealed ? players.filter(p => p.id !== room.me && p.guess) : [])}</div>
          <div class="map-tip">${playing ? `<button class="primary" id="guess" ${!guess || room.submitted ? 'disabled' : ''}>${room.submitted ? 'Tipp abgegeben' : 'Tipp abgeben'}</button>` : `<span>${number(players.find(p => p.id === room.me).roundScore)} Punkte in dieser Runde</span>`}</div>
        </section>`}
      </div>
      <aside class="right-column"><section class="panel lobby-panel">
        <div class="lobby-title"><div class="square">${svg('users')}</div><div><h2>Spieler</h2><p>${players.length} / ${room.mode === 'free4all' ? 20 : room.mode === '2v2' ? 4 : 2} Plätze belegt</p></div></div>
        ${room.mode === '2v2' && !lobby ? '<p class="subtle">Team 1: ' + number(teams[0]) + ' · Team 2: ' + number(teams[1]) + '</p>' : ''}
        <ul class="players">${[...players].sort((a,b) => b.score - a.score).map(p => `<li><span><strong>${safe(p.name)}</strong><small>${p.id === room.me ? 'Du' : ''}${p.team ? (p.id === room.me ? ' · ' : '') + 'Team ' + p.team : ''}${playing && p.submitted ? ' · Tipp abgegeben' : ''}</small></span><span>${number(p.score)} Pkt.</span></li>`).join('')}</ul>
        ${room.host && lobby ? '<button class="primary wide" data-action="start">Partie starten ' + svg('arrow') + '</button>' : ''}
        ${room.host && phase === 'reveal' ? '<button class="primary wide" data-action="next">Nächste Runde ' + svg('arrow') + '</button>' : ''}
        ${!room.host && (lobby || phase === 'reveal') ? '<p class="subtle">Warte auf den Host.</p>' : ''}
        <button class="secondary wide leave" data-action="leave">${phase === 'finished' ? 'Zur Startseite' : 'Lobby verlassen'}</button>
        <p class="error" id="error" role="status"></p>
      </section></aside>
    </div>`;
  document.querySelectorAll('[data-action]').forEach(btn => btn.onclick = () => roomAction(btn.dataset.action));
  const copy = document.querySelector('#copy');
  if (copy) copy.onclick = async () => {
    try { await navigator.clipboard.writeText(code); copy.textContent = 'Kopiert'; }
    catch { copy.textContent = code; }
  };
  if (!lobby) bindRoundMap();
  updateTimer();
}
function bindRoundMap() {
  const canGuess = room.phase === 'playing' && !room.submitted;
  mapEvents(canGuess ? p => {
    guess = p;
    document.querySelector('#round-map').innerHTML = map(room.map, guess);
    bindRoundMap();
    document.querySelector('#guess').disabled = false;
  } : null, true);
  const submit = document.querySelector('#guess');
  if (submit) submit.onclick = () => roomAction('guess', guess);
}
function updateTimer() {
  const timer = document.querySelector('#timer');
  if (!timer || !room) return;
  timer.textContent = room.deadline ? Math.max(0, Math.ceil((room.deadline - Date.now()) / 1000)) + ' s' : 'AUFLÖSUNG';
}
function applyRoom(next) {
  if (room && next.phase === room.phase && next.round === room.round && JSON.stringify(next.players) === JSON.stringify(room.players)) return;
  if (room && next.round !== room.round) { guess = null; zoom = 1; scroll = [0, 0]; }
  room = next;
  renderRoom();
}
async function roomAction(action, data = {}) {
  if (!stored || actionPending) return;
  actionPending = true;
  generation++;
  try {
    const next = await api('room/' + action, { ...stored, ...data });
    if (action === 'leave') {
      sessionStorage.removeItem('astroRoom');
      stored = room = guess = null;
      zoom = 1;
      scroll = [0, 0];
      home();
    } else applyRoom(next);
  } catch (error) { errorAt('#error', error); }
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
      stored = room = null;
      sessionStorage.removeItem('astroRoom');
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
async function admin() {
  let content;
  try { content = await api('admin/content'); } catch (error) {
    if (error.status !== 401) throw error;
  }
  app.innerHTML = `<section class="intro"><div class="eyebrow">${svg('lock')} ADMINBEREICH</div><h1>AstroGeo <em>Setup</em></h1><p>Verwalte die Spielkarte und deine individuellen Standorte.</p></section>`;
  if (!content) {
    app.insertAdjacentHTML('beforeend', `<form class="panel lobby-panel login" id="login"><h2>Admin-Login</h2><label for="password">Passwort</label><input id="password" type="password" autocomplete="current-password" required><button class="primary wide">Anmelden ${svg('arrow')}</button><p class="error" id="error" role="status"></p></form>`);
    document.querySelector('#login').onsubmit = async event => {
      event.preventDefault();
      try { await api('admin/login', { password: document.querySelector('#password').value }); await admin(); }
      catch (error) { errorAt('#error', error); }
    };
    return;
  }
  guess = null;
  zoom = 1;
  scroll = [0, 0];
  const accept = 'accept="image/png,image/jpeg,image/webp"';
  app.insertAdjacentHTML('beforeend', `<div class="dashboard">
    <div class="left-column"><section class="panel map-panel"><div class="panel-head"><h2>${svg('map')} Standort markieren</h2></div><div id="admin-map">${map(content.map)}</div><p class="map-tip" id="coordinates">Klicke auf die Karte, um die Position zu verknüpfen.</p></section>
    <section class="panel lobby-panel"><h2>Gespeicherte Orte</h2><ul class="players">${content.locations.map(place => `<li><span><strong>${safe(place.name)}</strong><small>${(place.x * 100).toFixed(1)} % / ${(place.y * 100).toFixed(1)} %</small></span><button class="secondary" data-delete="${safe(place.id)}">Löschen</button></li>`).join('') || '<li>Keine Orte gespeichert.</li>'}</ul></section></div>
    <aside class="right-column"><section class="panel lobby-panel"><form id="place"><h2>Neuer Standort</h2><label for="place-name">Name</label><input id="place-name" maxlength="80" required><label for="photo">Standortfoto</label><input id="photo" type="file" ${accept} required><button class="primary wide">Ort speichern</button></form>
    <form id="replace-map"><div class="divider"></div><h2>Spielkarte importieren</h2><label for="map-file">Kartendatei</label><input id="map-file" type="file" ${accept} required><button class="secondary wide">Karte speichern</button></form>
    <p class="error" id="error" role="status"></p><button id="logout" class="secondary wide">Abmelden</button></section></aside>
  </div>`);
  const select = p => {
    guess = p;
    document.querySelector('#admin-map').innerHTML = map(content.map, guess);
    mapEvents(select, true);
    document.querySelector('#coordinates').textContent = 'Position: ' + (p.x * 100).toFixed(1) + ' % / ' + (p.y * 100).toFixed(1) + ' %';
  };
  mapEvents(select, true);
  const change = async (endpoint, payload) => {
    if (actionPending) return;
    actionPending = true;
    try { await api('admin/' + endpoint, await payload()); await admin(); }
    catch (error) { errorAt('#error', error); }
    finally { actionPending = false; }
  };
  document.querySelector('#place').onsubmit = event => {
    event.preventDefault();
    change('location', async () => {
      if (!guess) throw new Error('Markiere zuerst den Standort auf der Karte.');
      return { ...guess, name: document.querySelector('#place-name').value, image: await fileData(document.querySelector('#photo').files[0]) };
    });
  };
  document.querySelector('#replace-map').onsubmit = event => {
    event.preventDefault();
    change('map', async () => ({ image: await fileData(document.querySelector('#map-file').files[0]) }));
  };
  document.querySelectorAll('[data-delete]').forEach(btn => btn.onclick = () => {
    if (confirm('Diesen Standort löschen?')) change('delete', () => ({ id: btn.dataset.delete }));
  });
  document.querySelector('#logout').onclick = () => change('logout', () => ({}));
}

async function stats() {
  const { totals, leaders } = await api('stats');
  app.innerHTML = `<section class="intro"><div class="eyebrow">${svg('chart')} COMMUNITY</div><h1>Spieler<em>statistiken</em></h1><p>Ergebnisse aus abgeschlossenen Partien.</p></section>
    <div class="stat-grid">${[['Partien', totals.games, 'gamepad'], ['Spielteilnahmen', totals.entries, 'users'], ['Punkterekord', totals.record, 'trophy']].map(([label, amount, icon]) => `<div class="panel stat"><div class="square">${svg(icon)}</div><strong>${number(amount)}</strong><span>${label}</span></div>`).join('')}</div>
    <section class="panel lobby-panel"><h2>Bestenliste</h2>${leaders.length ? `<table><thead><tr><th>Spieler</th><th>Modus</th><th>Punkte</th><th>Ergebnis</th></tr></thead><tbody>${leaders.map(row => `<tr><td>${safe(row.name)}</td><td>${safe(modes[row.mode][0])}</td><td>${number(row.score)}</td><td>${row.won ? 'Sieg' : 'Teilnahme'}</td></tr>`).join('')}</tbody></table>` : '<p class="subtle">Hier erscheinen die Ergebnisse nach der ersten abgeschlossenen Partie.</p>'}</section>`;
}
try {
  if (locationPath === '/setup') await admin();
  else if (locationPath === '/statistiken') {
    document.querySelector('#nav-stats').classList.add('active');
    await stats();
  } else {
    document.querySelector('#nav-play').classList.add('active');
    home();
    api('meta').then(meta => {
      mapSource = meta.map;
      const preview = document.querySelector('#home-map');
      if (preview) { preview.innerHTML = map(mapSource, guess); bindHomeMap(); }
    }).catch(() => {});
    await sync();
    setInterval(sync, 1200);
    setInterval(updateTimer, 250);
  }
} catch (error) {
  app.innerHTML = '<section class="intro"><h1>Astro<em>Geo</em></h1><p role="status">' + safe(error.message) + '</p></section>';
}
