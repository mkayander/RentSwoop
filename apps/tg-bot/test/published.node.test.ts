import { expect, test } from "vitest";
import { checkPublication, targetConfig } from "../scripts/published.ts";

test("requires a published matching version and resolved commit", () => {
  const tag = "v1.2.3",
    sha = "a".repeat(40);
  const release = { tag_name: tag, draft: false };
  checkPublication(tag, release, sha);
  expect(() => checkPublication(tag, { ...release, draft: true }, sha)).toThrow(
    /published version/,
  );
  expect(() => checkPublication("v2.0.0", release, sha)).toThrow(
    /published version/,
  );
  expect(() => checkPublication(tag, release, "main")).toThrow(
    /published version/,
  );
  expect(() =>
    checkPublication("main", { ...release, tag_name: "main" }, sha),
  ).toThrow(/published version/);
});
test("preserves remote variables and limits target overrides to Worker and DB", () => {
  const template = { vars: { placeholder: true }, main: "src/worker.ts" };
  const target = {
    name: "example",
    d1_databases: [
      { binding: "DB", database_id: "test", database_name: "test" },
    ],
  };
  expect(targetConfig(template, { ...target })).toEqual({
    main: template.main,
    ...target,
  });
  expect(() => targetConfig(template, { ...target, d1_databases: [] })).toThrow(
    /Missing Worker/,
  );
});
