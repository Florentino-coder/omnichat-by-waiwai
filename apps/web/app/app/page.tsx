"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { landingPathForRole } from "../lib/nav-config";
import { useAuthSession } from "../lib/use-auth-session";

/** `/app` sends each role to the page it works in most. */
export default function AppIndexPage() {
  const router = useRouter();
  const { user, isLoading } = useAuthSession();

  useEffect(() => {
    if (!isLoading) {
      router.replace(landingPathForRole(user?.role));
    }
  }, [isLoading, router, user?.role]);

  return null;
}
