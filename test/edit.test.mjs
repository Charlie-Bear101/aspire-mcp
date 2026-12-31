// Runs the built server (dist/index.js) against a fake Aspire. Never touches real data.
// The fake behaves like Aspire's PUT: whatever the request leaves out is cleared.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { after, before, beforeEach, test } from "node:test";

const obj = (names) => ({ type: "object", properties: Object.fromEntries(names.split(" ").map((n) => [n, {}])) });
const json = (schema) => ({ content: { "application/json": { schema } } });
const freshSpec = () => ({
  paths: {
    "/Contacts": { put: { requestBody: json({ $ref: "#/components/schemas/ContactPut" }) } },
    "/Properties": { put: { requestBody: json({ $ref: "#/components/schemas/PropertyPut" }) } },
  },
  components: {
    schemas: {
      ContactPut: { type: "object", properties: { Contact: { allOf: [{ $ref: "#/components/schemas/Contact" }] }, ...obj("HomeAddress OfficeAddress HRDetail UpdateOpportunities ResendEmails UpdateInvoicesCompany ContactTags PayScheduleID UpdateEmailAddress UpdatePin UpdateTags").properties } },
      Contact: obj("FirstName LastName CompanyID ContactTypeID BranchID OwnerContactID OwnerContactName Salutation ProspectRating ProspectRatingName Title Email MobilePhone OfficePhone HomePhone Fax Notes Active CreatedDateTime CreatedByUserName EmployeeNumber Website EmployeePin AccountingSyncID ExternalContactReference TerminationDate HRNotes DefaultWorkersCompID UserID DefaultWorkersCompName DefaultWorkersCompStateProvinceCode ContactID"),
      PropertyPut: obj("PropertyName PropertyNameAbr PropertyStatusID PropertyTags BranchID AddressLine1 AddressLine2 City StateProvinceCode ZipCode CountyID TaxJurisdictionID GEOPerimeter SequenceNumber Budget AccountOwnerContactID PrimaryContactID BillingContactID ProductionManagerContactID Active SeparateInvoices EmailInvoiceFlag UpdateBranchReference PaymentTermsID IndustryID LeadSourceID CompetitorID PropertyGroupID Note ProductionNote SnowNote CollectionNotes IntegrationID PropertyTypeID PropertyID"),
    },
  },
});
const freshDb = () => ({
  Contacts: [
    {
      ContactID: 5, FirstName: "John", LastName: "Test", CompanyID: 1, CompanyName: "Test Co", ContactTypeID: 6, ContactTypeName: "Customer",
      BranchID: 2, OwnerContactID: null, Salutation: null, ProspectRating: 2, Title: "Owner", Email: "john@example.com", MobilePhone: null,
      OfficePhone: "1", HomePhone: null, Fax: null, Notes: "keep me", Active: true, EmployeeNumber: null, Website: null, AccountingSyncID: "QB1",
      ExternalContactReference: null, TerminationDate: null, HRNotes: null, DefaultWorkersCompID: null, DefaultWorkersCompStateProvinceCode: null,
      UserID: null, EmployeePin: null, PayScheduleID: null, ContactTags: [{ ContactTagID: 1, TagID: 9, TagName: "VIP" }], ModifiedDate: "a",
      OfficeAddress: { AddressID: 4, AddressLine1: "1 Main", AddressLine2: null, City: "Parma", StateProvinceCode: "OH", ZipCode: "44129", LastModifiedOn: null },
      HomeAddress: { AddressID: 3, AddressLine1: null, AddressLine2: null, City: null, StateProvinceCode: null, ZipCode: null, LastModifiedOn: null },
    },
    { ContactID: 6, FirstName: "Emp", LastName: "Loyee", ContactTypeName: "Employee", UserID: null },
  ],
  Properties: [
    {
      PropertyID: 1, PropertyStatusID: 5, PropertyStatusName: "Customer", BranchID: 2, AccountOwnerContactID: null, ProductionManagerContactID: 5,
      CountyID: null, LocalityID: 3, PropertyAddressLine1: "1 York", PropertyAddressLine2: null, PropertyAddressCity: "Parma",
      PropertyAddressStateProvinceCode: "OH", PropertyAddressZipCode: "44133", IndustryID: 4, LeadSourceID: 7, TaxJurisdictionID: 2,
      PropertyGroupID: null, CompetitorID: null, PropertyName: "Ruiz", PropertyNameAbr: null, SequenceNumber: "12", ProductionNote: null,
      Active: true, EmailInvoice: true, Budget: 50, Note: "gate code", GEOPerimeter: 10, PaymentTermsID: 5, SeparateInvoices: true,
      SnowNote: null, CollectionNotes: null, IntegrationID: null, PropertyTypeID: 2, ModifiedDate: "a",
      PropertyContacts: [{ ContactID: 5, PrimaryContact: true, BillingContact: false }, { ContactID: 8, PrimaryContact: false, BillingContact: true }],
      PropertyTags: [{ PropertyTagID: 1, TagID: 12, TagName: "A" }, { PropertyTagID: 2, TagID: 15, TagName: "B" }],
    },
  ],
  PropertyStatuses: [{ PropertyStatusID: 5, PropertyStatusName: "Customer" }, { PropertyStatusID: 6, PropertyStatusName: "Lost" }],
});

