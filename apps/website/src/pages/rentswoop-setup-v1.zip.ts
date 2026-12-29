import type { APIRoute } from "astro";
import { setupSkill } from "../setup-skill.ts";

export const GET: APIRoute = ({ site }) =>
  new Response(new Uint8Array(setupSkill(site).archive), {
    headers: { "Content-Type": "application/zip" },
  });
