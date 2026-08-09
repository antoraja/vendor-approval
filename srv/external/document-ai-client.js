const axios = require('axios');
const FormData = require('form-data');
const mockExtractions = require('../../test/mocks/extractedFields.json');

const MOCK_MODE = process.env.MOCK_MODE !== 'false';
const PROVIDER = process.env.DOC_AI_PROVIDER || 'MOCK'; // MOCK | SAP_DOX | GOOGLE_DOCAI

/**
 * Thin abstraction over whichever Document AI / OCR service extracts
 * structured fields from a vendor's uploaded attachments (commercial
 * registration, VAT certificate, IBAN letter, etc.). Swap providers by
 * setting DOC_AI_PROVIDER — the rest of the app only ever calls
 * extractFields() and doesn't care which engine answered.
 *
 * Bilingual Arabic/English documents are common for Saudi vendors — verify
 * accuracy on real samples before trusting either provider's default model
 * for that mix; SAP Document Information Extraction and Google Document AI
 * both support custom/trained schemas if the default document type doesn't
 * cover your fields well.
 */
class DocumentAIClient {
  constructor() {
    this.provider = MOCK_MODE ? 'MOCK' : PROVIDER;

    if (this.provider === 'SAP_DOX') {
      this.baseUrl = process.env.DOX_BASE_URL;         // from the DOX service key
      this.uaaUrl = process.env.DOX_UAA_URL;
      this.clientId = process.env.DOX_CLIENT_ID;
      this.clientSecret = process.env.DOX_CLIENT_SECRET;
    }
    if (this.provider === 'GOOGLE_DOCAI') {
      this.endpoint = process.env.GOOGLE_DOCAI_ENDPOINT; // e.g. https://us-documentai.googleapis.com/v1/projects/.../processors/...:process
      this.apiKey = process.env.GOOGLE_DOCAI_API_KEY;
    }
  }

  /**
   * @param attachments [{ id, fileName, contentType, buffer }]
   * @returns { fields: [{ fieldKey, label, value, confidence, sourceAttachment }] }
   */
  async extractFields(attachments) {
    if (this.provider === 'MOCK') {
      return this._mockExtract(attachments);
    }
    if (this.provider === 'SAP_DOX') {
      return this._extractWithDox(attachments);
    }
    if (this.provider === 'GOOGLE_DOCAI') {
      return this._extractWithGoogle(attachments);
    }
    throw new Error(`Unknown DOC_AI_PROVIDER: ${this.provider}`);
  }

  _mockExtract(attachments) {
    const fields = [];
    for (const att of attachments) {
      const extracted = mockExtractions[att.id] || [];
      fields.push(...extracted.map(f => ({ ...f, sourceAttachment: att.fileName })));
    }
    return { fields };
  }

  async _getDoxToken() {
    const basic = Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64');
    const { data } = await axios.post(
      `${this.uaaUrl}/oauth/token`,
      null,
      { params: { grant_type: 'client_credentials' }, headers: { Authorization: `Basic ${basic}` } }
    );
    return data.access_token;
  }

  async _extractWithDox(attachments) {
    const token = await this._getDoxToken();
    const fields = [];

    for (const att of attachments) {
      const form = new FormData();
      form.append('file', att.buffer, att.fileName);
      // documentType should match a DOX schema you've trained/enabled,
      // e.g. a custom schema for Saudi commercial registration certificates.
      form.append('options', JSON.stringify({ documentType: 'custom', clientId: 'saudi-vendor-approval' }));

      const submit = await axios.post(`${this.baseUrl}/document/jobs`, form, {
        headers: { Authorization: `Bearer ${token}`, ...form.getHeaders() }
      });
      const jobId = submit.data.id;

      // DOX extraction is async — poll until SUCCESS or FAILED.
      let result;
      for (let attempt = 0; attempt < 20; attempt++) {
        await new Promise(r => setTimeout(r, 1500));
        const poll = await axios.get(`${this.baseUrl}/document/jobs/${jobId}`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (poll.data.status === 'DONE') { result = poll.data; break; }
        if (poll.data.status === 'FAILED') throw new Error(`DOX extraction failed for ${att.fileName}`);
      }

      for (const [key, val] of Object.entries(result?.extraction?.headerFields || {})) {
        fields.push({
          fieldKey: key,
          label: key,
          value: val.value,
          confidence: Math.round((val.confidence || 0) * 100),
          sourceAttachment: att.fileName
        });
      }
    }
    return { fields };
  }

  async _extractWithGoogle(attachments) {
    const fields = [];
    for (const att of attachments) {
      const { data } = await axios.post(
        this.endpoint,
        { rawDocument: { content: att.buffer.toString('base64'), mimeType: att.contentType } },
        { headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' } }
      );
      for (const entity of data.document?.entities || []) {
        fields.push({
          fieldKey: entity.type,
          label: entity.type,
          value: entity.mentionText,
          confidence: Math.round((entity.confidence || 0) * 100),
          sourceAttachment: att.fileName
        });
      }
    }
    return { fields };
  }
}

module.exports = DocumentAIClient;
