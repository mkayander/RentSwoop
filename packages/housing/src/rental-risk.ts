export type RentalCard = {
  listing: string;
  address?: string;
  description?: string;
  photo?: string;
  rent: number;
  beds?: number;
  areaM2?: number;
};

type Reason =
  | "viewing_payment"
  | "repeated_photo"
  | "repeated_description"
  | "repeated_low_price_layout";

function words(text: string) {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/&(?:nbsp|apos|quot|amp);|&#39;/g, " ")
    .replace(/[^\p{L}\d]+/gu, " ")
    .trim();
}

// Only compare numbered streets. Collapse spelling variants, city suffixes
// and unit numbers so a building advertised by two agencies counts once.
function building(address: string) {
  const match = /^(.+?) (\d+)[a-z]?(?: |$)/.exec(
    words(address.replaceAll("·", "")),
  );
  if (!match) return;
  const street = match[1]
    .replace(
      /^(?:carrer|calle|c|passeig|paseo|pg|avinguda|avenida|av|placa|plaza|pl) /,
      "",
    )
    .replace(/^(?:de |del |d )?(?:la |l |les |los |el )?/, "");
  if (
    street.length >= 2 &&
    !/\d/.test(street) &&
    /^[1-9]\d{0,4}$/.test(match[2])
  )
    return street + " " + Number(match[2]);
}

export function paymentRequest(description: string) {
  // Look for a payment tied to booking or attending a viewing, not an
  // ordinary rental deposit, generic fraud warning or post-visit payment.
  return description
    .split(/[;!?\n]|\.(?!\d)|,\s*(?=(?:call|contact|llam|contacta)\w*\b)/i)
    .some((part) => {
      const s = words(part);
      if (
        /\b(no|mai|sin|sense|never|not|without|avoid|don t|free of charge|gratuit[ao])\b/.test(
          s,
        )
      )
        return false;
      const money =
        /\b(?:bizum|transferencia|paga[rs]?|pague|pago|pagament|abonar?|ingres[oa]|deposit[oa]?|pay(?:ment)?|transfer|fee)\b/.exec(
          s,
        );
      const viewing =
        /\b(?:antes de|para|per|abans de|before|prior to|to book|to reserve|to schedule|for|concertar|reservar|confirmar)\b.{0,42}\b(?:visita(?:r|s)?|viewing|visit|tour|appointment|cita)\b/.exec(
          s,
        );
      const reversed =
        /\b(?:visita(?:r|s)?|viewing|visit|tour|appointment|cita)\b.{0,22}\b(?:requiere|exige|necessari|requires?|costs?|cuesta|costa|fee)\b/.exec(
          s,
        );
      const visit = viewing ?? reversed;
      return (
        !!visit &&
        ((!!money && Math.abs(visit.index - money.index) <= 80) ||
          /\b(?:costs?|cuesta|costa)\s+\d+/.test(
            s.slice(visit.index, visit.index + 60),
          ))
      );
    });
}

// Compare already validated covers or caller-supplied content fingerprints.
// Never download photos. A dated Fotocasa URL is unit-specific by design.
function cover(card: RentalCard) {
  const photo = card.photo ?? "";
  if (/^sha256:[a-f0-9]{64}$/i.test(photo)) return photo.toLowerCase();
  if (photo.includes("..")) return;
  if (card.listing.startsWith("idealista:")) {
    const id =
      /^https:\/\/img\d+\.idealista\.com\/blur\/([\w./-]+\.jpe?g)$/i.exec(
        photo,
      )?.[1];
    if (id && !/placeholder|default|no[-_]?photo|logo/i.test(id))
      return "idealista:" + id;
  }
  if (card.listing.startsWith("fotocasa:")) {
    const match =
      /^https:\/\/static\.fotocasa\.es\/images\/ads\/([a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})\?rule=(?:web_(\d{1,4})x(\d{1,4})_jpg_(\d{1,3})|f_640x480_jpg_70)$/i.exec(
        photo,
      );
    if (
      match &&
      (!match[2] ||
        (Number(match[2]) >= 1 &&
          Number(match[2]) <= 4096 &&
          Number(match[3]) >= 1 &&
          Number(match[3]) <= 4096 &&
          Number(match[4]) >= 1 &&
          Number(match[4]) <= 100))
    )
      return "fotocasa:" + match[1].toLowerCase();
  }
}

