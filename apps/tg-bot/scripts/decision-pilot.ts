import { readFileSync, statSync } from "node:fs";

import { check, decisionPilot } from "./decision-pilot-core.ts";
import { template, evidenceReport } from "./decision-pilot-report.ts";
export { decisionPilot };

function input(file: string) {
  const stats = statSync(file);
  check(stats.isFile() && stats.size <= 32768);
  const data = readFileSync(file);
  check(data.length <= 32768);
  return JSON.parse(data.toString("utf8"));
}
if (import.meta.main) {
  try {
    const [option, file, ...more] = process.argv.slice(2);
    check(!more.length);
    if (option === "--template") {
      check(file === undefined);
      console.log(JSON.stringify(template(), null, 2));
    } else if (option === "--report") {
      check(!!file);
      console.log(JSON.stringify(evidenceReport(input(file))));
    } else {
      check(option && !option.startsWith("-") && file === undefined);
      console.log(JSON.stringify(decisionPilot(input(option))));
    }
  } catch {
    console.error(
      "Check the anonymous input against docs/product/worksheet.md.",
    );
    process.exitCode = 1;
  }
}
