// The portable file has no locations, source links, photos or credentials.
// A key is scoped to the installation and the exact page/listing pair.
const limit = 16;
const day = 86400000;
export const emptyHistory = () => ({ version: 1, samples: [], actions: [] });
const validKey = (value) =>
  typeof value === "string" && /^[a-f0-9]{32}$/.test(value);
const amount = (n) => n === null || (Number.isFinite(n) && n >= 0 && n <= 1e8);
const allowed = ["check", "hold", "pursue", "visit"];
const decisions = ["pursue", "dismiss", "undo"];
const exact = (record, keys) =>
  record &&
  typeof record === "object" &&
  !Array.isArray(record) &&
  Object.keys(record).sort().join(" ") === keys;

export function parseHistory(text, now = Date.now()) {
  const data = JSON.parse(text);
  let previous = -1;
  const validTime = (at) =>
    Number.isSafeInteger(at) && at >= 0 && at <= now + 60000;
  if (
    !exact(data, "actions samples version") ||
    data.version !== 1 ||
    !Array.isArray(data.samples) ||
    !Array.isArray(data.actions) ||
    data.samples.length > limit ||
    data.actions.length > 5000
  )
    throw Error("Invalid history");
  for (const sample of data.samples) {
    if (
      !exact(sample, "at homes") ||
      !validTime(sample.at) ||
      sample.at <= previous ||
      !sample.homes ||
      typeof sample.homes !== "object" ||
      Array.isArray(sample.homes) ||
      Object.keys(sample.homes).length > 2000
    )
      throw Error("Invalid observation");
    previous = sample.at;
    for (const [key, row] of Object.entries(sample.homes)) {
      if (
        !validKey(key) ||
        !Array.isArray(row) ||
        row.length !== 3 ||
        !amount(row[0]) ||
        !amount(row[1]) ||
        !allowed.includes(row[2]) ||
        (row[0] !== null && (row[1] === null || row[0] < row[1]))
      )
        throw Error("Invalid home");
    }
  }
  previous = -1;
  for (const entry of data.actions) {
    if (
      !exact(entry, "at key value") ||
      !validTime(entry.at) ||
      entry.at < previous ||
      !validKey(entry.key) ||
      !decisions.includes(entry.value)
    )
      throw Error("Invalid decision");
    previous = entry.at;
  }
  return data;
}

export function observe(log, catalog, now = Date.now()) {
  const at = Date.parse(catalog.asOf);
  if (
    catalog.coverage !== "complete" ||
    now - at > day ||
    at <= (log.samples.at(-1)?.at ?? -1)
  )
    return log;
  const homes = Object.fromEntries(
    catalog.homes.map((h) => [
      h.key,
      [h.floor ? null : h.price, h.monthly.rent, h.tier],
    ]),
  );
  return { ...log, samples: [...log.samples, { at, homes }].slice(-limit) };
}

export function decide(log, key, value, now = Date.now()) {
  const current = log.actions.findLast((e) => e.key === key)?.value ?? "undo";
  if (value === current) return log;
  const at = Math.max(now, log.actions.at(-1)?.at ?? 0);
  return { ...log, actions: [...log.actions, { key, value, at }].slice(-5000) };
}

export function restoredHistory(previous, catalog, now = Date.now()) {
  const keys = new Set(catalog.homes.map((h) => h.key));
  if (
    !previous.samples.some((s) =>
      Object.keys(s.homes).some((id) => keys.has(id)),
    ) &&
    !previous.actions.some((a) => keys.has(a.key))
  )
    throw Error("Unrelated catalog");
  const current = Date.parse(catalog.asOf);
  if (previous.samples.at(-1)?.at > current) throw Error("Older catalog");
  // The loaded catalog controls current values, even if an imported file
  // claims the same capture time.
  const samples = previous.samples.filter((s) => s.at < current);
  return observe({ ...previous, samples }, catalog, now);
}
const viable = (tier) => tier === "pursue" || tier === "visit";
export function changes(log, home, catalog) {
  const events = [];
  const { key } = home;
  const currentAt = Date.parse(catalog.asOf);
  for (let i = 1; i < log.samples.length; i++) {
    const { at, homes } = log.samples[i];
    const before = log.samples[i - 1].homes[key],
      after = homes[key];
    if (!after || at > currentAt) continue;
    if (!before) {
      // No claim about eligibility or availability before the first observation.
      if (Object.keys(log.samples[i - 1].homes).some((id) => homes[id]))
        events.push({ at, type: "new" });
      continue;
    }
    if (!viable(before[2]) && viable(after[2]))
      events.push({ at, type: "eligible" });
    else if (before[2] !== "visit" && after[2] === "visit")
      events.push({ at, type: "visit" });
    for (const [index, type] of ["total", "rent"].entries()) {
      const from = before[index],
        to = after[index];
      if (from !== null && to !== null && from !== to)
        events.push({ at, type, from, to });
    }
  }
  const actions = log.actions.filter((e) => e.key === key);
  const decision = actions.at(-1)?.value ?? "undo";
  const latest = log.samples.at(-1);
  const live =
    latest?.at === currentAt &&
    Date.now() - currentAt <= day &&
    catalog.coverage === "complete" &&
    latest.homes[key];
  const recent = live
    ? events.filter(
        (e) =>
          e.at === currentAt &&
          (e.type !== "eligible" || viable(home.tier)) &&
          (e.type !== "visit" || home.tier === "visit"),
      )
    : [];
  return {
    decision,
    recent,
    events: [...events, ...actions.map((e) => ({ at: e.at, type: e.value }))]
      .sort((a, b) => a.at - b.at)
      .reverse(),
  };
}
