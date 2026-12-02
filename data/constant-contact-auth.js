import { withSharedLock } from './shared-lock.js';

export function createConstantContactAuth({ db, getSetting, setSetting, clientId, clientSecret, redirectUri, initialTokens, fetchImpl = (...args) => fetch(...args) }) {
  const load = async () => {
    const saved = await getSetting('constant_contact_tokens', null);
    const source = saved || initialTokens;
    const refreshToken = source.refreshToken || source.refresh_token || '';
    // Older saved tokens have no expiry. Renew those once instead of assuming they never expire.
    return { accessToken: source.accessToken || source.access_token || '', refreshToken, expiresAt: Number(source.expiresAt || (refreshToken ? 1 : 0)) };
  };
  const usable = tokens => tokens.accessToken && (!tokens.expiresAt || Date.now() < tokens.expiresAt);
  async function exchange(body, previous, renew) {
    if (!clientId || !clientSecret) throw new Error('Constant Contact client credentials are not configured.');
    const response = await fetchImpl('https://authz.constantcontact.com/oauth2/default/v1/token', {
      method: 'POST', signal: AbortSignal.timeout(20000),
      headers: { Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams(body),
    });
    const data = await response.json();
    if (!response.ok) {
      if (data.error === 'invalid_grant') throw new Error('Constant Contact authorization has expired or was revoked. Ask the integration owner to reconnect once for all admins.');
      throw new Error(`Constant Contact authorization returned ${response.status}. Please retry; if it continues, ask the integration owner to check the app configuration.`);
    }
    if (!data.access_token) throw new Error('Constant Contact did not return an access token. Please retry.');
    const tokens = { accessToken: data.access_token, refreshToken: data.refresh_token || previous.refreshToken || '', expiresAt: Date.now() + Math.max(Number(data.expires_in || 86400) - 300, 60) * 1000 };
    await renew();
    await setSetting('constant_contact_tokens', tokens);
    return tokens.accessToken;
  }
  return {
    async configured() {
      const tokens = await load();
      return Boolean(tokens.accessToken || (tokens.refreshToken && clientId && clientSecret));
    },
    async token(rejectedToken = '') {
      const current = await load();
      if (usable(current) && current.accessToken !== rejectedToken) return current.accessToken;
      return withSharedLock(db, 'constant-contact-token', async renew => {
        // A different instance may have renewed or reconnected while we waited.
        const latest = await load();
        if (usable(latest) && latest.accessToken !== rejectedToken) return latest.accessToken;
        if (!latest.refreshToken) throw new Error('Constant Contact needs to be connected by the integration owner.');
        return exchange({ grant_type: 'refresh_token', refresh_token: latest.refreshToken }, latest, renew);
      });
    },
    authorize(code) {
      return withSharedLock(db, 'constant-contact-token', renew => exchange({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }, {}, renew));
    },
  };
}
