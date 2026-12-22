import { defaultPolicy } from "@rentswoop/housing";
export function validatePolicy(settings: Record<string, unknown>) {
  for (const [key, value] of Object.entries(settings)) {
    const valid =
      (key === "workspaceException" || Object.hasOwn(defaultPolicy, key)) &&
      (key === "language"
        ? value === "en" || value === "ru"
        : key === "requirePets" || key === "workspaceException"
          ? typeof value === "boolean"
          : (key.endsWith("Minutes") && value === null) ||
            (typeof value === "number" &&
              Number.isFinite(value) &&
              value >= 0));
    if (!valid) throw Error("Invalid search policy setting: " + key);
  }
}
