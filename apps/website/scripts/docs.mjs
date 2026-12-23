import { writeFileSync, mkdirSync, readFileSync } from "node:fs";
// Only publish the three reviewed guides. Repo-relative links must work without GitHub access.
export function prepareDocs() {
  const dir = new URL("../src/content/docs/docs/", import.meta.url);
  mkdirSync(dir, { recursive: true });
  for (const [name, description] of Object.entries({
    setup:
      "Configure rental filters, pair a Telegram group and deploy RentSwoop to Cloudflare Workers.",
    notion:
      "Create the Notion rental database and understand costs, eligibility, scores and ratings.",
    operations:
      "Release, verify, troubleshoot and roll back a RentSwoop deployment.",
  })) {
    const [title, ...lines] = readFileSync(
      new URL("../../../docs/" + name + ".md", import.meta.url),
      "utf8",
    ).split("\n");
    const body = lines
      .join("\n")
      .replaceAll("](../README.md)", "](/docs/)")
      .replace(/\]\((setup|operations|notion)\.md\)/g, "](/docs/$1/)")
      .replace(/\[([^\]]+)\]\((product\/[^)]+)\)/g, "$1 (`docs/$2`)")
      .replace(/\[([^\]]+)\]\(\.\.\/([^)]+)\)/g, "$1 (`$2`)");
    writeFileSync(
      new URL(name + ".md", dir),
      [
        "---",
        "title: " + JSON.stringify(title.slice(2)),
        "description: " + JSON.stringify(description),
        "---",
        body,
      ].join("\n"),
    );
  }
}
