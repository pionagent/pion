"use client";

import { useEffect, useState } from "react";

type Health =
  | { ok: true; chainId: number; latestBlock: string; warning?: string; timestamp: string }
  | { ok: false; error: string; timestamp: string };

// Calls /api/health once when the page loads and shows the result in one small line.
export default function StatusLine() {
  const [health, setHealth] = useState<Health | null>(null);

  useEffect(() => {
    fetch("/api/health", { cache: "no-store" })
      .then((res) => res.json() as Promise<Health>)
      .then(setHealth)
      .catch(() => setHealth({ ok: false, error: "Could not reach /api/health.", timestamp: new Date().toISOString() }));
  }, []);

  if (!health) {
    return (
      <p className="status-line" role="status">
        <span className="dot" aria-hidden="true" />
        Checking the Elysium connection…
      </p>
    );
  }

  if (!health.ok) {
    return (
      <p className="status-line bad" role="status">
        <span className="dot" aria-hidden="true" />
        Not connected: {health.error}
      </p>
    );
  }

  return (
    <p className="status-line ok" role="status">
      <span className="dot" aria-hidden="true" />
      Connected to Elysium (chain {health.chainId}) · block #{Number(health.latestBlock).toLocaleString("en-US")}
      {health.warning ? ` · ${health.warning}` : ""}
    </p>
  );
}
