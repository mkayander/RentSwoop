import { observationPlan, observations } from "./observations.ts";
import { readFileSync, statSync } from "node:fs";
import { pathToFileURL } from "node:url";

const day = 86400000;
export function plan(start: string, weeklyDay: number) {
  if (
    !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):\d\d:00[+-]\d\d:\d\d$/.test(start) ||
    !Number.isFinite(Date.parse(start)) ||
    new Date(start.slice(0, 10)).toISOString().slice(0, 10) !==
      start.slice(0, 10) ||
    !Number.isInteger(weeklyDay) ||
    weeklyDay < 0 ||
    weeklyDay > 6
  )
    throw Error("Invalid pilot schedule");
  let rotation = 0;
  const slots = Array.from({ length: 14 }, (_, i) => {
    const date = new Date(Date.parse(start.slice(0, 10)) + i * day);
    const weekly = date.getUTCDay() === weeklyDay;
    return {
      scheduled: date.toISOString().slice(0, 10) + start.slice(10),
      source: weekly ? "weekly" : rotation++ % 2 ? "B" : "A",
      status: "pending",
      pages: 0,
      requests: 0,
      minutes: 0,
      searchMinutes: 0,
      backlogBefore: 0,
      backlogAfter: 0,
      incremental: [] as string[],
      reason: "",
    };
  });
  return {
    version: 1,
    start,
    weeklyDay,
    slots,
    baselineComplete: false,
    incident: false,
    displacedVerification: false,
  };
}
function requireValid(value: unknown) {
  if (!value) throw Error("Invalid pilot ledger");
}
// Only operator-reconciled aliases count. Never print aliases or private notes.
export function report(data: ReturnType<typeof plan>, now: number) {
  requireValid(
    data?.version === 1 &&
      Array.isArray(data.slots) &&
      data.slots.length === 14,
  );
  const expected = plan(data.start, data.weeklyDay);
  requireValid(
    [data.baselineComplete, data.incident, data.displacedVerification].every(
      (v) => typeof v === "boolean",
    ),
  );
  const units = new Set<string>();
  let completed = 0,
    weekly = 0,
    minutes = 0,
    missed = 0,
    backlogGrowth = false;
  for (const [i, slot] of data.slots.entries()) {
    const target = expected.slots[i];
    requireValid(
      slot.scheduled === target.scheduled &&
        slot.source === target.source &&
        ["pending", "missed", "partial", "complete"].includes(slot.status),
    );
    const extra = slot.source !== "weekly";
    requireValid(
      [slot.pages, slot.requests, slot.backlogBefore, slot.backlogAfter].every(
        (n) => Number.isSafeInteger(n) && n >= 0,
      ) &&
        Number.isFinite(slot.minutes) &&
        slot.minutes >= 0 &&
        Array.isArray(slot.incremental),
    );
    if (extra) {
      requireValid(
        slot.pages <= 2 &&
          slot.requests <= 8 &&
          Number.isFinite(slot.searchMinutes) &&
          slot.searchMinutes >= 0 &&
          slot.searchMinutes <= 8 &&
          slot.searchMinutes <= slot.minutes,
      );
      minutes += slot.minutes;
    }
    if (slot.status === "complete") {
      requireValid(Date.parse(slot.scheduled) <= now);
      if (extra) {
        requireValid(
          slot.searchMinutes > 0 &&
            slot.pages >= 1 &&
            slot.requests >= slot.pages &&
            slot.backlogBefore === 0,
        );
        completed++;
      } else weekly++;
    } else if (slot.status !== "pending") {
      requireValid(typeof slot.reason === "string" && slot.reason.trim());
      missed++;
    }
    if (slot.backlogAfter > slot.backlogBefore) backlogGrowth = true;
    for (const id of slot.incremental) {
      requireValid(
        extra &&
          slot.status === "complete" &&
          typeof id === "string" &&
          /^[a-zA-Z0-9_-]{1,48}$/.test(id),
      );
      units.add(id);
    }
  }
  const close = Date.parse(expected.slots[13].scheduled) + 2 * day;
  const perHour = minutes > 0 ? (units.size * 60) / minutes : null;
  const decision =
    data.incident || data.displacedVerification
      ? "stop"
      : now < close
        ? "pending"
        : weekly !== 2 ||
            completed + missed !== 12 ||
            completed / 12 < 0.9 ||
            !data.baselineComplete
          ? "adjust"
          : !units.size
            ? "stop"
            : units.size >= 2 &&
                perHour !== null &&
                perHour >= 1 &&
                !backlogGrowth
              ? "continue"
              : "adjust";
  return {
    decision,
    closeAt: new Date(close).toISOString(),
    scheduled: 12,
    completed,
    weekly,
    missed,
    pending: 14 - completed - weekly - missed,
    minutes,
    incremental: units.size,
    perHour,
    backlogGrowth,
  };
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  try {
    const [mode, value, weekday, ...rest] = process.argv.slice(2);
    if (mode === "plan" && weekday && !rest.length)
      console.log(JSON.stringify(plan(value, Number(weekday)), null, 2));
    else if ((mode === "report" || mode === "plan-v2") && value && !weekday) {
      const file = statSync(value);
      requireValid(file.isFile() && file.size <= 262144);
      const data = JSON.parse(readFileSync(value, "utf8"));
      console.log(
        JSON.stringify(
          mode === "plan-v2"
            ? observationPlan(data)
            : data.version === 2
              ? observations(data, Date.now())
              : report(data, Date.now()),
        ),
      );
    } else throw Error("Invalid request");
  } catch {
    console.error(
      "Check pilot schedule or ledger. See docs/product/discovery-pilot.md.",
    );
    process.exitCode = 1;
  }
}
