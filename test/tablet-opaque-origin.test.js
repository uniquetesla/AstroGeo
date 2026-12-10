import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

const site = 'https://astrogeo.jl-bingo.win';
const opaque = { Origin: 'null', 'Sec-Fetch-Site': 'cross-site' };
const map = 'a'.repeat(48);
const photo = 'b'.repeat(48);

async function start(t, enabled) {
  const dir = await mkdtemp(join(tmpdir(), 'astrogeo-opaque-test-'));
  const child = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, HOST: '127.0.0.1', PORT: '0', DATA_DIR: dir,
      NODE_ENV: 'production', PUBLIC_ORIGIN: site, FRAME_ANCESTORS: '*', ALLOW_NULL_GAME_ORIGIN: enabled ? '1' : '' }
  });
  const closed = once(child, 'close');
  t.after(async () => {
    child.kill();
    await closed;
    await rm(dir, { recursive: true, force: true });
  });
  const port = await Promise.race([
    once(child.stdout, 'data').then(([chunk]) => Number(String(chunk).match(/Port (\d+)/)?.[1])),
    closed.then(([code]) => { throw new Error('Server exited: ' + code); })
  ]);
  assert.ok(port);
  const db = new DatabaseSync(join(dir, 'astrogeo.sqlite'));
  const insertImage = db.prepare('INSERT INTO images VALUES (?, ?, ?)');
  insertImage.run(map, 'image/webp', Buffer.from('map'));
  insertImage.run(photo, 'image/webp', Buffer.from('photo'));
  db.prepare('INSERT INTO config VALUES (?, ?)').run('map', '/media/' + map);
  db.prepare('INSERT INTO locations VALUES (?, ?, ?, ?, ?)').run('place', 'Testort', .5, .5, '/media/' + photo);
  db.prepare('INSERT INTO map_tiles VALUES (?, ?, ?, ?, ?)').run(map, 1024, 0, 0, Buffer.from('tile'));
  db.close();
  return (path, options) => fetch('http://127.0.0.1:' + port + path, options);
}

const post = (body, headers = opaque) => ({
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body)
});
const preflight = (method, headers) => ({
  method: 'OPTIONS', headers: { ...opaque, 'Access-Control-Request-Method': method, 'Access-Control-Request-Headers': headers }
});
function checkCors(response, allowed = true) {
  assert.equal(response.headers.get('access-control-allow-origin'), allowed ? 'null' : null);
  assert.equal(response.headers.get('access-control-allow-credentials'), null);
}

test('opaque game requests require explicit opt-in', async t => {
  const request = await start(t, false);
  const normal = await request('/api/room/create', post({ mode: 'free4all' }, { Origin: site }));
  assert.equal(normal.status, 200);
  checkCors(normal, false);
  const blocked = await request('/api/room/create', post({ mode: 'free4all' }));
  assert.equal(blocked.status, 403);
  checkCors(blocked, false);
  const options = await request('/api/room/create', preflight('POST', 'content-type'));
  assert.equal(options.status, 405);
  checkCors(options, false);
});

test('opt-in supports opaque play and scoped, non-credentialed CORS', async t => {
  const request = await start(t, true);
  async function action(name, data, status = 200) {
    const response = await request('/api/room/' + name, post(data));
    assert.equal(response.status, status);
    checkCors(response);
    return response.json();
  }
  const options = await request('/api/room/create', preflight('POST', 'content-type'));
  assert.equal(options.status, 204);
  checkCors(options);
  assert.equal(options.headers.get('access-control-allow-headers'), 'content-type');
  assert.match(options.headers.get('vary'), /Access-Control-Request-Headers/);
  const badOptions = await request('/api/room/create', preflight('POST', 'content-type, x-extra'));
  assert.equal(badOptions.status, 403);
  checkCors(badOptions, false);
  const foreign = await request('/api/room/create', post({ mode: 'free4all' }, { Origin: 'https://foreign.test' }));
  assert.equal(foreign.status, 403);
  checkCors(foreign, false);
  const unknown = await request('/api/room/unknown', post({}));
  assert.equal(unknown.status, 403);
  checkCors(unknown, false);

  const host = await action('create', { mode: 'free4all' });
  const captain = { code: host.code, player: host.session };
  const joined = await action('join', { code: host.code, name: 'Gast' });
  const guest = { code: host.code, player: joined.session };
  await action('state', { ...guest, player: 'f'.repeat(48) }, 403);
  await action('start', guest, 403);
  await action('kick', { ...guest, target: host.me }, 403);
  await action('settings', { ...captain, mode: '1v1', roundCount: 1, roundTime: 30 });
  await action('kick', { ...captain, target: joined.me });
  await action('state', guest, 403);
  const rejoined = await action('join', { code: host.code, name: 'Gast' });
  const returning = { code: host.code, player: rejoined.session };
  await action('leave', returning);
  await action('join', { code: host.code, name: 'Gast' });

  const lobbyPhoto = host.lobbyPhotos[0];
  const photoOptions = await request(lobbyPhoto, preflight('GET', 'authorization'));
  assert.equal(photoOptions.status, 204);
  assert.equal(photoOptions.headers.get('access-control-allow-headers'), 'authorization');
  checkCors(photoOptions);
  assert.equal((await request(lobbyPhoto, { headers: opaque })).status, 404);
  const auth = { ...opaque, Authorization: 'Bearer ' + host.session };
  const lobbyImage = await request(lobbyPhoto, { headers: auth });
  checkCors(lobbyImage);
  assert.equal(await lobbyImage.text(), 'photo');

  const round = await action('start', captain);
  await action('ready', { ...captain, round: 1 });
  for (const [path, content] of [[round.location.image, 'photo'], [round.map, 'map'], [round.map + '?tile=1024,0,0', 'tile']]) {
    const denied = await request(path, { headers: { ...opaque, Authorization: 'Bearer ' + 'f'.repeat(48) } });
    assert.equal(denied.status, 404);
    const media = await request(path, { headers: auth });
    assert.equal(media.status, 200);
    checkCors(media);
    assert.equal(media.headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.equal(await media.text(), content);
  }
  for (const [path, content] of [['/map-image', 'map'], ['/map-image?tile=1024,0,0', 'tile']]) {
    const asset = await request(path, { headers: opaque });
    checkCors(asset);
    assert.equal(await asset.text(), content);
  }
  for (const path of ['/app.js', '/style.css', '/api/meta', '/api/stats']) {
    const asset = await request(path, { headers: opaque });
    assert.equal(asset.status, 200);
    checkCors(asset);
  }
  for (const [path, options] of [
    ['/api/admin/login', post({ password: 'example' })],
    ['/api/admin/content', { headers: opaque }],
    ['/media/' + photo, { headers: opaque }],
    ['/api/admin/login', preflight('POST', 'content-type')]
  ]) {
    const admin = await request(path, options);
    assert.ok([403, 405].includes(admin.status));
    checkCors(admin, false);
  }
  const setup = await request('/setup', { headers: opaque });
  assert.equal(setup.headers.get('x-frame-options'), 'DENY');
  assert.match(setup.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  checkCors(setup, false);
});
