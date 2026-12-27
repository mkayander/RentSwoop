export type Range = [number, number];
type Routes = { office?: Range; beach?: Range };
const signals = {
  sale: /for sale|sale conflict|продаж(?:а|у|ей|и)|en venta/i,
  company:
    /compan(?:y|ies)[ -]only|only (?:for )?companies|только (?:для )?(?:компани|юрлиц|юридическ)/i,
  habitability:
    /(?:no|missing|нет|без) (?:c[eé]dula|habitability|сертификата пригодности)|(?:c[eé]dula|habitability).{0,30}(?:missing|отсутствует)/i,
  pets: /no (?:pets|cats)|(?:pets|cats) (?:not allowed|forbidden)|без (?:животных|кошек)|(?:животн|кошк|кот[ао])[а-яё]* (?:нельзя|запрещ|не разреш)|запрет (?:животных|кошек)/i,
  contract:
    /seasonal only|temporary only|short.term only|contract restriction|solo temporada|только (?:сезон|временн|краткосроч)|договор с НДС/i,
  duplicate:
    /(?:possible|suspected|likely) duplicate|(?:возможн|вероятн|подозрени).{0,15}дубл|тот же текст|одинаковый текст/i,
  parking:
    /parking (?:conflict|contradiction)|(?:парковк|гараж).{0,20}(?:конфликт|противореч)|конфликт.{0,24}(?:парковк|гараж)/i,
  conflict: /(?:^|\n)\s*(?:конфликт|conflict)\s*[:·]/i,
  availability:
    /public copy|public cross-post|публичная копия|availability unconfirmed|unconfirmed availability|наличие не подтвержден|снят[аоы]? с публикации|помечена снятой/i,
};
export type Terms = {
  rent: number;
  fees?: number;
  parking?: number;
  available?: boolean;
  residential?: boolean;
  resolved?: string[];
};
export const reviewWriterLimit = 2000;
export type Rejection =
  "identity" | "history" | "envelope" | "range" | "source" | "terms";
export type Review = {
  reviewState?: string;
  rejection?: Rejection;
  explicitConflict?: boolean;
  format?: "legacy" | "rs1" | "rs2" | "malformed";
  includedParking?: boolean;
  original?: Terms;
  prior?: string[];
  body: string;
  at: number;
  malformed: boolean;
  risks: string[];
  estimates: Routes;
};
export function validRange(value: unknown): value is Range {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    value.every((n) => Number.isInteger(n) && n > 0 && n <= 360) &&
    value[0] <= value[1]
  );
}
function earlier(a: Range | undefined, b: Range) {
  return !a || b[1] < a[1] ? b : a;
}
// Match a destination followed by a mode and a marked estimate. Never
// interpret a nearby deadline, a distance or a policy ceiling as a route.
function legacy(text: string) {
  const estimates: Routes = {};
  const destination =
    /(?:^|[\s:])(офис[ау]?|пляж[ау]?|office|beach)\s+(?:[^;\n≈~]{0,32}?[—–-]\s*)?([^;\n]+)/giu;
  for (const match of text.matchAll(destination)) {
    const key = /офис|office/i.test(match[1]) ? "office" : "beach";
    const parts = match[2].split(/[,·]/, 2);
    for (const part of parts) {
      const time =
        /^\s*(?:(авто|машина|от|пешком|от\/пешком|пешком\/от|car|transit|walk)\s+)?[≈~]\s*(\d{1,3})\s*[-–—]\s*(\d{1,3})\s*(?:(мин|min)(?:\s.*|\..*)?)?$/iu.exec(
          part,
        );
      if (!time || (!time[1] && !time[4])) break;
      const pair = [Number(time[2]), Number(time[3])];
      if (validRange(pair)) estimates[key] = earlier(estimates[key], pair);
    }
  }
  return estimates;
}
export function validReviewKey(
  request: string,
  batch: string,
  page: string,
  listing: string,
) {
  return (
    /^[a-f0-9]{32}$/.test(page) &&
    listing.trim().length > 0 &&
    listing.length <= reviewWriterLimit &&
    /^[a-zA-Z0-9]{1,48}$/.test(batch) &&
    request === batch + ":" + page
  );
}

const disputedSource =
  /public copy|copy.only|public cross-post|secondary.only|публичн(?:ая|ой|ую) копи|только копия|email evidence|email.only|по письму|propertyNotFound|search redirect|access denied|acceso denegado|доступ (?:закрыт|ограничен|запрещ[её]н)|редирект на поиск/i;
export const safetyPrefix =
  /^(?:Safety warning|Предупреждение об опасности|Alerta de seguridad):/iu;

export function cleanReview(text: string) {
  return text
    .split("\n")
    .filter((l) => !/^\s*RS\d+\s*:/i.test(l))
    .join("\n")
    .trim();
}
const knownRisk = (code: unknown) =>
  typeof code === "string" && Object.hasOwn(signals, code);

