export type Range = [number, number];
type Routes = { office?: Range; beach?: Range };
const signals = {
  sale: /for sale|sale conflict|продаж(?:а|у|ей|и)|en venta/i,
  company:
    /compan(?:y|ies)[ -]only|only (?:for )?companies|только (?:для )?(?:компани|юрлиц|юридическ)/i,
  habitability:
    /(?:no|missing|нет|без) (?:c[eé]dula|habitability|сертификата пригодности)|(?:c[eé]dula|habitability).{0,30}(?:missing|отсутствует)/i,
  pets: /no (?:pets|cats)|(?:pets|cats) (?:not allowed|forbidden)|без (?:животных|кошек)|(?:животн|кошк|кот[ао]).{0,18}(?:нельзя|запрещ|не разреш)|запрет (?:животных|кошек)/i,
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
export type Review = {
  body: string;
  at: number;
  malformed: boolean;
  risks: string[];
  estimates: Routes;
};
function valid(value: unknown): value is Range {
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
      if (valid(pair)) estimates[key] = earlier(estimates[key], pair);
    }
  }
  return estimates;
}
export function cleanReview(text: string) {
  return text
    .split("\n")
    .filter((l) => !/^\s*RS\d+:/i.test(l))
    .join("\n")
    .trim();
}
export function parseReview(text: string, at: number, state: string): Review {
  const body = cleanReview(text);
  const markers = text.split("\n").filter((l) => /^\s*RS\d+:/i.test(l));
  const risks = Object.entries(signals)
    .filter(([, re]) => re.test(body))
    .map(([k]) => k);
  if (state !== "Done") risks.push("availability");
  let malformed = false;
  let estimates: Routes = {};
  if (!markers.length) estimates = legacy(body);
  else {
    try {
      if (markers.length !== 1 || !markers[0].startsWith("RS1:")) throw Error();
      const data = JSON.parse(markers[0].slice(4));
      if (
        !data ||
        Object.keys(data).some((k) => !["o", "b", "r"].includes(k)) ||
        !Array.isArray(data.r) ||
        !data.r.every(
          (v: unknown) => typeof v === "string" && Object.hasOwn(signals, v),
        )
      )
        throw Error();
      for (const k of ["o", "b"] as const) {
        if (data[k] === undefined) continue;
        if (!valid(data[k])) throw Error();
        estimates[k === "o" ? "office" : "beach"] = data[k];
      }
      risks.push(...data.r);
    } catch {
      estimates = {};
      malformed = true;
      risks.push("conflict");
    }
  }
  return { body, at, malformed, estimates, risks: [...new Set(risks)] };
}
