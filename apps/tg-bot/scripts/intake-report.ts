import { readFileSync, statSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { intakeReport } from "../lib/intake.ts";
export * from "../lib/intake.ts";

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  try {
    const file = process.argv[2],
      info = statSync(file);
    if (process.argv.length !== 3 || !info.isFile() || info.size > 1048576)
      throw Error("Invalid input");
    console.log(
      JSON.stringify(intakeReport(JSON.parse(readFileSync(file, "utf8")))),
    );
  } catch {
    console.error(
      "Check the redacted intake ledger against docs/product/intake-decisions.md.",
    );
    process.exitCode = 1;
  }
}