export function parseReview(text: string, at: number, state: string): Review {
  const body = cleanReview(text);
  const markers = text.split("\n").filter((l) => /^\s*RS\d+\s*:/i.test(l));
  const risks = Object.entries(signals)
    .filter(([, re]) => re.test(body))
    .map(([k]) => k);
  if (body.split("\n").some((line) => safetyPrefix.test(line.trim())))
    risks.unshift("safety");
  if (state !== "Done") risks.push("availability");
  let original: Terms | undefined;
  let rejection: Rejection | undefined;
  let estimates: Routes = {};
  if (!markers.length) estimates = legacy(body);
  else {
    try {
      if (markers.length !== 1 || !/^RS[12]:/.test(markers[0])) throw Error();
      const data = JSON.parse(markers[0].slice(4));
      const v2 = markers[0].startsWith("RS2:");
      const keys = v2 ? ["o", "b", "r", "original"] : ["o", "b", "r"];
      if (
        !data ||
        Object.keys(data).some((k) => !keys.includes(k)) ||
        !Array.isArray(data.r) ||
        !data.r.every(knownRisk) ||
        (data.original?.resolved !== undefined &&
          (!Array.isArray(data.original.resolved) ||
            !data.original.resolved.every(knownRisk)))
      )
        throw Error();
      for (const k of ["o", "b"] as const) {
        if (data[k] === undefined) continue;
        if (!validRange(data[k])) {
          rejection = "range";
          throw Error();
        }
        estimates[k === "o" ? "office" : "beach"] = data[k];
      }
      risks.push(...data.r);
      if (v2) {
        const [summary, sources] = text.split(markers[0]);
        if (
          !summary.trim() ||
          /^\s*(?:Source|Источник):/imu.test(summary) ||
          sources
            .split("\n")
            .some(
              (line) => line.trim() && !/^\s*(?:Source|Источник):/iu.test(line),
            )
        )
          throw Error();
        // A disagreement about the source or its terms does not change
        // travel time. Keep only the independently validated minute ranges.
        if (data.original !== undefined) {
          if (state !== "Done" || disputedSource.test(body))
            rejection = "source";
          else if (!validTerms(data.original)) rejection = "terms";
          else original = data.original;
          if (original?.available === false) risks.push("unavailable");
          if (original?.residential === false) risks.push("contract");
        }
        if (!original?.available) risks.push("availability");
        if (original?.residential === undefined) risks.push("lease_unknown");
      }
    } catch {
      estimates = {};
      rejection ??= "envelope";
    }
  }
  const explicitConflict = risks.includes("conflict");
  if (rejection) risks.push("conflict");
  const malformed = rejection !== undefined;
  const includedParking =
    !markers.length &&
    state === "Done" &&
    /^(?:Факты|Facts): (?:[^\n?]*[·;] )?(?:гараж включ[её]н|parking included)(?:$|[.,;·] | · )/imu.test(
      body,
    ) &&
    !/(?:parking extra|гараж отдельно|парковка за доплату|копия|public copy)/i.test(
      body,
    );
  return {
    body,
    at,
    malformed,
    rejection,
    ...(explicitConflict ? { explicitConflict: true } : {}),
    reviewState: state,
    format: malformed
      ? "malformed"
      : !markers.length
        ? "legacy"
        : markers[0].startsWith("RS2:")
          ? "rs2"
          : "rs1",
    estimates,
    original,
    includedParking,
    risks: [...new Set(risks)],
  };
}

function validTerms(terms: Terms) {
  const amount = (x: number) =>
    Number.isFinite(x) && x >= 0 && x <= 100000 && Number(x.toFixed(2)) === x;
  return (
    terms &&
    Object.keys(terms).every((k) =>
      [
        "rent",
        "fees",
        "parking",
        "available",
        "residential",
        "resolved",
      ].includes(k),
    ) &&
    amount(terms.rent) &&
    terms.rent > 0 &&
    [terms.fees, terms.parking].every((v) => v === undefined || amount(v)) &&
    [terms.available, terms.residential].every(
      (v) => v === undefined || typeof v === "boolean",
    )
  );
}

// A later note can be shorter than the original. Silence cannot resolve a risk.
export function inheritRisks(latest: Review, previous: Review) {
  const past = [...previous.risks, ...(previous.prior ?? [])].filter(
    (k) =>
      k !== "availability" &&
      k !== "lease_unknown" &&
      !latest.risks.includes(k),
  );
  return {
    ...latest,
    ...(latest.malformed && previous.explicitConflict
      ? { explicitConflict: true }
      : {}),
    prior: [...new Set(past)],
  };
}

export function freshReview(review: Review | undefined, now: number) {
  return (
    !!review &&
    Number.isSafeInteger(review.at) &&
    review.at >= 0 &&
    review.at <= now &&
    now - review.at <= 86400000
  );
}

export function alertHold(risks: readonly string[]) {
  const safety = risks.includes("safety"),
    withdrawn = risks.includes("unavailable");
  return safety
    ? withdrawn
      ? "both"
      : "safety"
    : withdrawn
      ? "withdrawal"
      : null;
}

// A withdrawal outlives price evidence. Only a fresh, uncontested primary
// observation at the stored rent can re-establish availability.
export function reviewTerms(
  review: Review | undefined,
  rent: number | null,
  now: number,
) {
  const fresh = freshReview(review, now);
  const risks = [...(review?.risks ?? [])];
  const original = fresh ? review?.original : undefined;
  const matching =
    original?.rent === rent &&
    !risks.some((k) => ["duplicate", "sale", "conflict", "safety"].includes(k))
      ? original
      : undefined;
  if (original && original.rent !== rent) risks.push("price_changed");
  if (review?.original && !fresh) risks.push("stale_terms");
  const resolved = matching?.resolved ?? [];
  for (const k of review?.prior ?? []) {
    if (
      k === "unavailable"
        ? matching?.available !== true || risks.includes("availability")
        : !resolved.includes(k)
    )
      risks.push(k);
  }
  return { fresh, risks, matching };
}
