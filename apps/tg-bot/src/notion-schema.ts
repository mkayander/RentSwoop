// The rating is a separate, configurable write target, never a scan input.
export const scanProperties = {
  Apartment: "title",
  "Listing ID": "rich_text",
  URL: "url",
  "Photo URL": "url",
  "First seen": "date",
  Stage: "select",
  Check: "select",
  Rent: "number",
  Parking: "number",
  Fees: "number",
  Garage: "select",
  Pets: "select",
  Beds: "number",
  Useful: "number",
  "Office car": "number",
  "Office transit": "number",
  "Beach car": "number",
  "Beach transit": "number",
  Score: "number",
} as const;

export function isScanProperty(name: string) {
  return (
    name === "Housing facts" ||
    name === "Location evidence" ||
    name === "Rental evidence" ||
    Object.hasOwn(scanProperties, name)
  );
}

export function validateNotionSchema(
  properties: Record<string, { type: string }> | undefined,
  ratingProperty: string,
) {
  const issues: string[] = [];
  function check(name: string, type: string) {
    const expected = type === "rich_text" ? "Text (rich_text)" : type;
    if (!properties || !Object.hasOwn(properties, name))
      issues.push(`${name} missing (expected ${expected})`);
    else if (properties[name]?.type !== type)
      issues.push(`${name} has the wrong type (expected ${expected})`);
  }
  for (const [name, type] of Object.entries(scanProperties)) check(name, type);
  if (isScanProperty(ratingProperty))
    issues.push(
      "RATING_PROPERTY conflicts with a scan input. Choose a separate number column.",
    );
  else check(ratingProperty, "number");
  if (issues.length)
    throw new Error(
      "Fix the Notion data source (see docs/notion.md):\n- " +
        issues.join("\n- "),
    );
}
