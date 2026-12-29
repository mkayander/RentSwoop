// Both views use the same public overview. Keep the mutable tile and
// renderer state local to each viewer instance.
let overview;
export function loadOverview() {
  overview ??= load("city.json.gz").catch((error) => {
    overview = undefined;
    throw error;
  });
  return overview;
}
export async function load(file, signal) {
  const response = await fetch("./assets/" + file, {
    signal,
    credentials: "omit",
  });
  if (!response.ok) throw Error("Map unavailable");
  const raw = new Uint8Array(await response.arrayBuffer());
  if (raw[0] !== 31) return new Response(raw).json();
  const bytes = new Blob([raw])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  return await new Response(bytes).json();
}
