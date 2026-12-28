import { afterEach, expect, test, vi } from "vitest";
import {
  networkRoutes,
  type RouteInput,
  type RouteFetcher,
} from "../scripts/network-routes.ts";

const observed = "2025-01-03T08:30:00.000Z";
const recorded = {
  observed,
  source: "OSRM",
  durationSeconds: 2400,
  distanceMeters: 10000,
  snapMeters: [12, 8] as const,
};
const transit = { observed, source: "Timetable", minutes: 48 };
function trip(): RouteInput {
  return {
    publicLandmarks: true,
    origin: [10.123456, 10.123456],
    office: { point: [10.2, 10.2], accessMinutes: 10, limitMinutes: 50 },
    beach: { point: [10.15, 10.18], accessMinutes: 12, limitMinutes: 30 },
  };
}
function result(seconds: number) {
  return Response.json({
    code: "Ok",
    routes: [{ duration: seconds, distance: 5400 }],
    waypoints: [
      { distance: 30, name: "private" },
      { distance: 24, name: "hidden" },
    ],
  });
}
afterEach(() => {
  vi.useRealTimers();
});

test("public landmarks only, sequential OSRM calls and no coordinates or raw data in output", async () => {
  vi.useFakeTimers();
  const starts: number[] = [];
  const fetcher = vi.fn<RouteFetcher>(async () => {
    starts.push(Date.now());
    return result(starts.length === 1 ? 2400 : 1080.1);
  });
  const pending = networkRoutes(trip(), { live: true, fetcher });
  await vi.runAllTimersAsync();
  const report = await pending;
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(1000);
  expect(fetcher.mock.calls[0][0]).toMatch(
    /^https:\/\/router\.project-osrm\.org\/route\/v1\/driving\/10\.123456,10\.123456;10\.200000,10\.200000\?/,
  );
  expect(fetcher.mock.calls[0][1]).toMatchObject({
    redirect: "manual",
    credentials: "omit",
  });
  expect(report).toMatchObject({
    traffic: "unmodeled",
    office: {
      car: {
        status: "ok",
        distanceMeters: 5400,
        travelMinutes: 40,
        totalMinutes: 50,
        withinLimit: true,
      },
      withinLimit: true,
    },
    beach: {
      car: {
        status: "ok",
        travelMinutes: 19,
        totalMinutes: 31,
        withinLimit: false,
      },
      withinLimit: null,
    },
  });
  expect(JSON.stringify(report)).not.toMatch(/10\.123456|private|hidden/);
});

test("offline records keep per-mode evidence, first and last mile, and independent limits", async () => {
  const data = trip();
  data.office.recorded = { ...recorded, durationSeconds: 2401 };
  data.office.transit = transit;
  data.beach.recorded = recorded;
  data.beach.transit = { ...transit, minutes: 31 };
  const fetcher = vi.fn<RouteFetcher>();
  const report = await networkRoutes(data, { fetcher });
  expect(fetcher).not.toHaveBeenCalled();
  expect(report.office).toMatchObject({
    car: {
      travelMinutes: 41,
      accessMinutes: 10,
      totalMinutes: 51,
      withinLimit: false,
    },
    transit: {
      source: "Timetable",
      observed,
      totalMinutes: 48,
      withinLimit: true,
    },
    withinLimit: true,
  });
  expect(report.beach.withinLimit).toBe(false);
  delete data.office.accessMinutes;
  delete data.office.transit;
  data.beach.recorded = { ...recorded, snapMeters: [20, 151] };
  expect(await networkRoutes(data)).toMatchObject({
    office: {
      car: { totalMinutes: null, withinLimit: null },
      withinLimit: null,
    },
    beach: {
      car: { status: "off_network", withinLimit: null },
      withinLimit: null,
    },
  });
});

test("missing origins remain unknown even with recorded evidence", async () => {
  const data = trip();
  delete data.origin;
  const fetcher = vi.fn<RouteFetcher>();
  await networkRoutes(data, { live: true, fetcher });
  expect(fetcher).not.toHaveBeenCalled();
  data.office.recorded = recorded;
  data.beach.transit = transit;
  const report = await networkRoutes(data);
  expect(report.office.car.status).toBe("unknown");
  expect(report.beach.transit.status).toBe("unknown");
});

test("validate all private inputs before calling a router", async () => {
  const data = trip(),
    fetcher = vi.fn<RouteFetcher>();
  for (const patch of [
    { publicLandmarks: false },
    { origin: [0, 91] },
    { origin: [NaN, 0] },
    { beach: { ...data.beach, point: [181, 40] } },
    { beach: { ...data.beach, point: data.origin } },
    { beach: { ...data.beach, recorded } },
    { beach: { ...data.beach, limitMinutes: 0 } },
    { beach: { ...data.beach, accessMinutes: -1 } },
    {
      beach: { ...data.beach, transit: { ...transit, source: "user@private" } },
    },
    { beach: { ...data.beach, transit: { ...transit, minutes: 0 } } },
  ])
    await expect(
      networkRoutes({ ...data, ...patch } as RouteInput, {
        live: true,
        fetcher,
      }),
    ).rejects.toThrow("Invalid route input");
  expect(fetcher).not.toHaveBeenCalled();
  for (const patch of [
    { mode: "transit" },
    { observed: "2200-01-01T10:00:00.000Z" },
    { durationSeconds: -1 },
    { distanceMeters: 0 },
    { snapMeters: [1] },
    { snapMeters: [-1, 2] },
  ])
    await expect(
      networkRoutes({
        ...data,
        office: { ...data.office, recorded: { ...recorded, ...patch } },
      } as RouteInput),
    ).rejects.toThrow("Invalid route input");
});

test.each([301, 401, 403, 429])(
  "HTTP %s stops live work without retries",
  async (status) => {
    vi.useFakeTimers();
    const fetcher = vi.fn<RouteFetcher>(
      async () => new Response(null, { status }),
    );
    const pending = networkRoutes(trip(), { live: true, fetcher });
    await vi.runAllTimersAsync();
    expect(await pending).toMatchObject({
      office: { car: { status: "blocked" } },
      beach: { car: { status: "blocked" } },
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  },
);

test("no route and malformed numeric evidence do not produce travel times", async () => {
  vi.useFakeTimers();
  const fetcher = vi
    .fn<RouteFetcher>()
    .mockResolvedValueOnce(Response.json({ code: "NoRoute" }, { status: 400 }))
    .mockResolvedValueOnce(result(-1));
  const pending = networkRoutes(trip(), { live: true, fetcher });
  await vi.runAllTimersAsync();
  const report = await pending;
  expect(report.office.car).toEqual({
    status: "unreachable",
    withinLimit: null,
  });
  expect(report.beach.car).toEqual({
    status: "unavailable",
    withinLimit: null,
  });
});

test("discard oversized replies and redact errors from the network client", async () => {
  vi.useFakeTimers();
  const fetcher = vi
    .fn<RouteFetcher>()
    .mockResolvedValueOnce(
      Response.json({
        code: "Ok",
        private: "x".repeat(65536),
        routes: [{ duration: 500, distance: 2500 }],
        waypoints: [{ distance: 5 }, { distance: 7 }],
      }),
    )
    .mockRejectedValueOnce(Error("private coordinates"));
  const pending = networkRoutes(trip(), { live: true, fetcher });
  await vi.runAllTimersAsync();
  const report = await pending;
  expect(report.office.car.status).toBe("unavailable");
  expect(report.beach.car.status).toBe("unavailable");
  expect(JSON.stringify(report)).not.toContain("private");
});
