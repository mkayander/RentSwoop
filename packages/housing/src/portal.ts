// Match the raw path so URL parsing cannot hide dot segments, credentials or ports.
const direct = [
  [
    "habitaclia",
    /^https:\/\/(?:www\.)?habitaclia\.com\/alquiler\/(?:[a-z0-9-]+\/){1,6}([a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12})\/d\/?$/,
  ],
  [
    "yaencontre",
    /^https:\/\/(?:www\.)?yaencontre\.com\/alquiler\/piso\/inmueble-([1-9]\d{0,19}-[1-9]\d{0,19})\/?$/,
  ],
] as const;
export function rentalDetail(url: string) {
  if (url.length > 512 || /\s/.test(url)) return;
  for (const [provider, pattern] of direct) {
    const match = pattern.exec(url);
    if (match)
      return {
        provider,
        listing: provider + ":" + match[1].toLowerCase(),
        url: url
          .replace("https://www.", "https://")
          .replace(/\/$/, "")
          .toLowerCase(),
      };
  }
}

export function validPortalPair(listing: string, url: string) {
  if (
    /^(habitaclia|yaencontre):/i.test(listing) ||
    /^https:\/\/(?:www\.)?(?:habitaclia|yaencontre)\.com\b/i.test(url)
  )
    return rentalDetail(url)?.listing === listing;
  return true;
}
