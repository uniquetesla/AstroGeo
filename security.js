import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmod, lstat, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

export const fail = (status, message) => Object.assign(new Error(message), { status });
export const token = () => randomBytes(24).toString('hex');
const hash = value => createHash('sha256').update(value).digest();
export const isToken = value => typeof value === 'string' && /^[a-f0-9]{48}$/.test(value);

export async function privateDatabasePath(directory) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const dir = await lstat(directory);
  if (!dir.isDirectory() || (dir.mode & 0o077) || dir.uid !== process.getuid()) {
    throw new Error('DATA_DIR muss ein eigenes Verzeichnis des Dienstbenutzers mit Modus 0700 sein.');
  }
  const database = join(directory, 'astrogeo.sqlite');
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const file = database + suffix;
    const info = await lstat(file).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (!info) continue;
    if (!info.isFile() || info.uid !== process.getuid() || info.nlink !== 1) {
      throw new Error('SQLite-Dateien müssen reguläre Dateien des Dienstbenutzers sein.');
    }
    await chmod(file, 0o600);
  }
  return database;
}

export const secureCookies = process.env.NODE_ENV === 'production' || process.env.COOKIE_SECURE === '1';
function parseOrigin(value) {
  const url = URL.parse(value ?? '');
  if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash || (secureCookies && url.protocol !== 'https:')) return null;
  return url.origin;
}
const publicOrigin = parseOrigin(process.env.PUBLIC_ORIGIN?.trim());
if (process.env.PUBLIC_ORIGIN && !publicOrigin) {
  console.warn('PUBLIC_ORIGIN ist ungültig. Die Origin wird anhand des Host-Headers geprüft.');
}
const cookieName = secureCookies ? '__Host-astro_admin' : 'astro_admin';
const cookieFlags = 'HttpOnly; SameSite=Strict; Path=/' + (secureCookies ? '; Secure' : '');
const adminDigest = process.env.ADMIN_PASSWORD?.length >= 16 ? hash(process.env.ADMIN_PASSWORD) : null;
const admins = new Map();
const counters = new Map();
const idleMs = 30 * 60_000;
const maxAge = 8 * 60 * 60_000;

export function limit(req, res, scope, max, windowMs, identity = req.socket.remoteAddress) {
  const key = scope + ':' + identity;
  const now = Date.now();
  let entry = counters.get(key);
  if (!entry || entry.until <= now) {
    if (!entry && counters.size >= 20_000) throw fail(503, 'Zu viele Anfragen. Bitte versuche es später erneut.');
    entry = { count: 0, until: now + windowMs };
    counters.set(key, entry);
  }
  if (++entry.count > max) {
    res.setHeader('Retry-After', Math.ceil((entry.until - now) / 1000));
    throw fail(429, 'Zu viele Anfragen. Bitte versuche es später erneut.');
  }
  return () => counters.delete(key);
}

export const allowNullGameOrigin = process.env.ALLOW_NULL_GAME_ORIGIN === '1';

const gameActions = new Set([
  'create', 'join', 'settings', 'start', 'ready', 'guess', 'next', 'kick', 'leave', 'state'
]);
export const isGameAction = path => path.startsWith('/api/room/') && gameActions.has(path.slice(10));

export function checkMutation(req, path = '') {
  const type = req.headers['content-type']?.split(';')[0].trim().toLowerCase();
  const origin = req.headers.origin;
  const host = req.headers.host;
  const scheme = secureCookies ? 'https://' : 'http://';
  const expected = publicOrigin || (host && parseOrigin(scheme + host));
  // A same-origin room request can be classified as cross-site inside an external iframe.
  const opaqueRoomRequest = allowNullGameOrigin && isGameAction(path) && origin === 'null';
  const embeddedRoomRequest = isGameAction(path) && (opaqueRoomRequest || (Boolean(expected) && origin === expected));
  if (type !== 'application/json' ||
      (req.headers['sec-fetch-site'] === 'cross-site' && !embeddedRoomRequest) ||
      (origin && origin !== expected && !opaqueRoomRequest)) {
    throw fail(403, 'Anfrage abgelehnt.');
  }
}

function sessionKey(req) {
  const value = req.headers.cookie?.split(';').map(item => item.trim()).find(item => item.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
  return isToken(value) ? hash(value).toString('hex') : null;
}

function localAdmin(req) {
  const loopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
  return secureCookies || (loopback && /^(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$/.test(req.headers.host || ''));
}

export function isAdmin(req) {
  if (!localAdmin(req)) return false;
  const session = admins.get(sessionKey(req));
  const now = Date.now();
  if (!session || session.until <= now || session.idleUntil <= now) return false;
  session.idleUntil = now + idleMs;
  return true;
}

export function login(req, res, password, clearAttempts) {
  if (!localAdmin(req)) throw fail(403, 'Der Admin-Login benötigt HTTPS.');
  if (!adminDigest) throw fail(503, 'Der Admin-Login ist nicht eingerichtet.');
  const supplied = typeof password === 'string' && password.length <= 1024 ? password : '';
  if (!timingSafeEqual(hash(supplied), adminDigest)) throw fail(401, 'Falsches Passwort.');
  clearAttempts();
  admins.delete(sessionKey(req));
  if (admins.size >= 200) throw fail(503, 'Zu viele offene Admin-Sitzungen.');
  const session = token();
  const now = Date.now();
  admins.set(hash(session).toString('hex'), { until: now + maxAge, idleUntil: now + idleMs });
  res.setHeader('Set-Cookie', cookieName + '=' + session + '; ' + cookieFlags + '; Max-Age=' + maxAge / 1000);
}

export function logout(req, res) {
  admins.delete(sessionKey(req));
  res.setHeader('Set-Cookie', cookieName + '=; ' + cookieFlags + '; Max-Age=0');
}

setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of admins) if (now >= entry.until || now >= entry.idleUntil) admins.delete(key);
  for (const [key, entry] of counters) if (now >= entry.until) counters.delete(key);
}, 30_000).unref();
