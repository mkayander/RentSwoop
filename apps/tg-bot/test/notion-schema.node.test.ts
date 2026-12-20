import { test, expect } from "vitest";
import { scanProperties, validateNotionSchema } from "../src/notion-schema.ts";

function schema(): Record<string, { type: string }> {
  return Object.fromEntries(
    Object.entries(scanProperties).map(([name, type]) => [name, { type }]),
  );
}

test("accepts extra properties and a separate default or legacy rating column", () => {
  for (const name of ["Rating", "Previous rating"])
    expect(() =>
      validateNotionSchema(
        {
          ...schema(),
          [name]: { type: "number" },
          Extra: { type: "checkbox" },
        },
        name,
      ),
    ).not.toThrow();
});

test("reports all contract errors together without echoing unexpected schema details", () => {
  const properties = schema();
  delete properties["Photo URL"];
  delete properties["Office transit"];
  properties["Listing ID"] = { type: "title" };
  properties["Beach car"] = { type: "untrusted" };
  properties["Unrelated"] = { type: "private" };
  expect(() => validateNotionSchema(properties, "Rating")).toThrow(
    "Fix the Notion data source (see docs/notion.md):\n- Listing ID has the wrong type (expected Text (rich_text))\n- Photo URL missing (expected url)\n- Office transit missing (expected number)\n- Beach car has the wrong type (expected number)\n- Rating missing (expected number)",
  );
});

test("rating must be numeric and never shadow a scan input", () => {
  for (const name of Object.keys(scanProperties))
    expect(() => validateNotionSchema(schema(), name)).toThrow(
      /RATING_PROPERTY conflicts/,
    );
  expect(() =>
    validateNotionSchema({ ...schema(), Rating: { type: "select" } }, "Rating"),
  ).toThrow(/Rating has the wrong type \(expected number\)/);
});
