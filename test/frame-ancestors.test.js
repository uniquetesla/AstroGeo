import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const routes = ['/', '/statistiken', '/setup', '/setup?from=tablet', '/api/meta', '/app.js', '/unbekannt'];
const baseline = ["default-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "form-action 'self'", "base-uri 'none'"];
const denied = "'none'";
const allowed = 'https://nui-game-internal https://cfx-nui-ic-tablet';

for (const [label, setting, publicAncestors] of [
  ['unset', undefined, denied],
  ['allowlist', allowed.replace(' ', ', '), allowed],
  ['wildcard', '*', null],
  ['wildcard mixed with origins', '* ' + allowed, denied],
  ['wildcard hostname', 'https://*.example.test', denied]
]) {
  test('frame policy: ' + label, { timeout: 10_000 }, async t => {
    const data = await mkdtemp(join(tmpdir(), 'astrogeo-frame-'));
    const env = { ...process.env, HOST: '127.0.0.1', PORT: '0', DATA_DIR: data };
    delete env.FRAME_ANCESTORS;
    if (setting !== undefined) env.FRAME_ANCESTORS = setting;
    const server = spawn(process.execPath, ['server.js'], { env });
    const closed = once(server, 'close');
    t.after(async () => {
      server.kill();
      await closed;
      await rm(data, { recursive: true, force: true });
    });
    const port = await Promise.race([
      once(server.stdout, 'data').then(([chunk]) => Number(String(chunk).match(/Port (\d+)/)?.[1])),
      closed.then(([code]) => { throw new Error('Server exited: ' + code); })
    ]);
    assert.ok(port);
    for (const method of ['GET', 'HEAD']) {
      for (const route of routes) {
        const response = await fetch('http://127.0.0.1:' + port + route, { method });
        const directives = response.headers.get('content-security-policy').split('; ');
        const expected = route === '/' || route === '/statistiken' ? publicAncestors : denied;
        assert.deepEqual(directives.filter(directive => directive.startsWith('frame-ancestors')),
          expected === null ? [] : ['frame-ancestors ' + expected], method + ' ' + route);
        assert.equal(response.headers.get('x-frame-options'), expected === denied ? 'DENY' : null, method + ' ' + route);
        assert.deepEqual(directives.filter(directive => !directive.startsWith('frame-ancestors')), baseline);
        assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
        assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin');
        await response.arrayBuffer();
      }
    }
  });
}
