import type { Apartment } from "@rentswoop/housing";
import { listingMedia } from "./listing-media.ts";

// Only resolve a stored, validated cover belonging to a matching public
// listing. Callers must authorize the user and check shortlist membership.
export function photoLoader(row: Apartment) {
  const listing = row.properties["Listing ID"]?.rich_text
    ?.map((t) => t.plain_text)
    .join("")
    .trim();
  if (!listing) return;
  const media = listingMedia(
    row,
    row.id.replaceAll("-", "").toLowerCase(),
    listing,
  );
  const url = media.photo;
  if (media.listing && url) return () => jpeg(url);
}
export function eligiblePhoto(row: Apartment) {
  return !!photoLoader(row);
}
export async function atlasPhoto(row: Apartment) {
  return photoLoader(row)?.();
}

const maxBytes = 2 * 1024 * 1024;
async function jpeg(url: string) {
  const response = await fetch(url, {
    redirect: "manual",
    signal: AbortSignal.timeout(6000),
    headers: { Accept: "image/jpeg" },
  });
  if (
    response.status !== 200 ||
    response.redirected ||
    response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
      "image/jpeg" ||
    Number(response.headers.get("content-length")) > maxBytes
  ) {
    await response.body?.cancel();
    return;
  }
  const reader = response.body?.getReader();
  if (!reader) return;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  if (
    bytes.length < 5 ||
    bytes[0] !== 255 ||
    bytes[1] !== 216 ||
    bytes[2] !== 255 ||
    bytes[size - 2] !== 255 ||
    bytes[size - 1] !== 217
  )
    return;
  return bytes;
}
