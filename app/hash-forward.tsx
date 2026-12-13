"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { pageForHash } from "@/lib/site";

// Old links to the home page sections of Stage 18 (/#about, /#docs, /#faq, /#privacy, /#terms) go to the pages
// that now hold that content. The fragment never reaches the server, so this runs in the browser. Any other
// hash (such as #launches) is left alone.
export default function HashForward() {
  const router = useRouter();
  useEffect(() => {
    const page = pageForHash(window.location.hash);
    if (page) router.replace(page);
  }, [router]);
  return null;
}
