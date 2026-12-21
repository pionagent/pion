import { holderEnabled } from "./config";

/**
 * True once the PION token is launched (PION_TOKEN_ADDRESS and a cookie secret are set). The information pages
 * use it to switch their "no token" and "no wallet connection" lines to the wording that is true after launch.
 * Read when the pages are built, so a change in Vercel takes effect with the next deployment.
 */
export const pionLaunched = (env: Record<string, string | undefined> = process.env): boolean => holderEnabled(env);
