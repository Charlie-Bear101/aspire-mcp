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
    "/PayRates": { put: { requestBody: json(obj("PayRateID ContactID EffectiveDate HourlyBasePay BurdenPercent")) } },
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
  ContactTypes: [{ ContactTypeID: 6, ContactTypeName: "Customer", Active: true }, { ContactTypeID: 7, ContactTypeName: "Employee", Active: true }],
  Branches: [{ BranchID: 2, BranchName: "Bear", Active: true }],
  Divisions: [{ DivisionID: 1, DivisionName: "Enhancement", Active: true }, { DivisionID: 5, DivisionName: "PHC", Active: false }],
  OpportunityStatuses: [{ OpportunityStatusID: 9, OpportunityStatus: "New", OpportunityStatusName: "New", Active: true }],
  Companies: [{ CompanyID: 1, CompanyName: "O'Neil Group", Active: true }],
  PropertyContacts: [{ PropertyID: 1, ContactID: 5, ContactName: "John Test", PrimaryContact: true, BillingContact: false }],
  PayRates: [
    { PayRateID: 4, ContactID: 6, ContactName: "Emp Loyee", EffectiveDate: "2026-10-29T00:00:00Z", HourlyBasePay: 26.5, BurdenPercent: 35 },
  ],
  Opportunities: [],
  Activities: [],
  PropertyStatuses: [{ PropertyStatusID: 5, PropertyStatusName: "Customer" }, { PropertyStatusID: 6, PropertyStatusName: "Lost" }],
});

let db, spec, puts, posts, putStatus, fake, server, base;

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
  } else if (resource === "PayRates") {
    const row = db.PayRates.find((r) => r.PayRateID === body.PayRateID);
    for (const k of ["EffectiveDate", "HourlyBasePay", "BurdenPercent"]) row[k] = body[k] ?? null;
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

const KEYS = { Companies: "CompanyID", Contacts: "ContactID", Properties: "PropertyID", Opportunities: "OpportunityID", Activities: "ActivityID", PayRates: "PayRateID" };
function post(resource, body) {
  const add = (table, row) => db[table].push({ ...(KEYS[table] && { [KEYS[table]]: 1000 + db[table].length }), ...row });
  const day = (v) => v ?? null;
  if (resource === "Contacts") add("Contacts", { ...body.Contact, OfficeAddress: body.OfficeAddress ?? {}, HomeAddress: body.HomeAddress ?? {} });
  else if (resource === "Properties") {
    const { AddressLine1, City, ZipCode, StateProvinceCode, EmailInvoiceFlag, PrimaryContactID, BillingContactID, ...rest } = body;
    add("Properties", { ...rest, PropertyAddressLine1: AddressLine1, PropertyAddressCity: City, PropertyAddressZipCode: ZipCode, PropertyAddressStateProvinceCode: StateProvinceCode, EmailInvoice: EmailInvoiceFlag });
  } else if (resource === "Opportunities") {
    const { SalesRepID, OperationsMgrID, ...rest } = body;
    add("Opportunities", { ...rest, SalesRepContactID: SalesRepID, StartDate: day(body.StartDate) });
  } else if (resource === "Tasks" || resource === "Issues") {
    const { AssignedTo, ...rest } = body;
    add("Activities", { ...rest, ActivityType: resource.slice(0, -1), Notes: resource === "Issues" ? null : body.Notes });
  } else add(resource, body);
}
// Just enough OData to run the server's filters, case-insensitive like Aspire's database.
function matches(filter, row) {
  const js = filter.replace(/(\d{4}-\d\d-\d\dT[\d:]+Z)|'((?:[^']|'')*)'|(contains|startswith)\(|\b(eq|and|or|true|false)\b|([A-Za-z]\w*)/g, (m, date, str, fn, op, name) =>
    date ? JSON.stringify(date.toLowerCase()) : str !== undefined ? JSON.stringify(str.replace(/''/g, "'").toLowerCase()) : fn ? `${fn}(` : op ? ({ eq: "===", and: "&&", or: "||" })[op] ?? op : `f("${name}")`);
  const f = (n) => (typeof row[n] === "string" ? row[n].toLowerCase() : row[n]);
  return new Function("f", "contains", "startswith", `return ${js}`)(f, (a, b) => !!a?.includes(b), (a, b) => !!a?.startsWith(b));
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
    if (req.method === "POST") {
      posts.push({ resource, body: JSON.parse(raw) });
      if (putStatus !== 200) return send(putStatus, "no");
      post(resource, JSON.parse(raw));
      return send(200, "ok");
    }
    const filter = url.searchParams.get("$filter");
    send(200, (db[resource] ?? []).filter((r) => !filter || matches(filter, r)));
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
beforeEach(() => { db = freshDb(); puts = []; posts = []; putStatus = 200; });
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

