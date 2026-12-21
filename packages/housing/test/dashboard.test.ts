import { expect, test } from "vitest";
import { dashboard, renderDashboard, reviewLeads } from "../src/dashboard.ts";
import { defaultPolicy, type Apartment } from "../src/index.ts";

const start = "2026-01-02",
  now = Date.parse("2026-01-08");
const ru = { ...defaultPolicy, language: "ru" as const };
function row(
  id: number,
  check = "Pending",
  seen = "2026-01-03",
  listing = "example:" + id,
): Apartment {
  return {
    id: id.toString(16).padStart(32, "0"),
    url: "https://example.com/private",
    properties: {
      Stage: { select: { name: "New" } },
      Check: { select: { name: check } },
      Apartment: { title: [{ plain_text: "Synthetic flat" }] },
      "Listing ID": { rich_text: [{ plain_text: listing }] },
      "First seen": { date: { start: seen } },
      URL: { url: "https://example.com/listing" },
      Rent: { number: 1500 },
      Beds: { number: 2 },
    },
  };
}

test("all active unresolved rows stay visible but only current unique identities qualify for bulk", () => {
  const older = row(4, "Pending", "2025-12-30");
  const current = row(1, "Blocked", "2026-01-02");
  current.id = "AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA";
  const pending = row(2);
  pending.properties.Rent = { number: 9000 };
  const undated = row(5);
  delete undated.properties["First seen"];
  const inactive = row(8);
  inactive.properties.Stage = { select: { name: "Closed" } };
  const data = [
    pending,
    current,
    row(3, "Verified"),
    older,
    undated,
    row(6, "Blocked", "2026-01-01"),
    row(7, "Pending", "2026-02-30"),
    inactive,
    { ...row(9), archived: true },
    { ...row(10), in_trash: true },
    row(11, "Conflict"),
    row(12, "Pending", "2026-01-09"),
    row(13, "Verified", "2025-12-31"),
  ];
  const d = dashboard(data, start, now, defaultPolicy);
  expect(d).toMatchObject({
    pending: 5,
    blocked: 2,
    verified: 1,
    urgent: 1,
    expired: 1,
    beforeSetup: 1,
    invalid: 3,
  });
  expect(d.leads.filter((l) => l.bulk).map((l) => l.listing)).toEqual([
    "example:1",
    "example:2",
  ]);
  expect(d.leads[2].page).toBe("a".repeat(32));
  expect(d.leads[0].row).toBe(older);
  expect(dashboard([...data].reverse(), start, now, ru)).toEqual(d);
});

test("keeps duplicate listing IDs and missing IDs out of bulk and counts repeated pages once", () => {
  const first = row(1);
  const d = dashboard(
    [
      first,
      first,
      row(2, "Blocked", start, " example:1 "),
      row(3, "Pending", start, " "),
      { ...row(4), id: "invalid" },
    ],
    start,
    now,
    defaultPolicy,
  );
  expect(d.leads).toHaveLength(3);
  expect(d.leads.every((l) => !l.bulk)).toBe(true);
});

test("eligibility includes the final instant and changes one millisecond later", () => {
  const end = Date.parse("2026-01-09");
  const rows = [row(1, "Pending", start)];
  expect(dashboard(rows, start, end, defaultPolicy)).toMatchObject({
    urgent: 1,
    leads: [{ bulk: true }],
  });
  expect(dashboard(rows, start, end + 1, defaultPolicy)).toMatchObject({
    expired: 1,
    urgent: 0,
    leads: [{ bulk: false }],
  });
  expect(() => dashboard(rows, "", end, defaultPolicy)).toThrow(
    "Invalid dashboard window",
  );
});

