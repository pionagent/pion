"use client";

import { useEffect, useState } from "react";
import styles from "./page.module.css";

type Health =
  | { ok: true; chainId: number; latestBlock: string; warning?: string; timestamp: string }
  | { ok: false; error: string; timestamp: string };

// Calls /api/health once when the page loads and shows the result.
export default function StatusLine() {
  const [health, setHealth] = useState<Health | null>(null);

  useEffect(() => {
    fetch("/api/health", { cache: "no-store" })
      .then((res) => res.json() as Promise<Health>)
      .then(setHealth)
      .catch(() =>
        setHealth({
          ok: false,
          error: "Could not reach /api/health.",
          timestamp: new Date().toISOString(),
        }),
      );
  }, []);

  if (!health) {
    return (
      <p className={styles.status}>
        <span className={styles.dot} />
        Checking Elysium connection…
      </p>
    );
  }

  if (!health.ok) {
    return (
      <p className={`${styles.status} ${styles.error}`}>
        <span className={styles.dot} />
        {health.error}
      </p>
    );
  }

  return (
    <>
      <p className={`${styles.status} ${styles.ok}`}>
        <span className={styles.dot} />
        Connected to Elysium (chain {health.chainId}) · latest block #
        {Number(health.latestBlock).toLocaleString("en-US")}
      </p>
      {health.warning && <p className={styles.warning}>{health.warning}</p>}
    </>
  );
}
