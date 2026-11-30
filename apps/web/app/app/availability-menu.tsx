"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "../lib/api-client";
import {
  AVAILABILITY_LABELS,
  isMemberAvailability,
  type MemberAvailability
} from "../lib/ai-handler";
import type { Locale } from "../lib/i18n";

const STORAGE_KEY = "chatwai.availability";
/** A tab hidden this long counts as away (only while the person said Online). */
export const AUTO_AWAY_MS = 10 * 60 * 1000;

const DOT_CLASS: Record<MemberAvailability, string> = {
  ONLINE: "bg-success",
  AWAY: "bg-warning",
  OFFLINE: "bg-muted-light"
};

type AvailabilityMenuProps = {
  locale: Locale;
};

/**
 * ONLINE agents receive AI handoffs (least busy first). There is no read endpoint,
 * so the last choice is kept locally; the server starts everyone at OFFLINE.
 */
export function AvailabilityMenu({ locale }: Readonly<AvailabilityMenuProps>) {
  const [availability, setAvailability] = useState<MemberAvailability>("OFFLINE");
  const [isOpen, setIsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const autoAwayRef = useRef(false);
  const hiddenTimerRef = useRef<number | undefined>(undefined);
  const availabilityRef = useRef<MemberAvailability>("OFFLINE");
  availabilityRef.current = availability;

  useEffect(() => {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (isMemberAvailability(stored)) {
      setAvailability(stored);
    }
  }, []);

  const save = useCallback(
    async (next: MemberAvailability, options?: { auto?: boolean }): Promise<void> => {
      const previous = availabilityRef.current;
      setAvailability(next);
      setError(null);
      try {
        await apiFetch("/api/v1/users/me/availability", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ availability: next })
        });
        if (!options?.auto) {
          window.localStorage.setItem(STORAGE_KEY, next);
        }
      } catch {
        setAvailability(previous);
        setError(locale === "th" ? "เปลี่ยนสถานะไม่สำเร็จ" : "Could not change status");
      }
    },
    [locale]
  );

  useEffect(() => {
    function handleVisibility(): void {
      if (document.visibilityState === "hidden") {
        if (availabilityRef.current !== "ONLINE") return;
        hiddenTimerRef.current = window.setTimeout(() => {
          autoAwayRef.current = true;
          void save("AWAY", { auto: true });
        }, AUTO_AWAY_MS);
        return;
      }
      window.clearTimeout(hiddenTimerRef.current);
      if (autoAwayRef.current) {
        autoAwayRef.current = false;
        void save("ONLINE", { auto: true });
      }
    }
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      window.clearTimeout(hiddenTimerRef.current);
    };
  }, [save]);

  const label = AVAILABILITY_LABELS[availability][locale];

  return (
    <div className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-label={locale === "th" ? `สถานะ: ${label}` : `Status: ${label}`}
        onClick={() => setIsOpen((current) => !current)}
        className="flex h-8 items-center gap-2 rounded-md border border-border bg-card px-3 text-xs text-foreground transition-colors hover:bg-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
      >
        <span aria-hidden="true" data-testid="availability-dot" className={`h-2 w-2 rounded-full ${DOT_CLASS[availability]}`} />
        {label}
      </button>
      {isOpen ? (
        <div role="menu" className="absolute right-0 top-full z-50 mt-1 w-36 rounded-md border border-border bg-card p-1 shadow-sm">
          {(Object.keys(AVAILABILITY_LABELS) as MemberAvailability[]).map((option) => (
            <button
              key={option}
              type="button"
              role="menuitemradio"
              aria-checked={option === availability}
              onClick={() => {
                setIsOpen(false);
                autoAwayRef.current = false;
                void save(option);
              }}
              className="flex h-8 w-full items-center gap-2 rounded px-2 text-left text-sm text-foreground transition-colors hover:bg-secondary"
            >
              <span aria-hidden="true" className={`h-2 w-2 rounded-full ${DOT_CLASS[option]}`} />
              {AVAILABILITY_LABELS[option][locale]}
            </button>
          ))}
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="absolute right-0 top-full mt-1 whitespace-nowrap text-xs text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
