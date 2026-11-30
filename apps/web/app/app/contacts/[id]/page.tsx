"use client";

import { useParams } from "next/navigation";
import { useLanguage } from "../../../lib/language-context";
import { useAuthSession } from "../../../lib/use-auth-session";
import { ContactDetailView } from "./contact-detail-view";

export default function ContactDetailPage() {
  const params = useParams<{ id: string }>();
  const { locale } = useLanguage();
  const { user } = useAuthSession();
  const id = typeof params?.id === "string" ? params.id : "";
  const canEdit = user?.role === "OWNER" || user?.role === "ADMIN" || user?.role === "AGENT";

  return <ContactDetailView id={id} locale={locale} canEdit={canEdit} />;
}
