import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { zipSync, strToU8 } from "fflate";

// Build only. The operator section must never be included in the public skill.
export function setupSkill(site: URL | undefined) {
  if (!site || site.protocol !== "https:" || site.href !== site.origin + "/")
    throw Error("Expected an HTTPS preview origin");
  const source = readFileSync("../../skills/rentswoop-setup/SKILL.md", "utf8");
  const segments = source.split(/<!-- preview-(?:start|end) -->/);
  if (
    segments.length !== 3 ||
    !source.includes(
      "<!-- preview-start -->" + segments[1] + "<!-- preview-end -->",
    ) ||
    segments[1].split("{{PREVIEW}}").length !== 2 ||
    /https?:|pnpm|operator handoff|AGENTS\.md/i.test(segments[1])
  )
    throw Error("Invalid preview boundaries");
  const prompt = segments[1]
    .trim()
    .replace("{{PREVIEW}}", new URL("/start/", site).href);
  const skill = [
    "---",
    "name: rentswoop-setup",
    "description: Guide a no-send RentSwoop rental preview with fictional homes and a private search draft. Use when asked to preview a rental search.",
    "---",
    "",
    prompt,
    "",
  ].join("\n");
  const archive = zipSync(
    { "rentswoop-setup/SKILL.md": strToU8(skill) },
    { level: 0, mtime: new Date(2026, 0, 1) },
  );
  return {
    prompt,
    archive,
    digest: createHash("sha256").update(archive).digest("hex"),
  };
}
