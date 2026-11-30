"use client";

import { ShieldAlert, ArrowLeft, Activity } from "lucide-react";
import { useRouter } from "next/navigation";
import AdminMonitor from "../../../../components/monitor/admin-monitor";
import { useSuperOwnerGate } from "../../../lib/use-super-owner-gate";

export default function AdminMonitorPage() {
  const router = useRouter();
  const { isLoading, isReady, isDenied } = useSuperOwnerGate({
    deniedRedirect: "/app/inbox"
  });

  if (isLoading) {
    return (
      <div className="flex h-screen items-center justify-center bg-surface text-foreground">
        <p className="text-sm text-slate-500 font-medium">Verifying access rights...</p>
      </div>
    );
  }

  if (isDenied || !isReady) {
    return (
      <div className="flex h-screen flex-col items-center justify-center bg-surface gap-3 text-center p-6">
        <ShieldAlert className="h-12 w-12 text-rose-500" />
        <h1 className="text-xl font-semibold text-foreground">Access Denied</h1>
        <p className="text-sm text-slate-500 max-w-sm">This telemetry dashboard is restricted to platform SuperOwners only.</p>
      </div>
    );
  }

  return (
    <div className="flex-1 h-screen overflow-y-auto bg-surface text-foreground px-8 py-8 relative">

      {/* Top bar with back button */}
      <div className="relative z-10 max-w-7xl mx-auto flex items-center justify-between border-b border-border pb-5 mb-8">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-white shadow-md">
            <Activity className="h-5.5 w-5.5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-foreground">Latency Monitor</h1>
            <p className="text-[10px] text-slate-500 font-medium">Real-time platform latency telemetry</p>
          </div>
        </div>
        <button
          onClick={() => router.push("/super-admin")}
          className="flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-700 hover:text-primary bg-white border border-border hover:border-primary rounded-xl transition-colors shadow-sm"
        >
          <ArrowLeft size={14} />
          กลับหน้า SuperAdmin
        </button>
      </div>

      <div className="relative z-10 max-w-7xl mx-auto">
        <AdminMonitor />
      </div>
    </div>
  );
}