function validate(c: RentalCard) {
  if (
    !c ||
    typeof c.listing !== "string" ||
    !/^[a-z][a-z0-9_-]{0,24}:[\w-]{1,64}$/.test(c.listing) ||
    !Number.isFinite(c.rent) ||
    c.rent <= 0 ||
    c.rent > 100000 ||
    (c.beds !== undefined &&
      (!Number.isInteger(c.beds) || c.beds < 0 || c.beds > 99)) ||
    (c.areaM2 !== undefined &&
      (!Number.isFinite(c.areaM2) || c.areaM2 <= 0 || c.areaM2 > 10000)) ||
    (c.description !== undefined &&
      (typeof c.description !== "string" || c.description.length > 16384)) ||
    (c.address !== undefined &&
      (typeof c.address !== "string" || c.address.length > 512)) ||
    (c.photo !== undefined &&
      (typeof c.photo !== "string" || c.photo.length > 1024))
  )
    throw Error("Invalid rental risk input");
}

/** Screen a recent alert window. A hold requests review, never a fraud verdict.
 * Address strings use street, building number, then optional locality. */
export function screenRentals(cards: readonly RentalCard[]) {
  if (!Array.isArray(cards) || cards.length > 2000)
    throw Error("Invalid rental risk batch");
  // An ID moving between addresses cannot corroborate a cluster. Retain
  // explicit payment warnings even if the location is unknown or disputed.
  const buildings = new Map<string, string | null>();
  for (const card of cards) {
    validate(card);
    const address = building(card.address ?? "");
    if (!address) continue;
    const prev = buildings.get(card.listing);
    buildings.set(
      card.listing,
      prev === undefined || prev === address ? address : null,
    );
  }
  const results = new Map<string, Set<Reason>>();
  const groups = new Map<
    string,
    {
      addresses: Set<string>;
      listings: Set<string>;
      reason: Reason;
      threshold: number;
    }
  >();
  for (const card of cards) {
    const { listing, rent, beds, areaM2, description = "" } = card;
    const reasons = results.get(listing) ?? new Set<Reason>();
    results.set(listing, reasons);
    if (paymentRequest(description)) reasons.add("viewing_payment");
    const address = buildings.get(listing);
    if (!address) continue;
    const group = (reason: Reason, threshold: number, fingerprint: string) => {
      const key = reason + ":" + fingerprint;
      const cluster = groups.get(key) ?? {
        addresses: new Set<string>(),
        listings: new Set<string>(),
        reason,
        threshold,
      };
      if (cluster.listings.has(listing)) return;
      cluster.listings.add(listing);
      cluster.addresses.add(address);
      groups.set(key, cluster);
    };

    const photo = cover(card);
    if (photo) group("repeated_photo", 2, photo);
    if (beds === undefined || areaM2 === undefined) continue;
    const layout = [rent, beds, areaM2].join("/");
    const normalized = words(description);
    if (
      normalized.length >= 60 &&
      new Set(normalized.split(" ")).size >= 10 &&
      !/\b(?:housinganywhere|spotahome)\b/.test(normalized)
    )
      group("repeated_description", 3, layout + ":" + normalized);
    // A conservative Barcelona fallback for terse alerts without cover/text.
    if (rent <= 900 && rent / areaM2 <= 12)
      group("repeated_low_price_layout", 4, layout);
  }

  for (const { addresses, listings, reason, threshold } of groups.values()) {
    if (addresses.size >= threshold)
      for (const id of listings) results.get(id)!.add(reason);
  }
  return [...results].map(([listing, reasons]) => ({
    listing,
    hold: reasons.size > 0,
    reasons: [...reasons].sort(),
  }));
}
