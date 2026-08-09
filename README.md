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
  ariba-approval-client.js       External Approval API (pendingApprovables, attachments, actions)
  ariba-supplier-client.js       Supplier Data API with Pagination (questionnaire fields)
  document-ai-client.js          Pluggable OCR: MOCK | SAP_DOX | GOOGLE_DOCAI
  ariba-oauth-client.js          Deprecated stub — OAuth is now handled by the BTP
                                  destination service; safe to delete
srv/lib/field-comparator.js      Questionnaire-vs-extracted field diff logic
test/mocks/                      Fixture data so the project runs with no credentials
                                  (5 pending approvals: 4 Saudi, 1 German control case)
app/index.html                   Redirects to the Fiori app below (kept for old links)
app/vendor-approval/             Freestyle SAPUI5/Fiori app — list of pending
                                  approvals + questionnaire vs. Document AI
                                  comparison table, with Approve/Deny/Request-info
mta.yaml, xs-security.json       Cloud Foundry / BTP deployment descriptors
```

## Run it locally (mock mode, no Ariba access needed)

All the mock data lives in `test/mocks/*.json` — not `db/data/`, because
`PendingApprovals` is `@cds.persistence.skip` (see `db/schema.cds`): it's
never a real database table, every row is fetched live from
`AribaApprovalClient`/`AribaSupplierClient`, which return fixtures from
`test/mocks/` whenever `MOCK_MODE` isn't explicitly set to `false`. That's
why there's no `db/data` folder to look for.

```bash
npm install
npm start
```

`npm start` runs `cds-serve`, which boots the CAP service on `localhost:4004`
without trying to provision a local database (this project has none —
`"db": false` in `package.json`). Thanks to the `cds-plugin-ui5` dev
dependency, it also serves the Fiori app automatically. Open:

```
http://localhost:4004/vendor-approval-ui/index.html
```

(`npm run watch`, i.e. `cds watch`, works too and adds live-reload, but on
some setups it also tries to spin up a throwaway in-memory SQLite for
convenience even though this project doesn't need one — if that fails
because `sqlite3`'s native binding won't build on your machine, either
`npm start` instead or run `CDS_REQUIRES_DB=false npx cds watch`.)

You'll see the pending approvals from the fixtures — four Saudi vendors and
one German one, where only the Saudi ones should appear in the list (the
country filter at work). Select a vendor to run the questionnaire vs.
Document AI comparison:

- **Al Rashid Industrial Supplies LLC** — a mismatched CR expiry date
- **Najd Engineering & Contracting Co.** — a mismatched ISO certificate number
- **Tabuk Advanced Materials Co.** — everything matches cleanly
- **Hijaz Logistics & Freight Est.** — multiple mismatches (CR number, IBAN)

Approve, Deny, or Request more info from the detail panel; each requires a
comment, same as the External Approval API does. Once submitted, the vendor
drops off the pending list for the rest of this server run (tracked
in-memory, since the mock fixtures themselves are static files and won't
reflect the decision on their own).

You can also drive the service directly:

```bash
curl http://localhost:4004/approval/PendingApprovals
```

## Switching on real Ariba data

1. Register your application(s) on the [SAP Ariba Developer Portal](https://developer.ariba.com/api/)
   and get access enabled by Ariba Customer Support for your site. You need
   **two separate application keys** — one for the External Approval API,
   one for the Supplier Data API with Pagination — even if they share an
   OAuth client.
2. In the BTP subaccount's Destinations app, create two destinations:
   - **`ARIBA_APPROVAL_API`** — URL = your External Approval API base URL,
     Authentication = `OAuth2ClientCredentials`, Token Service URL/Client
     ID/Client Secret from your Ariba app registration, plus Additional
     Properties `apiKey` and `realm`.
   - **`ARIBA_SUPPLIER_API`** — same shape, pointed at the Supplier Data
     API with Pagination and its own `apiKey`.
   (Names are configurable via `ARIBA_APPROVAL_DESTINATION` /
   `ARIBA_SUPPLIER_DESTINATION` in `.env` if you'd rather use different
   ones.) Client secrets live only in the destination — never in `.env` or
   `mta.yaml`.
3. Set `MOCK_MODE=false`. `ariba-approval-client.js` and
   `ariba-supplier-client.js` resolve the destination via
   `@sap-cloud-sdk/connectivity` and call it with `executeHttpRequest` —
   the SDK fetches and caches the OAuth token for you.
4. Confirm the `country` field returned by `searchSupplier` matches what's
   in `ariba-supplier-client.js` (`rec.country || rec.address?.country`) —
   this varies by how your site's address fields are configured, so check a
   real response before trusting the filter.

Note destinations only resolve when bound to a real BTP runtime (via the
`saudi-vendor-approval-destination` service). There's no local destination
lookup configured here, so local testing against real Ariba data isn't
supported out of the box — `MOCK_MODE=true` remains the local dev path.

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
and Connectivity service instances, and builds `app/vendor-approval` with
`ui5 build` into the `html5` module. Before going to production:

- Create the `ARIBA_APPROVAL_API` / `ARIBA_SUPPLIER_API` destinations in the
  subaccount (see "Switching on real Ariba data" above) — the Destination
  service instance alone doesn't create them.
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
- **Rate limits**: OAuth token refresh is handled by the BTP destination
  service now, but the External Approval API still has its own request
  rate limits — check current limits on the developer portal before running
  this against a large backlog, and add retry/backoff if you're processing
  many vendors in one pass.
- **No pagination yet**: `getPendingApprovables` and `searchSupplier` both
  support paging on large sites; this project reads a single page. Add
  offset/limit handling once your pending queue is bigger than one page.
- **Comparison matching is exact-ish**: `field-comparator.js` normalizes
  whitespace/case/punctuation but does a straight string match otherwise.
  Dates in different formats (15/03/2027 vs 2027-03-15) will currently show
  as a mismatch even when they're the same date — worth adding a date-aware
  comparator for date fields specifically.
- **UI5 bootstrap from CDN**: `app/vendor-approval/webapp/index.html`
  bootstraps SAPUI5 from `sdk.openui5.org` for simplicity. For a production
  BTP deployment, either point at your subaccount's SAPUI5 resources or
  build a self-contained bundle (`ui5 build --self-contained`) so the app
  doesn't depend on an external CDN at runtime.
