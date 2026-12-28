(async () => {
  const body = new URLSearchParams(location.hash.slice(1)).get("tgWebAppData");
  const ref = new URLSearchParams(location.search).get("ref");
  history.replaceState(null, "", location.pathname);
  const response = await fetch("/api/atlas/launch", {
    method: "POST",
    headers: ref ? { "X-Atlas-Ref": ref } : {},
    body,
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
  });
  if (!response.ok) throw Error();
  window.dispatchEvent(
    new CustomEvent("atlas-ready", { detail: await response.json() }),
  );
})().catch(() => window.dispatchEvent(new Event("atlas-error")));