let db, spec, puts, putStatus, fake, server, base;

function put(resource, body) {
  if (resource === "Contacts") {
    const row = db.Contacts.find((r) => r.ContactID === body.Contact.ContactID);
    const { EmployeePin, ContactTags, PayScheduleID, ContactTypeName, CompanyName, Email } = row;
    for (const k of Object.keys(row)) if (!/Address$/.test(k)) row[k] = body.Contact[k] ?? null;
    row.Active = body.Contact.Active ?? false;
    Object.assign(row, { EmployeePin, ContactTags, PayScheduleID, ContactTypeName, CompanyName, ModifiedDate: "b" });
    if (body.UpdateEmailAddress === false) row.Email = Email;
    for (const k of ["OfficeAddress", "HomeAddress"]) {
      for (const p of ["AddressLine1", "AddressLine2", "City", "StateProvinceCode", "ZipCode"]) row[k][p] = body[k]?.[p] ?? null;
    }
  } else {
    const row = db.Properties.find((r) => r.PropertyID === body.PropertyID);
    const from = { PropertyAddressLine1: "AddressLine1", PropertyAddressLine2: "AddressLine2", PropertyAddressCity: "City", PropertyAddressStateProvinceCode: "StateProvinceCode", PropertyAddressZipCode: "ZipCode", EmailInvoice: "EmailInvoiceFlag", LocalityID: "CountyID" };
    const { PropertyTags, PropertyContacts } = row;
    for (const k of Object.keys(row)) row[k] = body[from[k] ?? k] ?? null;
    row.CountyID = null;
    row.PropertyTags = (body.PropertyTags ?? "").split(",").filter(Boolean).map((id) => PropertyTags.find((t) => t.TagID === +id));
    row.PropertyContacts = PropertyContacts.map((c) => ({ ...c, PrimaryContact: c.ContactID === body.PrimaryContactID, BillingContact: c.ContactID === body.BillingContactID }));
    row.PropertyStatusName = db.PropertyStatuses.find((s) => s.PropertyStatusID === row.PropertyStatusID)?.PropertyStatusName;
    row.ModifiedDate = "b";
  }
}

before(async () => {
  fake = createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const url = new URL(req.url, "http://x");
    const send = (status, v) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(v));
    if (url.pathname === "/Authorization") return send(200, { token: "t" });
    if (url.pathname === "/swagger/v1/swagger.json") return send(200, spec);
    const resource = url.pathname.slice(1);
    if (req.method === "PUT") {
      puts.push(JSON.parse(raw));
      if (putStatus !== 200) return send(putStatus, "no");
      put(resource, JSON.parse(raw));
      return send(200, 1);
    }
    const m = /^(\w+) eq (\d+)$/.exec(url.searchParams.get("$filter") ?? "");
    send(200, (db[resource] ?? []).filter((r) => !m || r[m[1]] === +m[2]));
  });
  spec = freshSpec();
  await new Promise((r) => fake.listen(0, "127.0.0.1", r));
  base = await start();
});
async function start(extra = {}) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, ["dist/index.js"], {
    env: { PATH: process.env.PATH, PORT: port, ASPIRE_BASE_URL: `http://127.0.0.1:${fake.address().port}`, ASPIRE_CLIENT_ID: "i", ASPIRE_SECRET: "s", CONNECTOR_TOKEN: "read", WRITE_CONNECTOR_TOKEN: "write", ...extra },
    stdio: ["ignore", "pipe", "inherit"],
  });
  children.push(child);
  await new Promise((resolve, reject) => { child.stdout.once("data", resolve); child.once("exit", () => reject(new Error("server exited"))); });
  return `http://127.0.0.1:${port}`;
}
const children = [];
beforeEach(() => { db = freshDb(); puts = []; putStatus = 200; });
after(() => { children.forEach((c) => c.kill()); fake.close(); });

async function rpc(method, params, { token = "write", url = `${base}/mcp`, header = true } = {}) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(header && { authorization: `Bearer ${token}` }) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!res.ok) return { status: res.status };
  return JSON.parse(/data: (.*)/.exec(await res.text())[1]).result;
}
const call = async (name, args) => {
  const r = await rpc("tools/call", { name, arguments: args });
  return { error: !!r.isError, text: r.content[0].text };
};
const preview = (resource, id, changes) => call("aspire_preview_change", { resource, id, changes });
const applyArgs = (p) => JSON.parse(p.text.split("\n").find((l) => l.startsWith("{")));
const tools = async (o) => (await rpc("tools/list", {}, o)).tools?.map((t) => t.name);

