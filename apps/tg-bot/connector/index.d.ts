export type SiteEnv = {
  DB?: D1Database;
  RS_KEY: string;
  RS_OWNER: string;
  RS_WORKSPACE: string;
  RS_ORIGIN: string;
};
export function call(
  env: SiteEnv,
  name: string,
  args: object,
  send?: (url: string, options: RequestInit) => Promise<Response>,
): Promise<{
  revision?: number;
  error?: number;
  added?: number;
  events?: number;
  rows?: unknown[];
  mode?: string;
}>;
declare const site: { fetch(req: Request, env: SiteEnv): Promise<Response> };
export default site;
export function outcome(name: string, result?: object): string;
export function rpcRequest(
  req: Request,
  env: SiteEnv,
  authorized: boolean,
  server: string,
): Promise<Response>;
