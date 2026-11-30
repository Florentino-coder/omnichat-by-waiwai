"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useLanguage } from "../../lib/language-context";
import { landingPathForRole } from "../../lib/nav-config";
import { isOwnerOrAdmin } from "../../lib/settings-rbac";
import { useAuthSession } from "../../lib/use-auth-session";
import { HomeDashboard } from "./home-dashboard";

/** Owner and admin overview; other roles go to their own landing page. */
export default function HomePage() {
  const router = useRouter();
  const { locale } = useLanguage();
  const { user, isLoading } = useAuthSession();
  const canView = isOwnerOrAdmin(user?.role);

  useEffect(() => {
    if (!isLoading && !canView) {
      router.replace(landingPathForRole(user?.role));
    }
  }, [canView, isLoading, router, user?.role]);

  if (isLoading || !canView) {
    return null;
  }
  return <HomeDashboard locale={locale} workspaceId={user?.workspaceId ?? null} />;
}
