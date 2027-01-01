# Aspire connector — build & deploy

A small remote MCP server that gives Claude/Cowork **live, read-only** access to your Aspire data,
plus optional, previewed edits and new records (off by default, see "Turning on editing"),
so you can hand management a Cowork space that answers questions straight from Aspire in real time.

## How it fits together

```
Management (Cowork) ──▶ Claude ──▶ [Aspire read-only MCP server] ──▶ Aspire REST API
                         (custom connector, HTTPS + token)         (your ClientId/Secret)
```

- Aspire ClientId/Secret live **only** on the server — never in Claude, never shown to viewers.
- Callers using `CONNECTOR_TOKEN` are read-only: they are never offered the edit tools.
- Callers must send a shared bearer token (`CONNECTOR_TOKEN`) to reach the server.

## Step 1 — Create an Aspire API credential

In Aspire: **System Admin → API** → create a credential. Copy the **ClientId** and **Secret**.
(Reference: Aspire API guide, base URL `https://cloud-api.youraspire.com`, Swagger at `/swagger`.)

## Step 2 — Configure

```bash
cp .env.example .env      # then fill in ASPIRE_CLIENT_ID, ASPIRE_SECRET
# generate a long random CONNECTOR_TOKEN, e.g.:
openssl rand -hex 32
```

Confirm `ASPIRE_TOKEN_URL` against your API credential page (the POST that returns a bearer token).

## Step 3 — Run locally to verify

```bash
npm install
npm run dev
# in another terminal:
curl -s localhost:8080/health          # -> {"ok":true}
```

## Step 4 — Host it (must be public HTTPS for a claude.ai connector)

Any of these work; pick one:
- **Cloudflare Workers / Render / Fly.io / Railway** — deploy the repo, set the env vars as secrets.
- **A small VM** behind HTTPS (Caddy/nginx) running `npm run build && npm start`.

You need a stable URL like `https://aspire-mcp.yourcompany.com/mcp`.

## Step 5 — Register as a custom connector in Claude

claude.ai → **Settings → Connectors → Add custom connector**:
- URL: `https://<your-host>/mcp`
- Auth: bearer token = your `CONNECTOR_TOKEN`

Add it at the **organization** level so it can be shared, not just your own account.

### Auth: header, not URL

The connector token is sent in the **`Authorization: Bearer <token>`** header — nothing
secret ever appears in the URL. In a Cowork plugin's `.mcp.json`:

```json
{
  "mcpServers": {
    "Aspire_MCP": {
      "type": "http",
      "url": "https://<your-host>/mcp",
      "headers": { "Authorization": "Bearer ${ASPIRE_CONNECTOR_TOKEN}" }
    }
  }
}
```

The server still accepts the old `POST /mcp/<token>` path form for backward
compatibility during migration, but it is **deprecated**. Once every consumer sends the
token as a header, delete the legacy route in `index.ts` and rotate `CONNECTOR_TOKEN`.

## Step 6 — Roll out to management (read-only)

- Enable the connector for the management group/space.
- They open a Cowork space and ask questions ("show me open A/R over 60 days", "billing by division this month") — Claude answers live from Aspire.
- Give viewers the read-only `CONNECTOR_TOKEN`, never `WRITE_CONNECTOR_TOKEN`, so they cannot change Aspire data.

## Tools exposed

- `list_aspire_resources` — what can be queried.
- `aspire_query` — generic read-only OData query (resource + `$filter`/`$select`/`$top`/`$expand`…).
- `aspire_open_ar` — example curated report (open invoices by customer). Add more curated tools the same way.

- `aspire_preview_change` — (write token only) shows an edit, old value to new value. Saves nothing.
- `aspire_apply_change` — (write token only) saves a previewed edit, then re-reads the record to confirm it.

- `aspire_preview_create` — (write token only) shows a new record and any likely duplicates. Saves nothing.
- `aspire_apply_create` — (write token only) creates a previewed record, then finds it again to confirm it.
  Covers companies, contacts, properties, putting a contact on a property, opportunities, pay rates, tasks and issues.
  Records can't be deleted from here, so saving over a duplicate warning takes an explicit confirmation.

## Turning on editing

1. In Aspire, make sure the API credential may update Contacts, Properties and Pay Rates, and create the records listed above.
2. Set `WRITE_CONNECTOR_TOKEN` on the server to a new long random string, different from `CONNECTOR_TOKEN`.
3. Add a second connector in Claude for the people who may edit. Send the write token as the
   `Authorization: Bearer <token>` request header.
4. If your Claude account has no **Request headers** option for custom connectors, set
   `ALLOW_WRITE_TOKEN_IN_URL=true` and use `https://<your-host>/mcp/<write token>` as the URL. Anyone who
   sees that URL can edit your Aspire, and URLs can end up in logs, so treat it as a password.

To change someone's pay or burden from a date on, create a new pay rate, which keeps the old one for earlier work.
Editing an existing pay rate is for corrections, because it can change the cost of work already done.

To turn editing off, remove `WRITE_CONNECTOR_TOKEN`.

Aspire's update replaces the whole record, so the server reads the record, carries every field over, saves,
and reports any other field that changed. It refuses employees and Aspire users, unknown fields, and records
that changed after the preview. Test with `npm run build && npm test` (uses a fake Aspire, never real data).
To edit or create another resource, add it to `EDITABLE` or `CREATABLE` in `index.ts`.

`index_3.ts` is kept identical to `index.ts`, as before.

## Extending

Add curated, named reports (like `aspire_open_ar`) for the questions management asks most —
they're safer and faster than free-form queries, and read cleanly in Cowork.
