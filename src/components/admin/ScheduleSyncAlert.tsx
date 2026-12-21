"use client";

import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";

// Bandeau d'alerte : synchro du calendrier en échec depuis plus de 48 h
// (code review 2026-12-21, M10).
export function ScheduleSyncAlert() {
  const [alert, setAlert] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/admin/schedule-health")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setAlert(d?.alert ?? null))
      .catch(() => {});
  }, []);
  if (!alert) return null;
  return (
    <div role="alert" className="mb-4 flex items-start gap-2 rounded border border-rouge/40 bg-rouge/10 px-4 py-3 text-sm text-rouge">
      <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
      <span>{alert}</span>
    </div>
  );
}
