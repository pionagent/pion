import type { MetadataRoute } from "next";
import { isPublicSite } from "@/lib/public-site";

// /robots.txt. A private Pion asks every crawler to stay out of every path. A public one (PION_PUBLIC) lets them
// read the pages, but not the API routes: those read the chain and are limited per visitor.
export default function robots(): MetadataRoute.Robots {
  if (!isPublicSite()) return { rules: { userAgent: "*", disallow: "/" } };
  return { rules: { userAgent: "*", allow: "/", disallow: "/api/" } };
}
