import type { MetadataRoute } from "next";

// /robots.txt: Pion is private, so every crawler is asked to stay out of every path.
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", disallow: "/" } };
}
