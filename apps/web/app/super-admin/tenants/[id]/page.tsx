"use client";

import { useParams } from "next/navigation";
import { useSuperOwnerGate } from "../../../lib/use-super-owner-gate";
import { GateFallback } from "../../console-ui";
import { TenantDetailView } from "./tenant-detail-view";

export default function TenantDetailPage() {
  const params = useParams<{ id: string }>();
  const { isLoading, isReady } = useSuperOwnerGate();
  if (isLoading || !isReady) {
    return <GateFallback />;
  }
  return <TenantDetailView id={typeof params?.id === "string" ? params.id : ""} />;
}