test("only the write token, in the header, gets edit tools", async () => {
  assert.ok((await tools()).includes("aspire_apply_change"));
  assert.ok(!(await tools({ token: "read" })).includes("aspire_apply_change"));
  assert.equal((await rpc("tools/list", {}, { token: "bad" })).status, 403);
  assert.ok(!(await tools({ url: `${base}/mcp/read`, header: false })).includes("aspire_apply_change"));
  assert.equal((await rpc("tools/list", {}, { url: `${base}/mcp/write`, header: false })).status, 404);
});
test("write token works in the URL only when opted in; no write token means no edits", async () => {
  const [open, off] = await Promise.all([start({ ALLOW_WRITE_TOKEN_IN_URL: "true" }), start({ WRITE_CONNECTOR_TOKEN: "" })]);
  assert.ok((await tools({ url: `${open}/mcp/write`, header: false })).includes("aspire_apply_change"));
  assert.ok(!(await tools({ url: `${off}/mcp`, token: "read" })).includes("aspire_apply_change"));
  assert.equal((await rpc("tools/list", {}, { url: `${off}/mcp`, token: "" })).status, 403);
});
test("contact: preview saves nothing, apply changes only that field", async () => {
  const p = await preview("Contacts", 5, { MobilePhone: "440-555-0100" });
  assert.match(p.text, /MobilePhone: \(empty\) -> "440-555-0100"/);
  assert.equal(puts.length, 0);
  const r = await call("aspire_apply_change", applyArgs(p));
  assert.match(r.text, /Saved and confirmed[\s\S]*No other fields changed/);
  const expected = freshDb().Contacts[0];
  assert.deepEqual(db.Contacts[0], { ...expected, MobilePhone: "440-555-0100", ModifiedDate: "b" });
  assert.equal(puts[0].UpdateEmailAddress, false);
  assert.ok((await call("aspire_apply_change", applyArgs(p))).error, "single use");
  assert.equal(puts.length, 1);
});
test("contact: email and nested address", async () => {
  const r = await call("aspire_apply_change", applyArgs(await preview("Contacts", 5, { Email: "new@example.com", OfficeCity: "Berea" })));
  assert.match(r.text, /Saved and confirmed[\s\S]*No other/);
  assert.equal(db.Contacts[0].Email, "new@example.com");
  assert.equal(db.Contacts[0].OfficeAddress.City, "Berea");
});
test("property: everything else survives, including tags and contacts", async () => {
  const r = await call("aspire_apply_change", applyArgs(await preview("Properties", 1, { Note: "new", City: "Berea", EmailInvoiceFlag: false })));
  assert.match(r.text, /Saved and confirmed[\s\S]*No other fields changed/);
  assert.deepEqual(db.Properties[0], { ...freshDb().Properties[0], Note: "new", PropertyAddressCity: "Berea", EmailInvoice: false, ModifiedDate: "b" });
});
test("ID fields show names, reject unknown IDs", async () => {
  assert.match((await preview("Properties", 1, { PropertyStatusID: 6 })).text, /"Customer" \(ID 5\) -> "Lost" \(ID 6\)/);
  assert.ok((await preview("Properties", 1, { PropertyStatusID: 99 })).error);
});
test("refusals", async () => {
  for (const [res, id, ch] of [
    ["Contacts", 6, { Notes: "x" }], ["Contacts", 5, { HRNotes: "x" }], ["Contacts", 5, { FirstName: "" }], ["Contacts", 5, { constructor: "x" }],
    ["Contacts", 5, { Active: "no" }], ["Contacts", 5, { HomeCity: "Berea" }], ["Contacts", 77, { Notes: "x" }], ["Invoices", 1, { Amount: 0 }],
  ]) assert.ok((await preview(res, id, ch)).error, JSON.stringify([res, id, ch]));
  assert.match((await preview("Contacts", 5, { Title: "Owner" })).text, /Nothing to change/);
});
test("apply refuses mismatched arguments and records changed since the preview", async () => {
  const args = applyArgs(await preview("Contacts", 5, { Title: "CEO" }));
  assert.ok((await call("aspire_apply_change", { ...args, changes: { Title: "CFO" } })).error);
  db.Contacts[0].Notes = "edited by someone";
  assert.match((await call("aspire_apply_change", args)).text, /Someone changed this record/);
  assert.equal(puts.length, 0);
});
test("permission failure is explained", async () => {
  const args = applyArgs(await preview("Contacts", 5, { Title: "CEO" }));
  putStatus = 403;
  const r = await call("aspire_apply_change", args);
  assert.ok(r.error);
  assert.match(r.text, /may not have permission/);
});
test("refuses when Aspire adds a field we would wipe", async () => {
  const fresh = await start(); // specs are cached per server
  spec.components.schemas.PropertyPut.properties.Website = {};
  db.Properties[0].Website = "x.com";
  const r = await rpc("tools/call", { name: "aspire_preview_change", arguments: { resource: "Properties", id: 1, changes: { Note: "n" } } }, { url: `${fresh}/mcp` });
  spec = freshSpec();
  assert.match(r.content[0].text, /doesn't know how to preserve \(Website\)/);
});
