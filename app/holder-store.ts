"use client";

import { useSyncExternalStore } from "react";
import type { HolderStatus } from "@/lib/holder/service";

// The holder status shared by both copies of the Connect wallet button, the watchlist and the Follow button:
// fetched once per page load from /api/holder.

export type Enabled = Extract<HolderStatus, { enabled: true }>;

let status: HolderStatus | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
export function setStatus(s: HolderStatus) {
  status = s;
  emit();
}
function load() {
  loading ??= fetch("/api/holder", { cache: "no-store" })
    .then((r) => (r.ok ? (r.json() as Promise<HolderStatus>) : null))
    .then((s) => {
      if (s) setStatus(s);
    })
    .catch(() => undefined);
}
export function useStatus(): HolderStatus | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      load();
      return () => listeners.delete(l);
    },
    () => status,
    () => null,
  );
}
