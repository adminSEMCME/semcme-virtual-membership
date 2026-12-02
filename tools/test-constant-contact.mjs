import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHmac, createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createConstantContactAuth } from '../data/constant-contact-auth.js';

const memory = new DatabaseSync(':memory:');
memory.exec('CREATE TABLE settings (key TEXT PRIMARY KEY,value TEXT)');
const statement = sql => memory.prepare(sql.replace(/\$\d+/g, '?'));
const adapter = { get: async (sql, args = []) => statement(sql).get(...args), run: async (sql, args = []) => statement(sql).run(...args) };
const getSetting = async key => JSON.parse(memory.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value || 'null');
const setSetting = async (key, value) => memory.prepare('INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, JSON.stringify(value));
let exchanges = 0;
let rejectRefresh = false;
const response = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const options = { db: adapter, getSetting, setSetting, clientId: 'test', clientSecret: 'test', redirectUri: 'https://example.org/callback', initialTokens: {}, fetchImpl: async (_, request) => {
  exchanges++;
  assert.equal(request.body.get('refresh_token'), 'refresh-1');
  await new Promise(resolve => setTimeout(resolve, 10));
  return rejectRefresh ? response({ error: 'invalid_grant' }, 400) : response({ access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 86400 });
} };
await setSetting('constant_contact_tokens', { accessToken: 'access-1', refreshToken: 'refresh-1', expiresAt: 1 });
const instanceA = createConstantContactAuth(options), instanceB = createConstantContactAuth(options);
assert.deepEqual(await Promise.all([instanceA.token(), instanceB.token(), instanceA.token()]), ['access-2', 'access-2', 'access-2']);
assert.equal(exchanges, 1, 'concurrent instances must refresh only once');
assert.ok((await getSetting('constant_contact_tokens')).expiresAt > Date.now());
assert.equal(await instanceB.token('access-1'), 'access-2', 'a late 401 must reuse the latest saved token');
await setSetting('constant_contact_tokens', { accessToken: 'reconnected', refreshToken: 'new-refresh', expiresAt: Date.now() + 86400000 });
assert.equal(await instanceA.token(), 'reconnected', 'a warm instance must see another admin reconnect');
await setSetting('constant_contact_tokens', { accessToken: 'access-1', refreshToken: 'refresh-1' });
assert.equal(await instanceB.token(), 'access-2', 'legacy tokens without an expiry must renew automatically');
await setSetting('constant_contact_tokens', { accessToken: 'access-1', refreshToken: 'refresh-1', expiresAt: 1 });
rejectRefresh = true;
await assert.rejects(instanceA.token(), /integration owner/);
assert.equal((await getSetting('constant_contact_tokens')).refreshToken, 'refresh-1', 'failed refresh must retain saved credentials');
memory.close();

const directory = await mkdtemp(join(tmpdir(), 'vm-cc-test-'));
Object.assign(process.env, {
  VERCEL: '1', NODE_ENV: 'test', DATABASE_URL: '', POSTGRES_URL: '', SQLITE_DATABASE_PATH: join(directory, 'test.db'),
  COOKIE_SECRET: 'cc-test-secret', ADMIN_PASSWORD: 'test-password', GLOBAL_ADMIN_PASSWORD: '', ADMIN_USERNAME: '', GLOBAL_ADMIN_USERNAME: '',
  CONSTANT_CONTACT_ACCESS_TOKEN: '', CONSTANT_CONTACT_REFRESH_TOKEN: '', CONSTANT_CONTACT_CLIENT_ID: 'test-client', CONSTANT_CONTACT_CLIENT_SECRET: 'test-secret',
  CONSTANT_CONTACT_VIRTUAL_MEMBERSHIP_LIST_ID: process.argv.includes('--list-id') ? 'members-list' : '', CONSTANT_CONTACT_VIRTUAL_MEMBERSHIP_LIST_NAME: 'SEMCME Virtual Members (ALL Contacts)',
  CONSTANT_CONTACT_REDIRECT_URI: 'http://localhost/api/admin/constant-contact/callback', CRON_SECRET: 'test-cron',
});
const realFetch = globalThis.fetch;
let mode = 'normal';
let wrongList = true;
let currentAccess = 'saved-access';
let tokenCalls = 0;
const liveEmails = new Set(['keep@example.org', 'removed@example.org', 'second@example.org']);
const contact = email => ({ contact_id: email.split('@')[0], email_address: { address: email }, first_name: 'Test', institution: 'Example Institution' });
globalThis.fetch = async (input, request = {}) => {
  const url = new URL(input);
  if (url.hostname === 'authz.constantcontact.com') {
    tokenCalls++;
    currentAccess = `token-${tokenCalls}`;
    return response({ access_token: currentAccess, refresh_token: `refresh-${tokenCalls}`, expires_in: 86400 });
  }
  assert.equal(url.hostname, 'api.cc.email', 'tests must not call external services');
  assert.equal(request.headers.Authorization, `Bearer ${currentAccess}`);
  if (url.pathname === '/v3/contact_lists') return response({ lists: [{ list_id: 'members-list', name: wrongList ? 'Unrelated list' : 'SEMCME Virtual Members (ALL Contacts)' }] });
  if (url.pathname === '/v3/contact_lists/members-list') return response({ list_id: 'members-list', name: wrongList ? 'Unrelated list' : 'SEMCME Virtual Members (ALL Contacts)' });
  if (url.pathname === '/v3/segments') return mode === 'segment-error' ? response({}, 503) : response({ segments: [] });
  if (url.pathname === '/v3/contacts') {
    assert.equal(url.searchParams.get('status'), null, 'deleted contacts must not be requested');
    if (url.searchParams.has('email')) {
      if (mode === 'membership-outage') return response({}, 503);
      const email = url.searchParams.get('email');
      return response({ contacts: liveEmails.has(email) ? [contact(email)] : [] });
    }
    if (mode === 'malformed') return response({});
    if (mode === 'empty') return response({ contacts: [] });
    if (url.searchParams.has('cursor')) {
      if (mode === 'page-error') return response({}, 503);
      if (mode === 'page-limit') return response({ contacts: [], _links: { next: { href: '/v3/contacts?cursor=more' } } });
      return response({ contacts: [contact('second@example.org')] });
    }
    return response({ contacts: [contact('keep@example.org')], _links: { next: { href: '/v3/contacts?cursor=more' } } });
  }
  if (url.pathname.startsWith('/v3/contacts/')) {
    if (mode === 'detail-error') return response({}, 503);
    const id = url.pathname.split('/').pop();
    return response(contact(`${id}@example.org`));
  }
  throw new Error(`Unexpected mocked endpoint: ${url.pathname}`);
};
let server;
let database;
try {
  const { default: handler } = await import('../server.js');
  database = new DatabaseSync(process.env.SQLITE_DATABASE_PATH);
  const set = (key, value) => database.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, JSON.stringify(value));
  set('virtual_hero_synced_at', Date.now());
  set('virtual_hero_events', []);
  database.prepare("INSERT INTO members(email,cc_status) VALUES ('keep@example.org','constant_contact_list'),('removed@example.org','constant_contact_list')").run();
  server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = await realFetch(base + '/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'test-password' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const call = (path, method = 'GET', headers = {}) => realFetch(base + path, { method, redirect: 'manual', headers: { cookie, ...headers } });
  assert.equal((await call('/api/admin/sync-members', 'POST', { cookie: '' })).status, 401);
  assert.equal((await (await call('/api/config')).json()).constantContactConfigured, false);
  const connect = await call('/api/admin/constant-contact/connect');
  const location = new URL(connect.headers.get('location'));
  assert.match(location.searchParams.get('scope'), /offline_access/);
  const state = location.searchParams.get('state');
  const stateCookie = connect.headers.get('set-cookie').split(';')[0];
  const invalidCallback = await call('/api/admin/constant-contact/callback?code=test-code&state=wrong', 'GET', { cookie: `${cookie}; ${stateCookie}` });
  assert.equal(invalidCallback.headers.get('location'), '/admin.html?cc=failed');
  assert.equal(tokenCalls, 0, 'invalid OAuth state must not change the shared connection');
  const callback = await call(`/api/admin/constant-contact/callback?code=test-code&state=${state}`, 'GET', { cookie: `${cookie}; ${stateCookie}` });
  assert.equal(callback.headers.get('location'), '/admin.html?cc=connected');
  assert.equal((await (await call('/api/config')).json()).constantContactConfigured, true, 'stored OAuth tokens work without token environment variables');
  assert.equal((await call('/api/cron/refresh-constant-contact')).status, 401);
  const saved = JSON.parse(database.prepare("SELECT value FROM settings WHERE key='constant_contact_tokens'").get().value);
  set('constant_contact_tokens', { ...saved, expiresAt: 1 });
  assert.equal((await call('/api/cron/refresh-constant-contact', 'GET', { authorization: 'Bearer test-cron' })).status, 200);
  assert.equal(tokenCalls, 2, 'scheduled renewal refreshes an expired shared token');
  assert.equal((await call('/api/admin/sync-members', 'POST')).status, 500, 'never use an unrelated list');
  wrongList = false;
  const member = database.prepare("SELECT id FROM members WHERE email='removed@example.org'").get();
  const value = `member:${member.id}`;
  const memberCookie = `semcme_member=${encodeURIComponent(value + '.' + createHmac('sha256', process.env.COOKIE_SECRET).update(value).digest('base64url'))}`;
  const tokenBody = Buffer.from(JSON.stringify({ email: 'removed@example.org', exp: Date.now() + 900000 })).toString('base64url');
  const oldToken = tokenBody + '.' + createHmac('sha256', process.env.COOKIE_SECRET).update(tokenBody).digest('base64url');
  const oldHash = createHash('sha256').update(oldToken).digest('base64url');
  const insertOldLink = () => database.prepare("INSERT INTO magic_links(member_id,token_hash,expires_at) VALUES (?,?,'2099-01-01')").run(member.id, oldHash);
  insertOldLink();
  const verifyOldLink = () => realFetch(base + '/api/auth/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: oldToken }) });
  assert.equal((await verifyOldLink()).status, 200);
  assert.equal((await (await call('/api/config', 'GET', { cookie: memberCookie })).json()).authenticated, true);
  for (const failure of ['page-error', 'malformed', 'page-limit', 'detail-error']) {
    mode = failure;
    assert.equal((await call('/api/admin/sync-members', 'POST')).status, 500);
    assert.equal(database.prepare("SELECT cc_status FROM members WHERE id=?").get(member.id).cc_status, 'constant_contact_list', 'failed or incomplete reads must not remove anyone');
  }
  database.prepare("INSERT INTO magic_links(member_id,token_hash,expires_at) VALUES (?,'old-link','2099-01-01')").run(member.id);
  mode = 'segment-error';
  liveEmails.delete('removed@example.org');
  const sync = await (await call('/api/admin/sync-members', 'POST')).json();
  assert.equal(sync.synced, 2);
  assert.equal(sync.removed, 1);
  assert.match(sync.warning, /institution/);
  assert.equal(database.prepare('SELECT token_hash FROM magic_links WHERE member_id=?').get(member.id), undefined);
  insertOldLink(); // Simulate a sign-in request that was already in flight when sync removed membership.
  assert.equal((await verifyOldLink()).status, 401, 'an old sign-in link must not resurrect removed membership');
  assert.equal((await (await call('/api/config', 'GET', { cookie: memberCookie })).json()).authenticated, false);
  assert.equal((await call('/api/catalog', 'GET', { cookie: memberCookie })).status, 401);
  const dashboard = await (await call('/api/admin/dashboard')).json();
  assert.deepEqual(dashboard.members.map(m => m.email).sort(), ['keep@example.org', 'second@example.org']);
  mode = 'normal';
  assert.equal((await (await call('/api/admin/sync-members', 'POST')).json()).removed, 0, 'repeated sync is idempotent');
  mode = 'empty';
  assert.equal((await (await call('/api/admin/sync-members', 'POST')).json()).removed, 2, 'a complete, valid empty list removes all former members');
  mode = 'normal';
  assert.equal((await (await call('/api/admin/sync-members', 'POST')).json()).synced, 2, 're-added members return');
  const keepId = database.prepare("SELECT id FROM members WHERE email='keep@example.org'").get().id;
  const keepValue = `member:${keepId}`;
  const keepCookie = `semcme_member=${encodeURIComponent(keepValue + '.' + createHmac('sha256', process.env.COOKIE_SECRET).update(keepValue).digest('base64url'))}`;
  assert.equal((await (await call('/api/auth/session', 'GET', { cookie: keepCookie })).json()).authenticated, true);
  mode = 'membership-outage';
  assert.equal((await call('/api/auth/session', 'GET', { cookie: keepCookie })).status, 503, 'outages must not authorize from a stale local roster');
  assert.equal(database.prepare('SELECT cc_status FROM members WHERE id=?').get(keepId).cc_status, 'constant_contact_list', 'outages must not permanently remove members');
  mode = 'normal';
  liveEmails.delete('keep@example.org');
  assert.equal((await (await call('/api/auth/session', 'GET', { cookie: keepCookie })).json()).authenticated, false, 'CC removal revokes an existing session WITHOUT admin sync');
  assert.equal((await call('/api/library', 'GET', { cookie: keepCookie })).status, 401);
  const deniedLogin = await realFetch(base + '/api/auth/request-link', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'keep@example.org' }) });
  assert.equal(deniedLogin.status, 404, 'a stale roster entry must not allow a new sign-in link');
  console.log('PASS: shared OAuth reconnect, token rotation concurrency, persistence, scheduled renewal, complete paginated member sync, removal, revoked sessions, safe failures, empty lists, and re-addition.');
} finally {
  globalThis.fetch = realFetch;
  if (server) await new Promise(resolve => server.close(resolve));
  database?.close();
}
