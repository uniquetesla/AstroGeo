import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createRoundPicker } from './photo-rotation.js';
import { allowNullGameOrigin, checkMutation, fail, isAdmin, isGameAction, isToken, limit, login, logout, privateDatabasePath, secureCookies, token } from './security.js';

process.umask(0o077);
const root = new URL('./', import.meta.url);
const data = process.env.DATA_DIR || fileURLToPath(new URL('./data', root));
const db = new DatabaseSync(await privateDatabasePath(data));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA trusted_schema = OFF;
  PRAGMA secure_delete = ON;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS images (id TEXT PRIMARY KEY, mime TEXT, bytes BLOB);
  CREATE TABLE IF NOT EXISTS map_variants (
    image_id TEXT NOT NULL, size INTEGER NOT NULL, bytes BLOB NOT NULL,
    PRIMARY KEY (image_id, size)
  );
  CREATE TABLE IF NOT EXISTS map_tiles (
    image_id TEXT NOT NULL, size INTEGER NOT NULL, col INTEGER NOT NULL, row INTEGER NOT NULL, bytes BLOB NOT NULL,
    PRIMARY KEY (image_id, size, col, row)
  );
  CREATE TABLE IF NOT EXISTS locations (id TEXT PRIMARY KEY, name TEXT, x REAL, y REAL, image TEXT);
  CREATE TABLE IF NOT EXISTS config (key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE IF NOT EXISTS results (match TEXT, player TEXT, name TEXT, mode TEXT,
    score INTEGER, won INTEGER, played TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (match, player));
`);
const pickRounds = createRoundPicker(db);
const getMap = () => db.prepare("SELECT value FROM config WHERE key='map'").get()?.value || null;
const mapLevels = [512, 1024, 2048, 4096];
const mapSizes = url => url ? db.prepare('SELECT size FROM map_variants WHERE image_id=? ORDER BY size').all(url.slice(7)).map(row => row.size) : [];
const tileSizes = [1024, 2048, 4096, 8192];
const fullScoreRadius = .01;
const tileLevels = map => map ? db.prepare('SELECT size FROM map_tiles WHERE image_id=? GROUP BY size HAVING COUNT(*)=(size/512)*(size/512) ORDER BY size').all(map.slice(7)).map(row => row.size) : [];
const tilesReady = map => Boolean(map && db.prepare('SELECT 1 FROM config WHERE key=?').get('tiles:' + map.slice(7)));
const locations = () => db.prepare('SELECT * FROM locations').all();
const lobbyPhotoSelection = db.prepare('SELECT DISTINCT image FROM locations ORDER BY RANDOM() LIMIT 3');
const rooms = new Map();
const limits = { '1v1': [2, 2], '2v2': [4, 4], free4all: [1, 20] };
const roundTimes = [30, 60, 90, 120];
const maxPreloadTime = 12_000;
const countdownTime = 3_000;
const countLocations = db.prepare('SELECT COUNT(*) AS count FROM locations');
const availableRounds = () => Math.min(20, countLocations.get().count);
const send = (res, status, value) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
};
const point = (body) => ['x', 'y'].every(key => typeof body[key] === 'number' && body[key] >= 0 && body[key] <= 1);
const clean = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
async function input(req, maxBytes) {
  if (Number(req.headers['content-length']) > maxBytes) throw fail(413, 'Die Anfrage ist zu groß.');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      req.destroy();
      throw fail(413, 'Die Anfrage ist zu groß.');
    }
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch { throw fail(400, 'Ungültige Eingabe.'); }
}
function imageUpload(value) {
  const match = typeof value === 'string' && /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(value);
  if (!match) throw fail(400, 'Bitte lade eine PNG-, JPG- oder WebP-Datei hoch.');
  const bytes = Buffer.from(match[2], 'base64');
  const valid = {
    png: bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a',
    jpeg: bytes.subarray(0, 3).toString('hex') === 'ffd8ff',
    webp: bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
  };
  if (!valid[match[1]] || bytes.length > 10 * 1024 * 1024) throw fail(400, 'Ungültiges Bild oder größer als 10 MB.');
  const id = token();
  db.prepare('INSERT INTO images VALUES (?, ?, ?)').run(id, 'image/' + match[1], bytes);
  return '/media/' + id;
}
const roundMedia = (room, kind) => '/round-image/' + room.code + '/' + (room.round + 1) + '/' + kind;
const member = (room, session) => isToken(session) && room?.players.find(p => p.session === session && !p.left);

function state(room, player) {
  const location = room.rounds?.[room.round];
  return { code: room.code, mode: room.mode, phase: room.phase, host: room.host === player.id,
    map: location ? roundMedia(room, 'map') : null, mapSizes: location ? mapSizes(room.map) : [], tileLevels: location ? tileLevels(room.map) : [], round: room.round + 1, total: room.rounds?.length || 0,
    lobbyPhotos: room.phase === 'lobby' ? room.lobbyPhotos.map((_, i) => '/lobby-image/' + room.code + '/' + i) : undefined,
    serverNow: Date.now(), startsAt: room.startsAt, deadline: room.deadline, me: player.id, submitted: !!player.guess,
    settings: { roundCount: room.roundCount, roundTime: room.roundTime, availableRounds: room.phase === 'lobby' ? availableRounds() : undefined },
    players: room.players.map(({ id, name, score, team, guess, roundScore }) => ({
      id, name, score, team, submitted: !!guess, roundScore,
      guess: id === player.id || room.phase === 'reveal' || room.phase === 'finished' ? guess : undefined
    })),
    location: location && {
      image: roundMedia(room, 'photo'),
      ...(room.phase === 'reveal' || room.phase === 'finished' ? { name: location.name, x: location.x, y: location.y } : {})
    }
  };
}
function begin(room) {
  room.phase = 'preparing';
  room.preloadUntil = Date.now() + maxPreloadTime;
  room.startsAt = room.deadline = null;
  room.players.forEach(p => { p.ready = false; p.guess = null; p.roundScore = 0; });
}
function settle(room) {
  if (room.phase !== 'playing') return;
  const location = room.rounds[room.round];
  const finalRound = room.round === room.rounds.length - 1;
  const scores = room.players.map(p => {
    if (!p.guess) return 0;
    const distance = Math.hypot(p.guess.x - location.x, p.guess.y - location.y);
    return distance <= fullScoreRadius + Number.EPSILON ? 5000 : Math.min(4999, Math.round(5000 * Math.exp(-5 * (distance - fullScoreRadius))));
  });
  if (finalRound) {
    const totals = room.players.map((p, index) => p.score + scores[index]);
    const ranking = room.mode === '2v2' ? room.players.map(p => room.players.reduce((sum, member, i) => sum + (member.team === p.team ? totals[i] : 0), 0)) : totals;
    db.exec('BEGIN');
    try {
      const insert = db.prepare('INSERT INTO results (match, player, name, mode, score, won) VALUES (?, ?, ?, ?, ?, ?)');
      room.players.forEach((p, i) => insert.run(room.id, p.id, p.name, room.mode, totals[i], Number(ranking[i] === Math.max(...ranking))));
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  room.players.forEach((p, i) => { p.roundScore = scores[i]; p.score += scores[i]; });
  room.phase = finalRound ? 'finished' : 'reveal';
  room.startsAt = room.deadline = null;
}
function advanceRound(room, now = Date.now()) {
  if (room.phase === 'preparing' && (now >= room.preloadUntil || room.players.every(p => p.left || p.ready))) {
    room.phase = 'countdown';
    room.startsAt = now + countdownTime;
    room.deadline = room.startsAt + room.roundTime * 1000;
  }
  if (room.phase === 'countdown' && now >= room.startsAt) room.phase = 'playing';
  if (room.phase === 'playing' && (now >= room.deadline || room.players.every(p => p.left || p.guess))) settle(room);
}
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    if (now - room.updated > 12 * 60 * 60 * 1000) rooms.delete(code);
    else {
      try { advanceRound(room, now); } catch (error) { console.error(error); }
    }
  }
}, 250).unref();

async function api(req, res, path) {
  const post = req.method === 'POST';
  const get = req.method === 'GET';
  if (!post && !get) throw fail(405, 'Methode nicht erlaubt.');
  if (post) checkMutation(req, path);
  if (path === '/api/admin/login' && post) {
    const clearAttempts = limit(req, res, 'login', 5, 15 * 60_000);
    const { password } = await input(req, 4096);
    login(req, res, password, clearAttempts);
    return send(res, 200, { ok: true });
  }
  if (path === '/api/stats' && get) {
    limit(req, res, 'stats', 120, 60_000);
    const totals = db.prepare('SELECT COUNT(DISTINCT match) AS games, COUNT(*) AS entries, COALESCE(MAX(score), 0) AS record FROM results').get();
    const leaders = db.prepare('SELECT name, mode, score, won FROM results ORDER BY score DESC, played DESC, match, player LIMIT 20').all();
    return send(res, 200, { totals, leaders });
  }
  if (path.startsWith('/api/admin/')) {
    if (!isAdmin(req)) throw fail(401, 'Bitte melde dich an.');
    limit(req, res, 'admin', 120, 60_000);
    const upload = ['/api/admin/map', '/api/admin/location', '/api/admin/location/edit', '/api/admin/map-variants', '/api/admin/map-tiles'].includes(path);
    const body = post ? await input(req, upload ? 14 * 1024 * 1024 : 4096) : {};
    if (path === '/api/admin/logout' && post) {
      logout(req, res);
      return send(res, 200, { ok: true });
    }
    if (path === '/api/admin/stats/reset' && post) {
      if (body.confirm !== true) throw fail(400, 'Bestätige das Zurücksetzen der Statistiken.');
      const { changes } = db.prepare('DELETE FROM results').run();
      return send(res, 200, { deleted: changes });
    }
    if (path === '/api/admin/content' && get) {
      const map = getMap();
      return send(res, 200, { map, mapSizes: mapSizes(map), tileLevels: tileLevels(map), tilesReady: tilesReady(map), fullScoreRadius, locations: locations() });
    }
    if (path === '/api/admin/map-variants' && post) {
      const map = getMap();
      if (!map || map !== body.map) throw fail(409, 'Die Spielkarte wurde zwischenzeitlich geändert.');
      const variants = body.variants;
      if (!Array.isArray(variants) || !variants.length || variants.length > mapLevels.length ||
          new Set(variants.map(item => item?.size)).size !== variants.length) throw fail(400, 'Ungültige Kartenauflösungen.');
      const images = variants.map(item => {
        const match = typeof item?.image === 'string' && /^data:image\/webp;base64,([A-Za-z0-9+/=]+)$/.exec(item.image);
        if (!mapLevels.includes(item?.size) || !match) throw fail(400, 'Ungültige Kartenauflösung.');
        const bytes = Buffer.from(match[1], 'base64');
        if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP') throw fail(400, 'Ungültiges Kartenbild.');
        return { size: item.size, bytes };
      });
      const insert = db.prepare('INSERT INTO map_variants VALUES (?, ?, ?) ON CONFLICT(image_id, size) DO NOTHING');
      db.exec('BEGIN');
      try {
        for (const image of images) insert.run(map.slice(7), image.size, image.bytes);
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      return send(res, 200, { sizes: mapSizes(map) });
    }
    if (path === '/api/admin/map-tiles' && post) {
      const map = getMap();
      if (!map || map !== body.map) throw fail(409, 'Die Spielkarte wurde zwischenzeitlich geändert.');
      const { size, tiles } = body;
      const count = size / 512;
      if (!tileSizes.includes(size) || !Array.isArray(tiles) || !tiles.length || tiles.length > 12) throw fail(400, 'Ungültige Kartenkacheln.');
      const images = tiles.map(tile => {
        if (!tile || ![tile.col, tile.row].every(value => Number.isInteger(value) && value >= 0 && value < count)) throw fail(400, 'Ungültige Kartenkachel.');
        const match = typeof tile.image === 'string' && /^data:image\/webp;base64,([A-Za-z0-9+/=]+)$/.exec(tile.image);
        const bytes = match && Buffer.from(match[1], 'base64');
        if (!bytes || bytes.length > 512 * 1024 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP') throw fail(400, 'Ungültiges Kachelbild.');
        return { col: tile.col, row: tile.row, bytes };
      });
      const id = map.slice(7);
      const insert = db.prepare('INSERT INTO map_tiles VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING');
      db.exec('BEGIN');
      try {
        for (const tile of images) insert.run(id, size, tile.col, tile.row, tile.bytes);
        if (body.complete === true) {
          if (!tileLevels(map).includes(size)) throw fail(409, 'Die Kartenstufe ist noch nicht vollständig.');
          db.prepare("INSERT INTO config VALUES (?, '1') ON CONFLICT DO NOTHING").run('tiles:' + id);
        }
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      return send(res, 200, { ok: true });
    }
    if (path === '/api/admin/map' && post) {
      if (locations().length) throw fail(409, 'Lösche zuerst die Orte, damit keine alten Koordinaten auf die neue Karte übertragen werden.');
      const map = imageUpload(body.image);
      db.prepare("INSERT INTO config VALUES ('map', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(map);
      return send(res, 200, { map });
    }
    if (post && ['/api/admin/location', '/api/admin/location/edit'].includes(path)) {
      if (!getMap()) throw fail(409, 'Lade zuerst eine Spielkarte hoch.');
      const name = clean(body.name, 80);
      if (!name || !point(body)) throw fail(400, 'Gib einen Namen ein und markiere den Ort auf der Karte.');
      if (path.endsWith('/edit')) {
        const original = db.prepare('SELECT image FROM locations WHERE id=?').get(typeof body.id === 'string' ? body.id : '');
        if (!original) throw fail(404, 'Der Standort wurde nicht gefunden.');
        const image = body.image === undefined ? original.image : imageUpload(body.image);
        db.prepare('UPDATE locations SET name=?, x=?, y=?, image=? WHERE id=?').run(name, body.x, body.y, image, body.id);
        return send(res, 200, { ok: true });
      }
      const image = imageUpload(body.image);
      db.prepare('INSERT INTO locations VALUES (?, ?, ?, ?, ?)').run(token(), name, body.x, body.y, image);
      return send(res, 201, { ok: true });
    }
    if (path === '/api/admin/delete' && post) {
      db.prepare('DELETE FROM locations WHERE id=?').run(clean(body.id, 48));
      return send(res, 200, { ok: true });
    }
    throw fail(404, 'Unbekannte Aktion.');
  }

  if (path === '/api/meta' && get) {
    limit(req, res, 'meta', 180, 60_000);
    const map = getMap();
    const sizes = mapSizes(map);
    const [preview] = sizes;
    return send(res, 200, {
      map: map ? '/map-image' + (preview ? '?size=' + preview : '') : null,
      mapSizes: sizes, tileLevels: tileLevels(map)
    });
  }
  if (!path.startsWith('/api/room/')) throw fail(404, 'Unbekannte Aktion.');
  if (!post) throw fail(405, 'Methode nicht erlaubt.');
  const admission = path === '/api/room/create' || path === '/api/room/join';
  if (admission) limit(req, res, 'admission', 45, 60_000);
  else limit(req, res, 'room-ip', 3000, 60_000);
  const body = await input(req, 4096);

  let room = rooms.get(clean(body.code, 4).toUpperCase());
  if (path === '/api/room/create' && post) {
    if (typeof body.mode !== 'string' || !Object.hasOwn(limits, body.mode)) throw fail(400, 'Wähle einen Spielmodus.');
    if (rooms.size >= 2000) throw fail(503, 'Derzeit sind alle Lobbyplätze belegt.');
    let code;
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    do { code = Array.from({ length: 4 }, () => alphabet[randomInt(alphabet.length)]).join(''); } while (rooms.has(code));
    room = {
      id: token(), code, mode: body.mode, phase: 'lobby', players: [], kicked: new Set(),
      lobbyPhotos: lobbyPhotoSelection.all().map(row => row.image),
      round: 0, roundCount: Math.max(1, Math.min(5, availableRounds())), roundTime: 60, updated: Date.now()
    };
    rooms.set(code, room);
  }
  if (!room) throw fail(404, 'Dieser Raumcode wurde nicht gefunden.');
  if (post && ['/api/room/create', '/api/room/join'].includes(path)) {
    if (room.phase !== 'lobby') throw fail(409, 'Diese Partie hat bereits begonnen.');
    if (room.players.length >= limits[room.mode][1]) throw fail(409, 'Diese Lobby ist voll.');
    const player = { id: token(), session: token(), name: clean(body.name, 24) || 'Spieler ' + (room.players.length + 1), score: 0, team: room.mode === '2v2' ? (room.players.filter(p => p.team === 1).length <= room.players.filter(p => p.team === 2).length ? 1 : 2) : null };
    room.players.push(player);
    room.host ||= player.id;
    room.updated = Date.now();
    return send(res, 200, { ...state(room, player), session: player.session });
  }
  if (post && room.kicked.has(body.player)) throw fail(403, 'Der Lobbyhost hat dich aus dem Raum entfernt.');
  const player = member(room, body.player);
  if (!player) throw fail(403, 'Du bist kein Mitglied dieser Lobby.');
  limit(req, res, 'member', 120, 60_000, player.session);
  advanceRound(room);
  if (path === '/api/room/settings') {
    if (room.host !== player.id) throw fail(403, 'Nur der Host kann die Lobby-Einstellungen ändern.');
    if (room.phase !== 'lobby') throw fail(409, 'Die Partie hat bereits begonnen.');
    const { mode, roundCount, roundTime } = body;
    if (typeof mode !== 'string' || !Object.hasOwn(limits, mode)) throw fail(400, 'Wähle einen Spielmodus.');
    if (room.players.length > limits[mode][1]) throw fail(409, 'Für diesen Spielmodus sind zu viele Spieler in der Lobby.');
    if (!Number.isInteger(roundCount) || roundCount < 1 || roundCount > Math.max(1, availableRounds())) {
      throw fail(400, 'Wähle eine Rundenzahl passend zu den verfügbaren Standorten (maximal 20).');
    }
    if (!roundTimes.includes(roundTime)) throw fail(400, 'Wähle eine gültige Rundenzeit.');
    if (room.mode !== mode) {
      room.players.forEach((member, index) => { member.team = mode === '2v2' ? index % 2 + 1 : null; });
      room.mode = mode;
    }
    room.roundCount = roundCount;
    room.roundTime = roundTime;
  } else if (path === '/api/room/start') {
    if (room.host !== player.id || room.phase !== 'lobby') throw fail(403, 'Nur der Host kann die Partie starten.');
    if (room.players.length < limits[room.mode][0]) throw fail(409, 'Es fehlen noch Spieler.');
    const pool = locations();
    const map = getMap();
    if (!map || !pool.length) throw fail(409, 'Für eine Partie muss der Admin eine Karte und mindestens einen Standort hinterlegen.');
    if (pool.length < room.roundCount) throw fail(409, 'Es gibt inzwischen weniger Standorte. Passe die Rundenzahl in den Lobby-Einstellungen an.');
    room.rounds = pickRounds(pool, room.roundCount, room.lobbyPhotos);
    room.map = map;
    begin(room);
  } else if (path === '/api/room/ready') {
    if (body.round !== room.round + 1 || !['preparing', 'countdown', 'playing'].includes(room.phase)) throw fail(409, 'Diese Runde ist nicht mehr aktuell.');
    player.ready = true;
    advanceRound(room);
  } else if (path === '/api/room/guess') {
    if (room.phase !== 'playing' || (body.round !== undefined && body.round !== room.round + 1) || player.guess || !point(body)) {
      throw fail(409, 'Dieser Tipp kann nicht abgegeben werden.');
    }
    player.guess = { x: body.x, y: body.y };
    advanceRound(room);
  } else if (path === '/api/room/next') {
    if (room.host !== player.id || room.phase !== 'reveal') throw fail(403, 'Nur der Host kann die nächste Runde starten.');
    room.round++;
    begin(room);
  } else if (path === '/api/room/kick') {
    if (room.host !== player.id) throw fail(403, 'Nur der Host kann Spieler entfernen.');
    if (room.phase === 'finished') throw fail(409, 'Die Partie ist bereits beendet.');
    const target = room.players.find(p => p.id === body.target && !p.left);
    if (!target || target === player) throw fail(400, 'Wähle einen anderen Spieler aus dieser Lobby.');
    room.players = room.players.filter(p => p !== target);
    room.kicked.add(target.session);
    advanceRound(room);
  } else if (path === '/api/room/leave') {
    if (room.phase === 'lobby') room.players = room.players.filter(p => p.id !== player.id);
    else player.left = true;
    const remaining = room.players.filter(p => !p.left);
    if (!remaining.length) rooms.delete(room.code);
    else {
      if (room.host === player.id) room.host = remaining[0].id;
      advanceRound(room);
    }
    return send(res, 200, { ok: true });
  } else if (path !== '/api/room/state') throw fail(404, 'Unbekannte Aktion.');
  if (path !== '/api/room/state') room.updated = Date.now();
  return send(res, 200, state(room, player));
}

const files = { '/': ['index.html', 'text/html'], '/setup': ['index.html', 'text/html'], '/statistiken': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/round-map.js': ['round-map.js', 'text/javascript'], '/browser-storage.js': ['browser-storage.js', 'text/javascript'], '/sound.js': ['sound.js', 'text/javascript'], '/map-images.js': ['map-images.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'], '/favicon.svg': ['favicon.svg', 'image/svg+xml'] };
function sendImage(req, res, url, size, tile) {
  const match = /^\/media\/([a-f0-9]{48})$/.exec(url || '');
  const coordinates = tile && /^(1024|2048|4096|8192),(\d{1,2}),(\d{1,2})$/.exec(tile);
  const image = tile !== undefined && tile !== null
    ? match && coordinates && db.prepare("SELECT 'image/webp' AS mime, bytes FROM map_tiles WHERE image_id=? AND size=? AND col=? AND row=?").get(match[1], ...coordinates.slice(1).map(Number))
    : match && (mapLevels.includes(size) &&
    db.prepare("SELECT 'image/webp' AS mime, bytes FROM map_variants WHERE image_id=? AND size=?").get(match[1], size) ||
    db.prepare('SELECT mime, bytes FROM images WHERE id=?').get(match[1]));
  if (!image) throw fail(404, 'Bild fehlt.');
  res.writeHead(200, { 'Content-Type': image.mime, 'Cache-Control': 'private, no-store' });
  res.end(req.method === 'HEAD' ? undefined : image.bytes);
}

function configuredFrameAncestors(value = '') {
  const origins = value.split(/[\s,]+/).filter(Boolean);
  if (!origins.every(origin => /^https?:\/\/(?:[a-z0-9.-]+|\[[0-9a-f:]+\])(?::\d+)?$/.test(origin) &&
      URL.parse(origin)?.origin === origin)) {
    console.warn('FRAME_ANCESTORS enthält keine gültige Liste exakter HTTP(S)-Origins. Einbettung bleibt gesperrt.');
    return [];
  }
  return [...new Set(origins)];
}

const frameSetting = process.env.FRAME_ANCESTORS?.trim();
const allowAllFrames = frameSetting === '*';
const frameAncestors = allowAllFrames ? [] : configuredFrameAncestors(frameSetting);
const publicDocuments = new Set(['/', '/statistiken']);
const contentPolicy = ancestors => [
  "default-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  ...(ancestors ? ['frame-ancestors ' + ancestors] : []),
  "form-action 'self'",
  "base-uri 'none'"
].join('; ');

const publicGameAssets = new Set([
  '/api/meta', '/api/stats', '/map-image', '/app.js', '/round-map.js',
  '/browser-storage.js', '/sound.js', '/map-images.js', '/style.css', '/favicon.svg'
]);
const lobbyImagePath = /^\/lobby-image\/([A-Z0-9]{4})\/([0-2])$/;
const roundImagePath = /^\/round-image\/([A-Z0-9]{4})\/([1-9]\d?)\/(map|photo)$/;

function applyGameCors(req, res, path) {
  if (!allowNullGameOrigin) return false;
  const gameAction = isGameAction(path);
  const protectedImage = lobbyImagePath.test(path) || roundImagePath.test(path);
  if (!gameAction && !protectedImage && !publicGameAssets.has(path)) return false;
  res.setHeader('Vary', req.method === 'OPTIONS' ? 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers' : 'Origin');
  if (req.headers.origin !== 'null') return false;
  const method = gameAction ? 'POST' : 'GET';
  if (req.method === 'OPTIONS') {
    const allowedHeader = gameAction ? 'content-type' : protectedImage ? 'authorization' : null;
    const requestedHeaders = (req.headers['access-control-request-headers'] || '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
    const requestedMethod = req.headers['access-control-request-method'];
    if ((requestedMethod !== method && !(method === 'GET' && requestedMethod === 'HEAD')) ||
        requestedHeaders.some(header => header !== allowedHeader)) throw fail(403, 'Anfrage abgelehnt.');
    res.setHeader('Access-Control-Allow-Origin', 'null');
    res.setHeader('Access-Control-Allow-Methods', gameAction ? 'POST' : 'GET, HEAD');
    if (allowedHeader) res.setHeader('Access-Control-Allow-Headers', allowedHeader);
    res.writeHead(204).end();
    return true;
  }
  if (req.method === method || (method === 'GET' && req.method === 'HEAD')) {
    res.setHeader('Access-Control-Allow-Origin', 'null');
  }
  return false;
}

const server = http.createServer({ requestTimeout: 30_000, headersTimeout: 10_000 }, async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  if (secureCookies) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  res.setHeader('Content-Security-Policy', contentPolicy("'none'"));
  try {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    if (applyGameCors(req, res, path)) return;
    const size = Number(url.searchParams.get('size'));
    const tile = url.searchParams.get('tile');
    if (path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store');
      if (req.headers.origin === 'null' && path.startsWith('/api/admin/')) throw fail(403, 'Anfrage abgelehnt.');
      return await api(req, res, path);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') throw fail(405, 'Methode nicht erlaubt.');
    if (path === '/map-image') {
      limit(req, res, tile === null ? 'map-image' : 'map-tiles', tile === null ? 300 : 600, 60_000);
      return sendImage(req, res, getMap(), size, tile);
    }
    if (path.startsWith('/media/')) {
      res.setHeader('Cache-Control', 'no-store');
      if (req.headers.origin === 'null') throw fail(403, 'Anfrage abgelehnt.');
      if (!isAdmin(req)) throw fail(404, 'Bild fehlt.');
      limit(req, res, tile === null ? 'admin-media' : 'admin-tiles', tile === null ? 180 : 800, 60_000);
      return sendImage(req, res, path, size, tile);
    }
    if (path.startsWith('/lobby-image/')) {
      res.setHeader('Cache-Control', 'no-store');
      const route = lobbyImagePath.exec(path);
      const room = route && rooms.get(route[1]);
      const session = req.headers.authorization?.match(/^Bearer ([a-f0-9]{48})$/)?.[1];
      if (!member(room, session) || room.phase !== 'lobby') throw fail(404, 'Bild fehlt.');
      limit(req, res, 'lobby-media', 40, 60_000, session);
      return sendImage(req, res, room.lobbyPhotos[Number(route[2])]);
    }
    if (path.startsWith('/round-image/')) {
      res.setHeader('Cache-Control', 'no-store');
      const route = roundImagePath.exec(path);
      const room = route && rooms.get(route[1]);
      const session = req.headers.authorization?.match(/^Bearer ([a-f0-9]{48})$/)?.[1];
      if (!member(room, session) || !room.rounds || room.round + 1 !== Number(route[2])) throw fail(404, 'Bild fehlt.');
      const isTile = route[3] === 'map' && tile !== null;
      limit(req, res, isTile ? 'round-tiles' : 'round-media', isTile ? 800 : 120, 60_000, session);
      return route[3] === 'map' ? sendImage(req, res, room.map, size, tile) : sendImage(req, res, room.rounds[room.round].image);
    }
    if (path === '/setup') {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    }
    if (!Object.hasOwn(files, path)) throw fail(404, 'Seite nicht gefunden.');
    const [file, type] = files[path];
    const bytes = await readFile(new URL('public/' + file, root));
    if (publicDocuments.has(path) && (allowAllFrames || frameAncestors.length)) {
      res.removeHeader('X-Frame-Options');
      res.setHeader('Content-Security-Policy', contentPolicy(frameAncestors.join(' ')));
    }
    res.writeHead(200, { 'Content-Type': type + (type.startsWith('text/') ? '; charset=utf-8' : '') });
    res.end(req.method === 'HEAD' ? undefined : bytes);
  } catch (error) {
    if (!error.status) console.error(error);
    if (!res.headersSent) send(res, error.status || 500, { error: error.status ? error.message : 'Interner Serverfehler.' });
  }
});
server.listen(Number(process.env.PORT ?? 3000), process.env.HOST || '127.0.0.1', () => console.log('AstroGeo läuft auf Port ' + server.address().port));