const previewNew = (resource, values) => call("aspire_preview_create", { resource, values });
const create = (p, extra) => call("aspire_apply_create", { ...applyArgs(p), ...extra });
const last = (table) => db[table].at(-1);

test("create tools need the write token", async () => {
  assert.ok((await tools()).includes("aspire_apply_create"));
  assert.ok(!(await tools({ token: "read" })).includes("aspire_apply_create"));
});
test("new contact: preview saves nothing, then creates once", async () => {
  const p = await previewNew("Contacts", { FirstName: " Ann ", LastName: "Lee", ContactTypeID: 6, MobilePhone: "440-555-0177", OfficeCity: "Parma", OfficeStateProvinceCode: "OH" });
  assert.match(p.text, /BranchID: "Bear" \(ID 2\) \(filled in by default\)[\s\S]*No likely duplicates/);
  assert.equal(posts.length, 0);
  const r = await create(p);
  assert.match(r.text, /^Created and confirmed: Contacts ContactID 1002, "Ann Lee"\.$/);
  assert.deepEqual(posts[0].body, {
    Contact: { Active: true, BranchID: 2, FirstName: "Ann", LastName: "Lee", ContactTypeID: 6, MobilePhone: "440-555-0177" },
    OfficeAddress: { AddressLine1: null, AddressLine2: null, City: "Parma", StateProvinceCode: "OH", ZipCode: null },
  });
  assert.ok((await create(p)).error, "single use");
  assert.equal(posts.length, 1);
});
test("duplicates are flagged and block saving until confirmed", async () => {
  db.Contacts[0].OfficePhone = "(440) 555-0199";
  const p = await previewNew("Contacts", { FirstName: "Jon", LastName: "Tset", ContactTypeID: 6, MobilePhone: "1-440-555-0199" });
  assert.match(p.text, /POSSIBLE DUPLICATES[\s\S]*ContactID 5: John Test/);
  assert.match((await create(p)).text, /possible duplicates/);
  assert.equal(posts.length, 0);
  assert.match((await create(p, { not_a_duplicate: true })).text, /Created and confirmed/);
  assert.match((await previewNew("Properties", { PropertyName: "New", PropertyStatusID: 5, AddressLine1: "1 York Rd", ZipCode: "44133-1234" })).text, /PropertyID 1: Ruiz/);
  assert.match((await previewNew("Properties", { PropertyName: "New", PropertyStatusID: 5, AddressLine1: "1 York Rd", ZipCode: "44111" })).text, /No likely duplicates/);
  assert.match((await previewNew("Companies", { CompanyName: "O'Neil" })).text, /CompanyID 1: O'Neil Group/);
});
test("a matching record added after the preview stops the save", async () => {
  const p = await previewNew("Companies", { CompanyName: "Acme" });
  db.Companies.push({ CompanyID: 50, CompanyName: "acme" });
  assert.match((await create(p)).text, /added to Aspire after the preview/);
  assert.equal(posts.length, 0);
});
test("new property, property contact, opportunity, task and issue", async () => {
  assert.match((await create(await previewNew("Properties", { PropertyName: "Lee Home", PropertyStatusID: 5, AddressLine1: "9 Elm", City: "Parma", PrimaryContactID: 5, EmailInvoiceFlag: true }))).text, /Created and confirmed[\s\S]*not confirmed: PrimaryContactID/);
  assert.equal(last("Properties").Active, true);
  db.Contacts.push({ ContactID: 8, FirstName: "Bo", LastName: "Ray" });
  assert.match((await previewNew("PropertyContacts", { PropertyID: 1, ContactID: 8, PrimaryContact: true })).text, /already John Test/);
  assert.match((await create(await previewNew("PropertyContacts", { PropertyID: 1, ContactID: 8, BillingContact: true }))).text, /Created and confirmed/);
  const opp = await create(await previewNew("Opportunities", { OpportunityName: "Patio", PropertyID: 1, OpportunityType: "Work Order", DivisionID: 1, SalesRepID: 5, StartDate: "2027-04-01" }));
  assert.match(opp.text, /^Created and confirmed: Opportunities OpportunityID 1000, "Patio"\.$/);
  assert.equal(last("Opportunities").StartDate, "2027-04-01T00:00:00Z");
  assert.equal(last("Opportunities").OpportunityStatusID, 9);
  const task = await previewNew("Tasks", { Subject: "Call", AssignedTo: "5, 8", PropertyID: 1 });
  assert.match(task.text, /"John Test" \(ID 5\), "Bo Ray" \(ID 8\)[\s\S]*may email/);
  assert.match((await create(task)).text, /ActivityID 1000/);
  assert.equal(posts.at(-1).body.AssignedTo, "5,8");
  assert.match((await create(await previewNew("Issues", { Subject: "Call", AssignedTo: "5", Notes: "n", DueDate: "2027-01-05" }))).text, /not confirmed: AssignedTo, Notes/);
});
test("create refusals", async () => {
  const opp = { OpportunityName: "P", PropertyID: 1, OpportunityType: "Work Order", DivisionID: 1, SalesRepID: 5 };
  for (const [res, v, why] of [
    ["Contacts", { FirstName: "A" }, /Still needed.*LastName, ContactTypeID/],
    ["Contacts", { FirstName: "A", LastName: "B", ContactTypeID: 7 }, /Add employees in Aspire/],
    ["Contacts", { FirstName: "A", LastName: "B", ContactTypeID: 6, HRNotes: "x" }, /can't be set/],
    ["Contacts", { FirstName: "A", LastName: "B", ContactTypeID: 6, HomeCity: "Parma" }, /needs a state/],
    ["Opportunities", { ...opp, DivisionID: 5 }, /inactive/],
    ["Opportunities", { ...opp, OpportunityType: "Job" }, /one of/],
    ["Opportunities", { ...opp, StartDate: "2027-02-30" }, /real date/],
    ["Opportunities", { ...opp, PropertyID: 99 }, /No Properties record/],
    ["Tasks", { Subject: "s", AssignedTo: "99" }, /No Contacts record/],
    ["PropertyContacts", { PropertyID: 1, ContactID: 5 }, /already on the property/],
  ]) {
    const r = await previewNew(res, v);
    assert.ok(r.error, JSON.stringify([res, v]));
    assert.match(r.text, why);
  }
  assert.equal(posts.length, 0);
});
test("create: mismatched values and missing permission", async () => {
  const p = await previewNew("Companies", { CompanyName: "Acme" });
  assert.ok((await create(p, { values: { CompanyName: "Other", Active: true } })).error);
  assert.equal(posts.length, 0);
  putStatus = 403;
  assert.match((await create(p)).text, /may not have permission to create Companies/);
});
test("pay rates: a new one keeps the old, a correction changes only that field", async () => {
  const p = await previewNew("PayRates", { ContactID: 6, EffectiveDate: "2027-01-01", HourlyBasePay: 30, BurdenPercent: 20 });
  assert.match(p.text, /"Emp Loyee" \(ID 6\)[\s\S]*from 2026-10-29: \$26.5 an hour, 35% burden/);
  assert.equal(posts.length, 0);
  assert.match((await create(p)).text, /^Created and confirmed: PayRates PayRateID 1001, [^\n]*$/);
  assert.deepEqual(posts[0].body, { ContactID: 6, EffectiveDate: "2027-01-01T00:00:00Z", HourlyBasePay: 30, BurdenPercent: 20 });
  assert.deepEqual(db.PayRates[0], freshDb().PayRates[0]);
  const fix = await preview("PayRates", 4, { BurdenPercent: 20 });
  assert.match(fix.text, /"Emp Loyee, from 2026-10-29"[\s\S]*BurdenPercent: 35 -> 20[\s\S]*work already done/);
  assert.match((await call("aspire_apply_change", applyArgs(fix))).text, /Saved and confirmed[\s\S]*No other fields changed/);
  assert.deepEqual(db.PayRates[0], { ...freshDb().PayRates[0], BurdenPercent: 20 });
});
test("pay rate refusals", async () => {
  const rate = { ContactID: 6, EffectiveDate: "2027-01-01", HourlyBasePay: 30, BurdenPercent: 20 };
  for (const [v, why] of [
    [{ ...rate, BurdenPercent: 0.2 }, /Write 20 for 20%/], [{ ...rate, HourlyBasePay: 80000 }, /dollars per hour/], [{ ...rate, HourlyBasePay: null }, /Still needed.*HourlyBasePay/],
    [{ ...rate, EffectiveDate: "2026-10-29" }, /Pay rate 4 already starts/],
  ]) assert.match((await previewNew("PayRates", v)).text, why);
  assert.match((await preview("PayRates", 4, { BurdenPercent: 0.2 })).text, /Write 20 for 20%/);
  assert.ok((await preview("PayRates", 4, { ContactID: 5 })).error);
});
