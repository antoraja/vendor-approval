# Saudi vendor approval — CAP service

Speeds up SLP vendor approval for Saudi vendors: instead of manually opening
each attachment and eyeballing it against the questionnaire, this service
pulls the pending approval, downloads the attachments, runs them through
Document AI, and shows the approver a side-by-side comparison so the only
manual work left is the actual decision.

## What's in here

```
db/schema.cds                    Data model (PendingApprovals, ComparisonResult)
srv/approval-service.cds         OData service definition + bound actions
srv/approval-service.js          Handlers wiring everything together
srv/external/
  ariba-oauth-client.js          OAuth client-credentials + token caching
  ariba-approval-client.js       External Approval API (pendingApprovables, attachments, actions)
  ariba-supplier-client.js       Supplier Data API with Pagination (questionnaire fields)
  document-ai-client.js          Pluggable OCR: MOCK | SAP_DOX | GOOGLE_DOCAI
srv/lib/field-comparator.js      Questionnaire-vs-extracted field diff logic
test/mocks/                      Fixture data so the project runs with no credentials
app/index.html                   Minimal test UI (list → compare → decide)
mta.yaml, xs-security.json       Cloud Foundry / BTP deployment descriptors
```

## Run it locally (mock mode, no Ariba access needed)

```bash
npm install
npm run watch
```

Then open `app/index.html` directly in a browser (or serve it with any
static file server) while `cds watch` runs on `localhost:4004`. You'll see
three pending approvals in the fixtures, two Saudi and one German — only the
two Saudi ones should appear in the list, which is the country filter
working. Click "Al Rashid Industrial Supplies LLC" and you'll see a
deliberate mismatch on the CR expiry date, to show what the tool is meant to
catch.

You can also drive it directly:

```bash
curl http://localhost:4004/approval/PendingApprovals
```

## Switching on real Ariba data

1. Register your application(s) on the [SAP Ariba Developer Portal](https://developer.ariba.com/api/)
   and get access enabled by Ariba Customer Support for your site. You need
   **two separate application keys** — one for the External Approval API,
   one for the Supplier Data API with Pagination — even if they share an
   OAuth client.
2. Copy `.env.example` to `.env` and fill in the base URLs, realm, API keys,
   and OAuth client id/secret for both APIs.
3. Set `MOCK_MODE=false`.
4. Confirm the `country` field returned by `searchSupplier` matches what's
   in `ariba-supplier-client.js` (`rec.country || rec.address?.country`) —
   this varies by how your site's address fields are configured, so check a
   real response before trusting the filter.

## Switching on real Document AI

Set `DOC_AI_PROVIDER` to `SAP_DOX` or `GOOGLE_DOCAI` and fill in the
matching credentials in `.env`.

- **SAP Document Information Extraction** is the natural first choice since
  it's native to BTP. The default document-type models may not cover Saudi
  commercial registration certificates or VAT certificates well out of the
  box — plan to train a custom schema on real (anonymized) samples before
  relying on it for a compliance decision.
- **Google Document AI** works too; same caveat applies, and specifically
  check its accuracy on bilingual Arabic/English documents, which is a
  common weak spot for generic OCR models.
- The mock client in `test/mocks/extractedFields.json` shows the shape
  either provider's output gets normalized into, so swapping providers
  doesn't touch `field-comparator.js` or the service handlers.

## Deploying to BTP

```bash
npm install -g mbt
mbt build
cf deploy mta_archives/saudi-vendor-approval_1.0.0.mtar
```

`mta.yaml` provisions XSUAA (two scopes: `Review` and `Decide`), Destination,
and Connectivity service instances. Before going to production:

- Move the Ariba OAuth credentials into the Destination service (type
  `OAuth2ClientCredentials`) instead of raw `.env` values, and update the
  clients to fetch destinations via `@sap-cloud-sdk/connectivity` rather
  than reading `process.env` directly.
- Add a DOX (or your chosen Doc AI) service instance — commented out at the
  bottom of `mta.yaml` — and wire its service key in the same way.
- Assign the `Approver` role (from `xs-security.json`) to whoever should be
  able to call `submitDecision`, and `Viewer` to anyone who should only see
  comparisons. The current handlers don't yet enforce these scopes —
  add `@requires` annotations on the actions in `approval-service.cds`
  once roles are assigned, e.g. `submitDecision @(requires: 'Approver')`.

## Known limitations to fix before production use

- **In-memory context cache**: `approval-service.js` caches entityType/
  entityId/questionnaireId per approvableId in a `Map` so the bound actions
  know what to call. This only works for a single running instance. Scale
  to more than one instance and you need a shared cache (Redis, or re-derive
  the context from the approvableId format if Ariba's IDs encode it).
- **Rate limits & token expiry**: Ariba OAuth tokens expire in ~24 minutes;
  `ariba-oauth-client.js` handles refresh, but the External Approval API
  also has its own rate limits — check current limits on the developer
  portal before running this against a large backlog, and add retry/backoff
  if you're processing many vendors in one pass.
- **No pagination yet**: `getPendingApprovables` and `searchSupplier` both
  support paging on large sites; this project reads a single page. Add
  offset/limit handling once your pending queue is bigger than one page.
- **Comparison matching is exact-ish**: `field-comparator.js` normalizes
  whitespace/case/punctuation but does a straight string match otherwise.
  Dates in different formats (15/03/2027 vs 2027-03-15) will currently show
  as a mismatch even when they're the same date — worth adding a date-aware
  comparator for date fields specifically.
