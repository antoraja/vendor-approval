const axios = require('axios');

/**
 * Handles the OAuth 2.0 client-credentials flow used by every Ariba API.
 * Tokens are cached in memory and refreshed automatically — Ariba tokens
 * are short-lived (about 24 minutes / 1440 seconds), so callers must never
 * cache a token across a full deployment lifetime themselves.
 *
 * Each Ariba API (External Approval API, Supplier Data API, ...) typically
 * requires its own application key even when the OAuth client id/secret are
 * shared, so a separate AribaOAuthClient instance is created per API client.
 */
class AribaOAuthClient {
  constructor({ tokenUrl, clientId, clientSecret }) {
    if (!tokenUrl || !clientId || !clientSecret) {
      throw new Error(
        'AribaOAuthClient requires tokenUrl, clientId and clientSecret. ' +
        'Set them via environment variables — see .env.example.'
      );
    }
    this.tokenUrl = tokenUrl;
    this.clientId = clientId;
    this.clientSecret = clientSecret;
    this._token = null;
    this._expiresAt = 0;
  }

  async getToken() {
    const now = Date.now();
    // Refresh 60s before actual expiry to avoid races with in-flight requests.
    if (this._token && now < this._expiresAt - 60_000) {
      return this._token;
    }

    const basic = Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64');
    const { data } = await axios.post(
      this.tokenUrl,
      null,
      {
        params: { grant_type: 'client_credentials' },
        headers: { Authorization: `Basic ${basic}` }
      }
    );

    this._token = data.access_token;
    const expiresInSeconds = data.expires_in || 1440;
    this._expiresAt = now + expiresInSeconds * 1000;
    return this._token;
  }
}

module.exports = AribaOAuthClient;
