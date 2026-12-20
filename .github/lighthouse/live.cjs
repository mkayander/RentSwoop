const { ci } = require("../../apps/website/lighthouserc.cjs");
const origin = new URL(process.env.SITE_URL);
if (origin.protocol !== "https:" || origin.href !== origin.origin + "/") {
  throw new Error("SITE_URL must be a bare HTTPS origin");
}
module.exports = {
  ci: {
    collect: {
      url: ci.collect.url.map(
        (page) => new URL(new URL(page).pathname, origin).href,
      ),
      numberOfRuns: ci.collect.numberOfRuns,
      settings: ci.collect.settings,
    },
    assert: {
      ...ci.assert,
      assertions: Object.fromEntries(
        Object.entries(ci.assert.assertions).map(([key, [, options]]) => [
          key,
          ["warn", options],
        ]),
      ),
    },
  },
};