test.each([defaultPolicy, ru])(
  "localized summary and detail use the filtered index and report missing evidence for $language",
  (policy) => {
    const data = [row(1, "Blocked", start), row(3), row(2)];
    const d = dashboard(data, start, now, policy);
    const render = (view: "pending" | "blocked" | "status", i = 0) =>
      renderDashboard(d, view, i, now, policy);
    const russian = policy.language === "ru";
    expect(render("status")).toContain(
      russian ? "На проверке · 2" : "Pending · 2",
    );
    expect(render("pending", 1)).toContain("Listing ID · example:3");
    const text = render("blocked");
    expect(text).toContain("Listing ID · example:1");
    expect(text).toContain("2026-01-09 00:00:00 UTC");
    expect(text).toContain(
      russian ? "Проверьте источник" : "Review the source",
    );
    expect(text).toContain(russian ? "сборы" : "fees");
    expect(text).not.toMatch(/https|403|404/);
    expect(render("pending", 3)).not.toContain("example:");
    expect(
      render("pending").split(russian ? "до пляжа" : "beach route"),
    ).toHaveLength(2);
  },
);

test("optional route checks and included parking do not fabricate missing charges or routes", () => {
  const flat = row(1);
  flat.properties.Parking = { number: null };
  flat.properties.Garage = { select: { name: "Included" } };
  flat.properties.Fees = { number: 0 };
  flat.properties.Apartment = {
    title: [{ plain_text: "Line\n\u202e" + "a".repeat(4096) }],
  };
  const policy = {
    ...defaultPolicy,
    beachMinutes: null,
    officeMinutes: null,
    earlyBeachMinutes: null,
  };
  const d = dashboard([flat], start, now, policy);
  const text = renderDashboard(d, "pending", 0, now, policy);
  expect(text).not.toMatch(/route|parking|fees|\u202e|Line\n/);
  expect(text).toContain("Meets the alert rules");
  expect(text.length).toBeLessThan(600);
});

test("undated and expired rows remain individually reviewable without inventing evidence", () => {
  const undated = row(1);
  undated.properties["First seen"] = {};
  for (const key of ["Apartment", "Listing ID", "Rent", "Beds"])
    delete undated.properties[key];
  const d = dashboard(
    [
      undated,
      row(2, "Pending", "2025-12-01"),
      row(3, "Blocked", start, "x".repeat(2001)),
    ],
    start,
    now,
    defaultPolicy,
  );
  expect(d.leads.some((l) => l.bulk)).toBe(false);
  const expired = renderDashboard(d, "pending", 0, now, defaultPolicy);
  expect(expired).toContain("Expired");
  expect(expired).toContain("Individual review only");
  const text = renderDashboard(d, "pending", 1, now, defaultPolicy);
  expect(text).toContain("Listing ID · ?");
  expect(text).toContain("Check first seen date");
  expect(text).toContain("rent, bedrooms");
  expect(text).not.toContain("€");
});

test("email evidence requires a current identity and a plausible match, never a normal alert", () => {
  function email(id: number, check = "Blocked") {
    const r = row(id, check, undefined, "idealista:" + id);
    r.properties.Notes = { rich_text: [{ plain_text: "private email-only" }] };
    r.properties.URL = {
      url: "https://www.idealista.com/inmueble/" + id + "/",
    };
    return r;
  }
  const a = email(1),
    b = email(2, "Pending"),
    c = email(3),
    d = email(4),
    e = email(5),
    f = email(6),
    g = email(7),
    h = email(8, "Pending"),
    i = email(9);
  c.properties.URL = a.properties.URL;
  d.properties.Beds = { number: 1 };
  e.properties.Fees = { number: 500 };
  f.properties["Office car"] = { number: 100 };
  delete g.properties.Notes;
  h.properties["Office car"] = { number: 10 };
  h.properties["Beach car"] = { number: 10 };
  i.properties.URL = {
    url: "https://www.idealista.com/inmueble/9/?tracking=private",
  };
  const data = dashboard([a, b, c, d, e, f, g, h, i], start, now, ru);
  expect(reviewLeads(data, "email", ru).map((l) => l.row)).toEqual([a, b]);
  const text = renderDashboard(data, "email", 0, now, ru);
  expect(text).toContain("Наличие не подтверждено");
  expect(text).toContain("от €1500");
  expect(text).toContain("сборы");
  expect(text).not.toContain("private");
  expect(a.properties.Check.select?.name).toBe("Blocked");
});
