const { executeHttpRequest } = require('@sap-cloud-sdk/http-client');
const { getDestination } = require('@sap-cloud-sdk/connectivity');
const mockSuppliers = require('../../test/mocks/suppliers.json');
const mockQuestionnaires = require('../../test/mocks/questionnaires.json');

const MOCK_MODE = process.env.MOCK_MODE !== 'false';

/**
 * Wraps the Supplier Data API with Pagination (searchSupplier /
 * vendorDataRequests, queryQuestionnaireDetails, qna). This is where the
 * declared / structured questionnaire values come from — the numbers and
 * text the supplier typed into the form, as opposed to what's inside their
 * uploaded attachments.
 *
 * Like ariba-approval-client.js, this talks to Ariba through a BTP
 * destination rather than a base URL + OAuth secret in process env.
 * Configure a destination named by ARIBA_SUPPLIER_DESTINATION (default
 * "ARIBA_SUPPLIER_API") with Authentication: OAuth2ClientCredentials and
 * custom properties apiKey, realm — the Supplier Data API uses its own
 * application key even though it can share the OAuth client with the
 * Approval API.
 */
class AribaSupplierClient {
  constructor() {
    this.destinationName = process.env.ARIBA_SUPPLIER_DESTINATION || 'ARIBA_SUPPLIER_API';
  }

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

  async _requestContext() {
    const destination = await this._destination();
    const apiKey = destination.apiKey || destination.originalProperties?.apiKey || process.env.ARIBA_SUPPLIER_API_KEY;
    const realm = destination.realm || destination.originalProperties?.realm || process.env.ARIBA_REALM;
    return {
      destination,
      headers: { apiKey, 'Content-Type': 'application/json' },
      params: { realm }
    };
  }

  /** Looks a supplier up by SM vendor id to get country/address for filtering. */
  async getSupplierBySmVendorId(smVendorId) {
    if (MOCK_MODE) {
      return mockSuppliers.find(s => s.smVendorId === smVendorId) || null;
    }
    const { destination, headers, params } = await this._requestContext();
    const { data } = await executeHttpRequest(destination, {
      method: 'post',
      url: '/searchSupplier',
      headers,
      params,
      data: { smVendorIds: [smVendorId], outputFormat: 'JSON', withQuestionnaire: true }
    });
    const rec = (data.results || [])[0];
    if (!rec) return null;
    return {
      smVendorId,
      name: rec.name,
      country: rec.country || rec.address?.country,
      questionnaireIds: rec.questionnaireIds || []
    };
  }

  /** Retrieves the full field-by-field content of one questionnaire. */
  async getQuestionnaireDetails(smVendorId, questionnaireId) {
    if (MOCK_MODE) {
      return mockQuestionnaires[questionnaireId] || { fields: [] };
    }
    const { destination, headers, params } = await this._requestContext();
    const { data } = await executeHttpRequest(destination, {
      method: 'post',
      url: '/queryQuestionnaireDetails',
      headers,
      params,
      data: { smVendorId, questionnaireId }
    });
    // Normalize Ariba's question/answer shape into a flat field list.
    const fields = (data.questions || []).map(q => ({
      fieldKey: q.uniqueName || q.id,
      label: q.questionText || q.label,
      value: q.answer?.value ?? q.answer,
      attachmentId: q.answer?.attachmentId || null
    }));
    return { fields };
  }
}

module.exports = AribaSupplierClient;
