const axios = require('axios');
const AribaOAuthClient = require('./ariba-oauth-client');
const mock = require('../../test/mocks/pendingApprovables.json');
const mockAttachments = require('../../test/mocks/attachments.json');

const MOCK_MODE = process.env.MOCK_MODE !== 'false'; // defaults to true so the project runs out of the box

/**
 * Wraps the endpoints documented at
 * api.sap.com/api/sourcing_approval_v2 (External Approval API for Sourcing
 * and Supplier Management):
 *   GET  /pendingApprovables
 *   GET  /{entityType}/{entityId}
 *   GET  /{entityType}/{entityId}/attachments/{attachmentId}
 *   POST /{entityType}/{entityId}/actions   (Approve | Deny | DenyWithResubmit)
 */
class AribaApprovalClient {
  constructor() {
    this.baseUrl = process.env.ARIBA_APPROVAL_BASE_URL;   // e.g. https://openapi.ariba.com/api/sourcing-approval/v2/prod
    this.apiKey = process.env.ARIBA_APPROVAL_API_KEY;
    this.realm = process.env.ARIBA_REALM;

    if (!MOCK_MODE) {
      this.oauth = new AribaOAuthClient({
        tokenUrl: process.env.ARIBA_OAUTH_TOKEN_URL,
        clientId: process.env.ARIBA_APPROVAL_CLIENT_ID,
        clientSecret: process.env.ARIBA_APPROVAL_CLIENT_SECRET
      });
    }
  }

  async _headers() {
    const token = await this.oauth.getToken();
    return {
      Authorization: `Bearer ${token}`,
      apiKey: this.apiKey
    };
  }

  /**
   * Returns pending approval tasks. `entityTypes` narrows the request to
   * Supplier Management workflows (registration / qualification) so we
   * don't pull in sourcing-event or contract approvals we don't care about
   * for this process.
   */
  async getPendingApprovables({ entityTypes = [] } = {}) {
    if (MOCK_MODE) {
      return mock.filter(a => entityTypes.length === 0 || entityTypes.includes(a.entityType));
    }

    const { data } = await axios.get(`${this.baseUrl}/pendingApprovables`, {
      headers: await this._headers(),
      params: { realm: this.realm }
    });

    const items = data.approvableDetails || data.items || [];
    return entityTypes.length
      ? items.filter(i => entityTypes.includes(i.entityType))
      : items;
  }

  /** Fetch full detail for a single approvable / entity. */
  async getEntityDetail(entityType, entityId) {
    if (MOCK_MODE) {
      return mock.find(a => a.entityId === entityId) || {};
    }
    const { data } = await axios.get(`${this.baseUrl}/${entityType}/${entityId}`, {
      headers: await this._headers(),
      params: { realm: this.realm }
    });
    return data;
  }

  /**
   * Lists and downloads attachment binaries for an approvable. Returns
   * [{ id, fileName, contentType, buffer }] ready to hand to Document AI.
   */
  async getAttachments(entityType, entityId) {
    if (MOCK_MODE) {
      return mockAttachments[entityId] || [];
    }

    const listResp = await axios.get(`${this.baseUrl}/${entityType}/${entityId}/attachments`, {
      headers: await this._headers(),
      params: { realm: this.realm }
    });
    const attachments = listResp.data.attachments || [];

    const downloaded = [];
    for (const att of attachments) {
      const fileResp = await axios.get(
        `${this.baseUrl}/${entityType}/${entityId}/attachments/${att.id}`,
        {
          headers: await this._headers(),
          params: { realm: this.realm },
          responseType: 'arraybuffer'
        }
      );
      downloaded.push({
        id: att.id,
        fileName: att.fileName,
        contentType: fileResp.headers['content-type'],
        buffer: fileResp.data
      });
    }
    return downloaded;
  }

  /**
   * Approve / Deny / DenyWithResubmit an approval task. DenyWithResubmit
   * maps to "Request additional info" in the Ariba UI and is only valid for
   * Supplier Management approval tasks.
   */
  async postAction(entityType, entityId, action, comment) {
    if (MOCK_MODE) {
      return { status: 'MOCKED', entityId, action, comment };
    }
    const { data } = await axios.post(
      `${this.baseUrl}/${entityType}/${entityId}/actions`,
      { action, comment },
      { headers: await this._headers(), params: { realm: this.realm } }
    );
    return data;
  }
}

module.exports = AribaApprovalClient;
