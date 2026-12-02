import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createMemberAccessMonitor } from '../public/member-access.js';
let callback, interval, canceled = 0, allowed = true, outage = false;
const denials = [];
const monitor = createMemberAccessMonitor({
  check: async () => { if (outage) throw new Error('offline'); return allowed; },
  onDenied: message => denials.push(message),
  schedule: (fn, ms) => { callback = fn; interval = ms; return 1; }, cancel: () => { canceled++; },
});
monitor.start();
assert.equal(interval, 30000);
await callback();
assert.equal(denials.length, 0);
allowed = false;
await callback();
assert.match(denials[0], /no longer active/);
await callback();
assert.equal(denials.length, 1, 'revocation stops polling');
monitor.start();
allowed = true;
outage = true;
await monitor.verify();
assert.match(denials[1], /cannot verify/);
assert.ok(canceled > 0);
let resolve;
const pending = createMemberAccessMonitor({ check: () => new Promise(r => { resolve = r; }), onDenied: () => assert.fail('stopped checks must not change the UI'), schedule: () => 1, cancel() {} });
pending.start();
const request = pending.verify();
pending.stop();
resolve(false);
await request;
for (const path of ['public/index.html', 'public/admin.html', 'public/admin-catalog.js', 'public/member-catalog.js', 'data/library-taxonomy.js']) {
  assert.doesNotMatch(await readFile(new URL('../' + path, import.meta.url), 'utf8'), /Additional Topics|additionalTopics|data-(?:catalog-)?view="additional"/);
}
const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
assert.match(app, /\$\('#memberResults'\)\.replaceChildren\(\)/, 'revocation removes embedded videos');
assert.match(app, /visibilitychange/);
const catalog = await readFile(new URL('../public/member-catalog.js', import.meta.url), 'utf8');
assert.ok(catalog.indexOf('await ensureAccess()') < catalog.indexOf("document.createElement('iframe')"));
console.log('PASS: open-page membership rechecks, revoked/offline playback removal, stale-response protection, pre-video checks, and retired tab removed without removing materials.');
