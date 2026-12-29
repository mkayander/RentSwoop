import { spawnSync } from "node:child_process";
import { fileURLToPath, URL } from "node:url";
import { expect, test } from "vitest";
import { sites } from "../scripts/sites.ts";

test("the public inventory is complete and nearest results are local, ordered and do not echo private input", () => {
  const { gyms, beaches } = sites([]);
  expect(gyms).toHaveLength(75);
  expect(beaches).toHaveLength(44);
  for (const [kind, list] of [
    ["gyms", gyms],
    ["beaches", beaches],
  ] as const) {
    const { latitude, longitude } = list[0];
    const byFlags = sites([
      "--lat",
      String(latitude),
      "--lon",
      String(longitude),
      "--limit",
      "3",
    ]);
    expect(byFlags[kind]).toHaveLength(3);
    expect(byFlags[kind][0]).toEqual({ ...list[0], km: 0 });
    const byInput = sites(["--stdin", "--limit", "3"], () =>
      JSON.stringify({ latitude, longitude, extra: "private" }),
    );
    expect(byInput).toEqual(byFlags);
    expect(JSON.stringify(byInput)).not.toContain("private");
    const [a, b, c] = byInput[kind] as { km: number }[];
    expect(a.km).toBeLessThan(b.km);
    expect(b.km).toBeLessThanOrEqual(c.km);
  }
  const point = sites(["--lat", "41.395", "--lon", "2.19"]);
  expect(point.gyms).toHaveLength(1);
  expect(point.beaches).toHaveLength(1);
  expect(JSON.stringify(point)).not.toMatch(/41\.395[,}]/);
});

test("incomplete or out-of-coverage origins and invalid limits fail closed", () => {
  const args = ["--lat", "41.395", "--lon", "2.19"];
  for (const flags of [
    ["--lat", "41"],
    ["--limit", "2"],
    [...args, "--stdin"],
    [...args, "--lat", "41.4"],
    ["--lat", "2.19", "--lon", "41.395"],
    ["--lat", "NaN", "--lon", "2.19"],
    ["--lat", "41.4", "--lon", "3.3"],
    ["--live"],
    ...["0", "1.2", "100", "-1"].map((n) => [...args, "--limit", n]),
  ])
    expect(() => sites(flags)).toThrow(
      /Usage:|Barcelona road coverage|Unknown option|ambiguous/,
    );
  for (const invalid of [
    "{",
    "null",
    "[]",
    '{"latitude":"41.395","longitude":2.19}',
  ])
    expect(() => sites(["--stdin"], () => invalid)).toThrow(
      /JSON|Barcelona road coverage/,
    );
});

test("the command reports a generic error for malformed private data", () => {
  const path = fileURLToPath(new URL("../scripts/sites.ts", import.meta.url));
  const result = spawnSync(process.execPath, [path, "--stdin"], {
    input: '{"private-data":oops}',
    encoding: "utf8",
  });
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).toMatch(/^Usage: pnpm sites/);
  expect(result.stderr).not.toContain("private-data");
});
