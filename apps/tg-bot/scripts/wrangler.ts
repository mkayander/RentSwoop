import { spawnSync } from "node:child_process";
export function wrangler(args: string[], input?: string, timeout?: number) {
  const env = {
    ...process.env,
    ...(process.env.RENTSWOOP_WRANGLER_CONFIG_HOME
      ? { XDG_CONFIG_HOME: process.env.RENTSWOOP_WRANGLER_CONFIG_HOME }
      : {}),
    NO_COLOR: "1",
    WRANGLER_SEND_METRICS: "false",
    WRANGLER_HIDE_BANNER: "true",
  };
  for (const key of Object.keys(env))
    if (
      key.startsWith("RENTSWOOP_") ||
      ["CHAT", "OWNER_ID", "VERIFICATION_SOURCE", "REVIEW_UTC"].includes(key)
    )
      Reflect.deleteProperty(env, key);
  const result = spawnSync(
    process.execPath,
    [
      "node_modules/wrangler/bin/wrangler.js",
      ...args,
      "--config",
      "wrangler.live.json",
    ],
    { timeout, input, encoding: "utf8", env },
  );
  if (result.status !== 0) throw Error("Wrangler step failed.");
  return result.stdout;
}
