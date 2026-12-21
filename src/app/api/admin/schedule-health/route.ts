export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { readScheduleSyncStatus, scheduleSyncAlert } from "@/lib/schedule-sync-health";

// GET : alerte éventuelle sur la synchro du calendrier (bandeau de l'admin).
export async function GET() {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;
  const status = await readScheduleSyncStatus();
  return NextResponse.json({ alert: scheduleSyncAlert(status), status });
}
