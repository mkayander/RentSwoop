import { expect, test, vi } from "vitest";
import { checkRentals } from "../scripts/rental-check.ts";
import { parsePage } from "../scripts/primary-page.ts";
type Batch = Parameters<typeof checkRentals>[0];
const now = Date.parse("2026-02-02T00:00:00.000Z");
const home = (n: number) => ({
  listing: "idealista:" + n,
  url: "https://www.idealista.com/en/inmueble/" + n + "/",
  area: "Central",
  rent: 1300,
  beds: 2,
  stage: "New",
  check: "Pending",
  readBack: true,
});
function batch(): Batch {
  return { mode: "intake", inventoryComplete: true, homes: [home(1)] };
}
test("a read-back triggers a primary check, a fresh replay skips it and a changed price needs review", async () => {
  const data = batch();
  const verify: NonNullable<Parameters<typeof checkRentals>[1]> = async (h) =>
    parsePage(
      h,
      `<title>Flat for rent in Central</title><link rel="canonical" href="${h.url}"><p>1,300 €/month 2 bed.</p>`,
    );
  const first = await checkRentals(data, verify, now);
  expect(first.results[0]).toMatchObject({
    status: "Verified",
    change: "confirmed",
  });
  data.homes[0].checked = first.results[0].observed;
  expect((await checkRentals(data, verify, now)).results).toEqual([]);
  data.homes[0].rent = 1250;
  expect(
    (await checkRentals(data, verify, now + 86400000)).results[0],
  ).toMatchObject({ change: "review", reasons: ["rent"] });
});
test("unsafe and incomplete inputs never fetch and a suspicious batch stays on hold", async () => {
  const read = vi.fn<NonNullable<Parameters<typeof checkRentals>[1]>>();
  const data = batch();
  data.homes = [
    { ...home(1), readBack: false },
    { ...home(2), busy: true },
    { ...home(3), hold: true },
    { ...home(4), stage: "History" },
    { ...home(5), url: home(1).url },
    { ...home(6), check: "Removed" },
    { ...home(7), description: "Pay to book the viewing" },
  ];
  expect(
    (await checkRentals({ ...data, inventoryComplete: false }, read)).complete,
  ).toBe(false);
  const result = await checkRentals(data, read);
  expect(result.results).toHaveLength(1);
  expect(result.results[0]).toMatchObject({
    status: "Conflict",
    reasons: ["viewing_payment"],
  });
  expect(read).not.toHaveBeenCalled();
  await expect(
    checkRentals({ ...data, homes: [home(1), home(1)] }, read),
  ).rejects.toThrow("Invalid review batch");
});
test("daily rechecks require full queue coverage, honor rank, prioritize stale evidence, and stop on denial", async () => {
  const data = batch();
  data.mode = "daily";
  data.homes = Array.from({ length: 7 }, (_, i) => ({
    ...home(i + 1),
    check: "Verified",
    checked: new Date(now - i * 86400000).toISOString(),
  }));
  const read = vi
    .fn<NonNullable<Parameters<typeof checkRentals>[1]>>()
    .mockResolvedValue({ status: "Verified", reasons: [] });
  expect((await checkRentals(data, read, now)).complete).toBe(false);
  expect(read).not.toHaveBeenCalled();
  data.queueComplete = true;
  const r = await checkRentals(data, read, now);
  expect(r.results.map((t) => t.listing)).toEqual(
    [6, 5, 4, 3, 2].map((n) => home(n).listing),
  );
  read.mockResolvedValueOnce({ status: "Blocked", reasons: ["denied"] });
  const blocked = await checkRentals(data, read, now);
  expect(blocked.complete).toBe(false);
  expect(blocked.results).toHaveLength(1);
  expect(blocked.results[0].change).toBe("unconfirmed");
});

test("distinguishes holds, bad read-backs and a subsequent withdrawal", async () => {
  const data = batch();
  data.homes.push(
    { ...home(2), description: "Pay to book the viewing" },
    { ...home(3), readBack: false },
  );
  const read = vi
    .fn<NonNullable<Parameters<typeof checkRentals>[1]>>()
    .mockResolvedValueOnce({ status: "Verified", reasons: [] })
    .mockResolvedValueOnce({ status: "Removed", reasons: ["withdrawn"] });
  const first = await checkRentals(data, read, now);
  expect(first).toMatchObject({
    complete: false,
    deferred: 1,
    results: [{ change: "confirmed" }, { change: "review" }],
  });
  const daily: Batch = {
    ...data,
    mode: "daily",
    queueComplete: true,
    homes: first.results.map((r, i) => ({
      ...data.homes[i],
      check: r.status,
      checked: r.observed,
    })),
  };
  expect(await checkRentals(daily, read, now + 60000)).toMatchObject({
    complete: true,
    skipped: 2,
    results: [],
  });
  expect(await checkRentals(daily, read, now + 86400000)).toMatchObject({
    complete: true,
    skipped: 1,
    results: [{ change: "withdrawn" }],
  });
  expect(read).toHaveBeenCalledTimes(2);
});

test("opt-in wires the existing importer and reviewer without changing the schedule or photo task", async () => {
  const { checkProfile, example, templates } =
    await import("../scripts/installation.ts");
  const original = { ...example, photos: true, archiveProcessedMail: true };
  const before = templates(original, {});
  const after = templates(
    checkProfile({ ...original, rentalChecks: true }),
    {},
  );
  expect(templates({ ...original, rentalChecks: false }, {})).toEqual(before);
  expect(after.map(({ prompt: _prompt, ...other }) => other)).toEqual(
    before.map(({ prompt: _prompt, ...other }) => other),
  );
  expect(after[0].prompt).toContain("rental:check");
  expect(after[0].prompt.indexOf("rental:check")).toBeLessThan(
    after[0].prompt.indexOf("batch_modify_email"),
  );
  for (const command of [
    "garage:search",
    "network:routes",
    "rental:check",
    "intake:audit",
  ])
    expect(after[1].prompt).toContain(command);
  expect(after[2]).toEqual(before[2]);
  expect(() =>
    checkProfile(Object.assign({}, original, { rentalChecks: "false" })),
  ).toThrow("profile");
});
