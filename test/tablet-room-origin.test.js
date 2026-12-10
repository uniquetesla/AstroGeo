import assert from 'node:assert/strict';
import test from 'node:test';

process.env.NODE_ENV = 'production';
process.env.PUBLIC_ORIGIN = 'https://astrogeo.jl-bingo.win';
const { checkMutation } = await import('../security.js');
const origin = process.env.PUBLIC_ORIGIN;
const request = (site, source = origin, type = 'application/json') => ({
  headers: { 'content-type': type, 'sec-fetch-site': site, origin: source, host: 'astrogeo.jl-bingo.win' }
});
const denied = (req, path) => assert.throws(() => checkMutation(req, path), { status: 403 });

test('embedded multiplayer requests from the exact application origin are allowed', () => {
  for (const action of ['create', 'join', 'settings', 'start', 'guess', 'leave']) {
    assert.doesNotThrow(() => checkMutation(request('cross-site'), '/api/room/' + action));
  }
});
test('foreign and opaque origins and non-JSON requests remain blocked', () => {
  for (const source of ['https://foreign.example', 'null', '']) {
    denied(request('cross-site', source), '/api/room/create');
  }
  denied(request('cross-site', origin, 'text/plain'), '/api/room/create');
  denied(request('same-origin', 'https://foreign.example'), '/api/room/create');
});
test('admin and other routes retain cross-site rejection', () => {
  for (const path of ['/api/admin/login', '/api/admin/location', '/api/meta', '/api/room-other/create']) {
    denied(request('cross-site'), path);
  }
  assert.doesNotThrow(() => checkMutation(request('same-origin'), '/api/admin/login'));
});
