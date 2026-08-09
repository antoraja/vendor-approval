const axios = require('axios');
const AribaOAuthClient = require('./ariba-oauth-client');
const mockSuppliers = require('../../test/mocks/suppliers.json');
const mockQuestionnaires = require('../../test/mocks/questionnaires.json');

const MOCK_MODE = process.env.MOCK_MODE !== 'false';

/**
 * Wraps the Supplier Data API with Pagination (searchSupplier /
 * vendorDataRequests, queryQuestionnaireDetails, qna). This is where the
 * declared / structured questionnaire values come from — the numbers and
 * text the supplier typed into the form, as opposed to what's inside their
 * uploaded attachments.
 */
class AribaSupplierClient {
  constructor() {
    this.baseUrl = process.env.ARIBA_SUPPLIER_BASE_URL; // e.g. https://openapi.ariba.com/api/supplier-data/v2/prod
    this.apiKey = process.env.ARIBA_SUPPLIER_API_KEY;
    this.realm = process.env.ARIBA_REALM;

    if (!MOCK_MODE) {
      this.oauth = new AribaOAuthClient({
        tokenUrl: process.env.ARIBA_OAUTH_TOKEN_URL,
        clientId: process.env.ARIBA_SUPPLIER_CLIENT_ID,
        clientSecret: process.env.ARIBA_SUPPLIER_CLIENT_SECRET
      });
    }
  }

  async _headers() {
    const token = await this.oauth.getToken();
    return {
      Authorization: `Bearer ${token}`,
      apiKey: this.apiKey,
      'Content-Type': 'application/json'
    };
  }

  /** Looks a supplier up by SM vendor id to get country/address for filtering. */
  async getSupplierBySmVendorId(smVendorId) {
    if (MOCK_MODE) {
      return mockSuppliers.find(s => s.smVendorId === smVendorId) || null;
    }
    const { data } = await axios.post(
      `${this.baseUrl}/searchSupplier`,
      { smVendorIds: [smVendorId], outputFormat: 'JSON', withQuestionnaire: true },
      { headers: await this._headers(), params: { realm: this.realm } }
    );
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
    const { data } = await axios.post(
      `${this.baseUrl}/queryQuestionnaireDetails`,
      { smVendorId, questionnaireId },
      { headers: await this._headers(), params: { realm: this.realm } }
    );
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
