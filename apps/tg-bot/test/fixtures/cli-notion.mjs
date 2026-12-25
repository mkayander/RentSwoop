// Preloaded only by cli-flow.node.test.ts in a read-only child process.
import { readFileSync } from "node:fs";

const { now, pages } = JSON.parse(readFileSync("pages.json", "utf8"));
Date.now = () => Date.parse(now);

globalThis.fetch = async (url, init) => {
  const page = pages.shift();
  if (
    !page ||
    typeof url !== "string" ||
    init?.method !== "POST" ||
    !url.startsWith(
      "https://api.notion.com/v1/data_sources/" +
        page.source +
        "/query?filter_properties=",
    ) ||
    init.headers?.Authorization !== "Bearer private-token"
  )
    process.exit(91);
  try {
    const body = JSON.parse(init.body);
    if (body.page_size !== 100 || body.start_cursor !== page.cursor)
      process.exit(91);
  } catch {
    process.exit(91);
  }
  return Response.json(page.response);
};

// The assistant can recover from unavailable services. A missed page must
// still fail this journey, including tests expecting a normal CLI error.
process.on("exit", () => {
  if (pages.length) process.exitCode = 92;
});
