import { test, expect } from "vitest";
import { coverPhoto } from "../src/listing-media.ts";

// Only the literal, inert HTML grammar in this fixture. Never feed real mail.
function candidate(digest: string, id: string, existing?: string) {
  if (existing || !/^(idealista|fotocasa):[1-9]\d*$/.test(id)) return;
  const blocks = digest
    .split("\n")
    .filter((line) => line.startsWith('<article data-id="' + id + '">'));
  if (blocks.length !== 1) return;
  const image =
    /^<article data-id="[^"]+"><img src="([^"]+)"><\/article>$/.exec(blocks[0]);
  if (!image) return;
  return coverPhoto({
    id: "synthetic",
    url: "https://example.test",
    properties: {
      "Listing ID": { rich_text: [{ plain_text: id }] },
      "Photo URL": { url: image[1] },
    },
  });
}
const dated =
  "https://static.fotocasa.es/images/anuncio/2026/01/02/123456789/9876543210.jpg?rule=f_640x480_jpg_70";
const uuid =
  "https://static.fotocasa.es/images/ads/11111111-2222-4333-8444-555555555555?rule=web_504x504_jpg_70";
const idealista = "https://img3.idealista.com/blur/500_375_mq/0/1.jpg";
const digest =
  '<article data-id="fotocasa:123456789"><img src="' +
  dated +
  '"></article>\n<article data-id="idealista:1"><img src="' +
  idealista +
  '"></article>\n<article data-id="fotocasa:2"><img src="' +
  uuid +
  '"></article>\n<article data-id="idealista:3"></article>';
const target = "fotocasa:123456789";
test("synthetic photo digest selects only the exact card and leaves existing covers alone", () => {
  expect(candidate(digest, target)).toBe(dated);
  expect(candidate(digest, "fotocasa:2")).toBe(uuid);
  expect(candidate(digest, "idealista:1")).toBe(idealista);
  expect(candidate(digest, "idealista:3")).toBeUndefined();
  expect(candidate(digest, target, "existing")).toBeUndefined();
  expect(candidate(digest + "\n" + digest, target)).toBeUndefined();
});
test.each([
  dated.replace("/123456789/", "/123456788/"),
  dated.replace("01/02", "02/30"),
  dated + "&tracking=1",
  dated.replace(".es/", ".es.example/"),
  dated + '"><img src="' + uuid,
  idealista,
])("reject mismatched or ambiguous images %#", (url) => {
  expect(candidate(digest.replace(dated, url), target)).toBeUndefined();
});
