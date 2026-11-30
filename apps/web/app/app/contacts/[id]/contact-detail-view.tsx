"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Plus, X } from "lucide-react";
import { Button } from "@omnichat/ui";
import { HandlerBadge } from "../../../../components/inbox/HandlerBadge";
import { apiFetch } from "../../../lib/api-client";
import {
  MAX_ATTRIBUTES,
  attributeKeyError,
  attributePatch,
  contactName,
  formatContactTime,
  type ContactDetail
} from "../../../lib/contacts";
import type { Locale } from "../../../lib/i18n";

type Draft = {
  phone: string;
  email: string;
  notes: string;
  attributes: Array<{ key: string; value: string }>;
};

function toDraft(contact: ContactDetail): Draft {
  return {
    phone: contact.phone ?? "",
    email: contact.email ?? "",
    notes: contact.customer_notes ?? "",
    attributes: Object.entries(contact.attributes ?? {}).map(([key, value]) => ({ key, value: String(value) }))
  };
}

const fieldClass =
  "w-full rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-light focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:bg-secondary disabled:text-muted-foreground";

export function ContactDetailView({ id, locale, canEdit }: { id: string; locale: Locale; canEdit: boolean }) {
  const th = locale === "th";
  const [contact, setContact] = useState<ContactDetail | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [saveError, setSaveError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const data = await apiFetch<ContactDetail>(`/api/v1/customers/${encodeURIComponent(id)}`);
      setContact(data);
      setDraft(toDraft(data));
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : th ? "โหลดข้อมูลลูกค้าไม่สำเร็จ" : "Could not load contact");
    }
  }, [id, th]);

  useEffect(() => {
    if (id) void load();
  }, [id, load]);

  if (loadError) {
    return (
      <Shell th={th}>
        <p role="alert" className="text-sm text-danger">{loadError}</p>
      </Shell>
    );
  }
  if (!contact || !draft) {
    return (
      <Shell th={th}>
        <p className="text-sm text-muted-foreground">{th ? "กำลังโหลด" : "Loading"}</p>
      </Shell>
    );
  }

  const keyErrors = draft.attributes.map((row) => attributeKeyError(row.key, locale));
  const duplicateKeys = new Set(
    draft.attributes.map((row) => row.key.trim()).filter((key, index, all) => key && all.indexOf(key) !== index)
  );
  const hasErrors = keyErrors.some(Boolean) || duplicateKeys.size > 0;
  const baseline = toDraft(contact);
  const isDirty = JSON.stringify(draft) !== JSON.stringify(baseline);

  async function save(): Promise<void> {
    if (!contact || !draft || hasErrors) return;
    const after = Object.fromEntries(draft.attributes.map((row) => [row.key.trim(), row.value]));
    const body: Record<string, unknown> = {};
    if (draft.phone !== baseline.phone) body.phone = draft.phone.trim();
    if (draft.email !== baseline.email) body.email = draft.email.trim();
    if (draft.notes !== baseline.notes) body.notes = draft.notes.trim() ? draft.notes : null;
    const attributes = attributePatch(contact.attributes ?? {}, after);
    if (attributes) body.attributes = attributes;
    if (Object.keys(body).length === 0) return;

    setSaveState("saving");
    setSaveError(null);
    try {
      await apiFetch(`/api/v1/customers/${encodeURIComponent(contact.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      await load();
      setSaveState("saved");
    } catch (error) {
      setSaveState("error");
      setSaveError(error instanceof Error ? error.message : th ? "บันทึกไม่สำเร็จ" : "Could not save");
    }
  }

  function updateAttribute(index: number, field: "key" | "value", value: string): void {
    setDraft((current) =>
      current
        ? { ...current, attributes: current.attributes.map((row, i) => (i === index ? { ...row, [field]: value } : row)) }
        : current
    );
    setSaveState("idle");
  }

  const name = contactName(contact, th ? "ไม่มีชื่อ" : "No name");
  const conversations = contact.conversations ?? [];

  return (
    <Shell th={th}>
      <header className="flex items-center gap-4">
        <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full bg-secondary text-lg text-muted-foreground">
          {contact.avatar_url ? <img src={contact.avatar_url} alt="" className="h-full w-full object-cover" /> : name.charAt(0)}
        </span>
        <div className="min-w-0 space-y-1">
          <h1 className="truncate font-heading text-2xl font-medium text-foreground">{name}</h1>
          {contact.tags.length > 0 ? (
            <ul aria-label="Tags" className="flex flex-wrap gap-1.5">
              {contact.tags.map((tag) => (
                <li key={tag} className="rounded-md border border-border bg-secondary px-2 py-0.5 text-xs text-muted-foreground">
                  {tag}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </header>

      <div className="grid gap-4 lg:grid-cols-3">
        <section className="space-y-5 rounded-lg border border-border bg-card p-5 lg:col-span-2" aria-label={th ? "ข้อมูลลูกค้า" : "Contact details"}>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-1.5 text-sm">
              <span className="text-foreground">{th ? "เบอร์โทร" : "Phone"}</span>
              <input
                value={draft.phone}
                disabled={!canEdit}
                onChange={(event) => {
                  setDraft({ ...draft, phone: event.target.value });
                  setSaveState("idle");
                }}
                className={`${fieldClass} font-mono tabular-nums`}
              />
            </label>
            <label className="space-y-1.5 text-sm">
              <span className="text-foreground">{th ? "อีเมล" : "Email"}</span>
              <input
                type="email"
                value={draft.email}
                disabled={!canEdit}
                onChange={(event) => {
                  setDraft({ ...draft, email: event.target.value });
                  setSaveState("idle");
                }}
                className={fieldClass}
              />
            </label>
          </div>

          <div className="space-y-2">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-sm text-foreground">{th ? "ข้อมูลที่เก็บไว้" : "Saved details"}</h2>
              <p className="text-xs text-muted-foreground">{th ? "AI และทีมใช้ข้อมูลนี้ตอนตอบลูกค้า" : "AI and your team use these when replying"}</p>
            </div>
            {draft.attributes.length === 0 ? (
              <p className="text-sm text-muted-foreground">{th ? "ยังไม่มีข้อมูล" : "Nothing saved yet"}</p>
            ) : (
              <ul className="space-y-2">
                {draft.attributes.map((row, index) => {
                  const error = keyErrors[index] ?? (duplicateKeys.has(row.key.trim()) ? (th ? "ชื่อซ้ำ" : "Duplicate name") : null);
                  return (
                    <li key={index} className="space-y-1">
                      <div className="flex gap-2">
                        <input
                          aria-label={th ? `ชื่อข้อมูล ${index + 1}` : `Detail name ${index + 1}`}
                          value={row.key}
                          disabled={!canEdit}
                          onChange={(event) => updateAttribute(index, "key", event.target.value)}
                          placeholder={th ? "เช่น ไซซ์" : "e.g. size"}
                          className={`${fieldClass} w-40 shrink-0`}
                        />
                        <input
                          aria-label={th ? `ค่า ${index + 1}` : `Detail value ${index + 1}`}
                          value={row.value}
                          disabled={!canEdit}
                          onChange={(event) => updateAttribute(index, "value", event.target.value)}
                          className={fieldClass}
                        />
                        {canEdit ? (
                          <button
                            type="button"
                            aria-label={th ? `ลบ ${row.key || index + 1}` : `Remove ${row.key || index + 1}`}
                            onClick={() => {
                              setDraft({ ...draft, attributes: draft.attributes.filter((_, i) => i !== index) });
                              setSaveState("idle");
                            }}
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                          >
                            <X aria-hidden="true" size={16} strokeWidth={1.5} />
                          </button>
                        ) : null}
                      </div>
                      {error ? <p className="text-xs text-danger">{error}</p> : null}
                    </li>
                  );
                })}
              </ul>
            )}
            {canEdit && draft.attributes.length < MAX_ATTRIBUTES ? (
              <button
                type="button"
                onClick={() => setDraft({ ...draft, attributes: [...draft.attributes, { key: "", value: "" }] })}
                className="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-sm text-primary transition-colors hover:bg-primary-soft"
              >
                <Plus aria-hidden="true" size={16} strokeWidth={1.5} />
                {th ? "เพิ่มข้อมูล" : "Add detail"}
              </button>
            ) : null}
          </div>

          <label className="block space-y-1.5 text-sm">
            <span className="text-foreground">{th ? "บันทึกเกี่ยวกับลูกค้า" : "Notes about this contact"}</span>
            <textarea
              rows={3}
              value={draft.notes}
              disabled={!canEdit}
              maxLength={5000}
              onChange={(event) => {
                setDraft({ ...draft, notes: event.target.value });
                setSaveState("idle");
              }}
              className={fieldClass}
            />
          </label>

          {canEdit ? (
            <div className="flex items-center gap-3">
              <Button type="button" onClick={() => void save()} disabled={!isDirty || hasErrors || saveState === "saving"}>
                {saveState === "saving" ? (th ? "กำลังบันทึก" : "Saving") : th ? "บันทึก" : "Save"}
              </Button>
              {saveState === "saved" ? <p role="status" className="text-sm text-success">{th ? "บันทึกแล้ว" : "Saved"}</p> : null}
              {saveState === "error" ? <p role="alert" className="text-sm text-danger">{saveError}</p> : null}
            </div>
          ) : null}
        </section>

        <div className="space-y-4">
          <section className="rounded-lg border border-border bg-card p-5" aria-label={th ? "ประวัติแชท" : "Chats"}>
            <h2 className="mb-3 text-base font-medium text-foreground">{th ? "ประวัติแชท" : "Chats"}</h2>
            {conversations.length === 0 ? (
              <p className="text-sm text-muted-foreground">{th ? "ยังไม่มีแชท" : "No chats yet"}</p>
            ) : (
              <ul className="divide-y divide-border">
                {conversations.map((conversation) => (
                  <li key={conversation.id}>
                    <Link
                      href={`/app/inbox?conversationId=${conversation.id}`}
                      className="flex items-center justify-between gap-3 py-2.5 text-sm transition-colors hover:text-primary"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-foreground">{conversation.channel_name ?? "LINE"}</span>
                        <span className="block font-mono text-xs text-muted-foreground tabular-nums">
                          {formatContactTime(conversation.last_message_at, locale)}
                        </span>
                      </span>
                      {conversation.handler ? <HandlerBadge handler={conversation.handler} locale={locale} /> : null}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {contact.notes.length > 0 ? (
            <section className="rounded-lg border border-border bg-card p-5" aria-label={th ? "โน้ตในแชท" : "Chat notes"}>
              <h2 className="mb-3 text-base font-medium text-foreground">{th ? "โน้ตในแชท" : "Chat notes"}</h2>
              <ul className="space-y-3">
                {contact.notes.map((note, index) => (
                  <li key={`${note.created_at}-${index}`} className="space-y-0.5 text-sm">
                    <p className="whitespace-pre-line text-foreground">{note.text}</p>
                    <p className="font-mono text-xs text-muted-light tabular-nums">{formatContactTime(note.created_at, locale)}</p>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </div>
    </Shell>
  );
}

function Shell({ th, children }: { th: boolean; children: React.ReactNode }) {
  return (
    <div className="h-full overflow-y-auto bg-surface">
      <section className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6 md:p-8">
        <Link href="/app/contacts" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft aria-hidden="true" size={16} strokeWidth={1.5} />
          {th ? "ลูกค้าทั้งหมด" : "All contacts"}
        </Link>
        {children}
      </section>
    </div>
  );
}
