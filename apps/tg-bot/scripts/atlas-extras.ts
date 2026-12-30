import { garageRange } from "@rentswoop/housing/cost-evidence";
import { enrichedExtras } from "@rentswoop/housing/enrichment";
import { insight, surveyRecords } from "../src/atlas-insights.ts";
import { readFileSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import type { Apartment } from "@rentswoop/housing";
import type { AtlasSnapshot } from "@rentswoop/housing/atlas";
import { listingOrigin } from "@rentswoop/housing/location";
import { photoLoader } from "../src/atlas-photo.ts";

function surveys(file?: string) {
  const map = new Map<string, unknown>();
  if (!file) return map;
  if (!isAbsolute(file)) throw Error("Use a private absolute location");
  const stat = statSync(file);
  if (!stat.isFile() || stat.size > 1024 * 1024)
    throw Error("Invalid survey file");
  return surveyRecords(readFileSync(file, "utf8"));
}
type Extra = {
  photo?: boolean;
  enrichment?: ReturnType<typeof enrichedExtras>;
  insights?: ReturnType<typeof insight>;
};
type PhotoLoader = ReturnType<typeof photoLoader>;
// This index never enters a portable snapshot. Only the latest successful
// household refresh can grant access to photos, for at most five minutes.
export class AtlasExtras {
  readonly photos: boolean;
  readonly file?: string;
  private readonly items = new WeakMap<
    AtlasSnapshot,
    Map<
      string,
      {
        photo?: PhotoLoader;
        enrichment?: ReturnType<typeof enrichedExtras>;
        insights?: Extra["insights"];
      }
    >
  >();
  private current = new Map<string, PhotoLoader>();
  private until = 0;
  constructor(photos: boolean, file?: string) {
    this.photos = photos;
    this.file = file;
  }
  prepare(
    snapshot: AtlasSnapshot,
    rows: Map<string, Apartment>,
    now: number,
    all = [...rows.values()],
  ) {
    const index = new Map<
      string,
      {
        photo?: PhotoLoader;
        enrichment?: ReturnType<typeof enrichedExtras>;
        insights?: Extra["insights"];
      }
    >();
    const range = garageRange(all, now);
    const records = surveys(this.file);
    for (const home of snapshot.homes) {
      const row = rows.get(home.key);
      if (!row) continue;
      const photo = this.photos ? photoLoader(row) : undefined;
      const origin = listingOrigin(row, now);
      const insights =
        origin.precision === "neighborhood" || origin.precision === "building"
          ? insight(home, records.get(home.key), now)
          : undefined;
      const enrichment = enrichedExtras(row, now, range, home?.trips);
      if (photo || insights || enrichment)
        index.set(home.key, { photo, insights, enrichment });
    }
    this.items.set(snapshot, index);
  }
  expose(snapshot: AtlasSnapshot, mini: boolean, now: number) {
    const extras: Record<string, Extra> = {};
    const current = new Map<string, PhotoLoader>();
    for (const [key, item] of this.items.get(snapshot) ?? []) {
      const photo = !mini && !!item.photo;
      if (photo && item.photo) current.set(key, item.photo);
      if (photo || item.insights || item.enrichment)
        extras[key] = {
          photo,
          insights: item.insights,
          enrichment: item.enrichment,
        };
    }
    if (!mini) {
      this.current = current;
      this.until = now + 300000;
    }
    return extras;
  }
  invalidate() {
    this.current.clear();
    this.until = 0;
  }
  async photo(key: string, now: number, authorize?: () => Promise<void>) {
    const load = this.current.get(key);
    if (!load || now >= this.until) return;
    if (authorize) await authorize();
    if (this.current.get(key) !== load || Date.now() >= this.until) return;
    const bytes = await load();
    if (this.current.get(key) === load && Date.now() < this.until) return bytes;
  }
}
