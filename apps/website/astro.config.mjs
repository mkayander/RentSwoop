import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";
import react from "@astrojs/react";
import { prepareDocs } from "./scripts/docs.mjs";
prepareDocs();
const site = process.env.SITE_URL || "https://rentswoop.example";
export default defineConfig({
  site,
  output: "static",
  trailingSlash: "always",
  integrations: [
    react(),
    starlight({
      title: "RentSwoop",
      favicon: "/mark.svg",
      logo: { src: "./public/mark.svg" },
      customCss: ["./src/styles/docs.css"],
      components: { Search: "./src/components/Search.astro" },
      sidebar: [
        { label: "Start here", items: ["docs", "docs/notion", "docs/setup"] },
        { label: "Maintain", items: ["docs/operations"] },
      ],
      head: [
        {
          tag: "meta",
          attrs: {
            property: "og:image",
            content: new URL("/share.png", site).href,
          },
        },
      ],
    }),
  ],
});
