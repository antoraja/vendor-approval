const { executeHttpRequest } = require('@sap-cloud-sdk/http-client');
const { getDestination } = require('@sap-cloud-sdk/connectivity');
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
 *
 * Every call is routed through a BTP destination (see README.md /
 * mta.yaml) instead of a base URL + OAuth client/secret read from process
 * env. Configure a destination named by ARIBA_APPROVAL_DESTINATION
 * (default "ARIBA_APPROVAL_API") in the subaccount with:
 *   - URL: the External Approval API base URL
 *   - Authentication: OAuth2ClientCredentials, with Token Service URL,
 *     Client ID and Client Secret
 *   - Additional Properties: apiKey, realm (Ariba-specific values that
 *     travel alongside OAuth but aren't part of the OAuth flow itself)
 * The SAP Cloud SDK resolves the destination via the bound
 * saudi-vendor-approval-destination service and handles fetching/caching
 * the OAuth token itself — this class never touches a client secret.
 */
class AribaApprovalClient {
  constructor() {
    this.destinationName = process.env.ARIBA_APPROVAL_DESTINATION || 'ARIBA_APPROVAL_API';
  }

  /** Resolves (and caches for the life of this instance) the destination. */
  async _destination() {
    if (this._cachedDestination) return this._cachedDestination;
    const destination = await getDestination({ destinationName: this.destinationName });
    if (!destination) {
      throw new Error(
        `Destination "${this.destinationName}" was not found. Create it in the BTP subaccount ` +
        `(Authentication: OAuth2ClientCredentials, plus custom properties apiKey and realm) before ` +
        `setting MOCK_MODE=false.`
      );
    }
    this._cachedDestination = destination;
    return destination;
  }

  /**
   * Ariba's `apiKey` header and `realm` query param sit alongside OAuth
   * rather than inside it, so they're read from the destination's custom
   * properties (falling back to env vars for local, non-BTP testing).
   */
  async _requestContext() {
    const destination = await this._destination();
    const apiKey = destination.apiKey || destination.originalProperties?.apiKey || process.env.ARIBA_APPROVAL_API_KEY;
    const realm = destination.realm || destination.originalProperties?.realm || process.env.ARIBA_REALM;
    return { destination, headers: { apiKey }, params: { realm } };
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

    const { destination, headers, params } = await this._requestContext();
    const { data } = await executeHttpRequest(destination, {
      method: 'get',
      url: '/pendingApprovables',
      headers,
      params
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
    const { destination, headers, params } = await this._requestContext();
    const { data } = await executeHttpRequest(destination, {
      method: 'get',
      url: `/${entityType}/${entityId}`,
      headers,
      params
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

    const { destination, headers, params } = await this._requestContext();
    const listResp = await executeHttpRequest(destination, {
      method: 'get',
      url: `/${entityType}/${entityId}/attachments`,
      headers,
      params
    });
    const attachments = listResp.data.attachments || [];

    const downloaded = [];
    for (const att of attachments) {
      const fileResp = await executeHttpRequest(destination, {
        method: 'get',
        url: `/${entityType}/${entityId}/attachments/${att.id}`,
        headers,
        params,
        responseType: 'arraybuffer'
      });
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
    const { destination, headers, params } = await this._requestContext();
    const { data } = await executeHttpRequest(destination, {
      method: 'post',
      url: `/${entityType}/${entityId}/actions`,
      headers,
      params,
      data: { action, comment }
    });
    return data;
  }
}

module.exports = AribaApprovalClient;
