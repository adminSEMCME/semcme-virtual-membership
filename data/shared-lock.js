import { randomUUID } from 'node:crypto';

// Database-backed leases coordinate separate serverless instances, not just one process.
export async function withSharedLock(db, name, work, { waitMs = 25000, leaseMs = 90000 } = {}) {
  const key = `lock:${name}`;
  const deadline = Date.now() + waitMs;
  let value;
  while (true) {
    const row = await db.get('SELECT value FROM settings WHERE key=$1', [key]);
    const previous = row?.value;
    const expired = !previous || Number(previous.split(':')[0]) < Date.now();
    if (expired) {
      value = `${Date.now() + leaseMs}:${randomUUID()}`;
      const acquired = row
        ? await db.get('UPDATE settings SET value=$1 WHERE key=$2 AND value=$3 RETURNING key', [value, key, previous])
        : await db.get('INSERT INTO settings (key,value) VALUES ($1,$2) ON CONFLICT(key) DO NOTHING RETURNING key', [key, value]);
      if (acquired) break;
    }
    if (Date.now() >= deadline) throw new Error('Another Constant Contact operation is running. Please try again shortly.');
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  async function renew() {
    if (Number(value.split(':')[0]) <= Date.now()) throw new Error('Constant Contact operation timed out. Please retry.');
    const next = `${Date.now() + leaseMs}:${randomUUID()}`;
    const renewed = await db.get('UPDATE settings SET value=$1 WHERE key=$2 AND value=$3 RETURNING key', [next, key, value]);
    if (!renewed) throw new Error('Constant Contact operation was superseded. Please retry.');
    value = next;
  }
  try { return await work(renew); }
  finally { await db.run('DELETE FROM settings WHERE key=$1 AND value=$2', [key, value]); }
}
