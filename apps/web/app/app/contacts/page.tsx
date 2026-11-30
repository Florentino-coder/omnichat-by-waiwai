"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Search } from "lucide-react";
import { HandlerBadge } from "../../../components/inbox/HandlerBadge";
import { apiFetchPage, type PageMeta } from "../../lib/api-client";
import { CONTACTS_PAGE_SIZE, contactName, formatContactTime, type ContactRow } from "../../lib/contacts";
import { useLanguage } from "../../lib/language-context";

const SEARCH_DEBOUNCE_MS = 300;

export default function ContactsPage() {
  const { locale } = useLanguage();
  const th = locale === "th";
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<ContactRow[]>([]);
  const [meta, setMeta] = useState<PageMeta | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    let active = true;
    setIsLoading(true);
    setError(null);
    const params = new URLSearchParams({ page: String(page), limit: String(CONTACTS_PAGE_SIZE) });
    if (search) params.set("search", search);
    apiFetchPage<ContactRow[]>(`/api/v1/customers?${params.toString()}`)
      .then(({ data, meta: nextMeta }) => {
        if (!active) return;
        setRows(Array.isArray(data) ? data : []);
        setMeta(nextMeta);
      })
      .catch((loadError: unknown) => {
        if (!active) return;
        setRows([]);
        setMeta(null);
        setError(loadError instanceof Error ? loadError.message : th ? "โหลดรายชื่อลูกค้าไม่สำเร็จ" : "Could not load contacts");
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, search, th]);

  const total = meta?.total ?? rows.length;
  const pageCount = Math.max(1, Math.ceil(total / (meta?.limit ?? CONTACTS_PAGE_SIZE)));
  const unnamed = th ? "ไม่มีชื่อ" : "No name";

  return (
    <div className="h-full overflow-y-auto bg-surface">
      <section aria-labelledby="contacts-heading" className="mx-auto max-w-6xl space-y-4 p-4 sm:p-6 md:p-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <h1 id="contacts-heading" className="font-heading text-2xl font-medium text-foreground">
              {th ? "ลูกค้า" : "Contacts"}
            </h1>
            <p className="text-sm text-muted-foreground">
              {meta ? (
                <span className="font-mono tabular-nums">{new Intl.NumberFormat("en-US").format(total)}</span>
              ) : null}{" "}
              {meta ? (th ? "คน" : total === 1 ? "contact" : "contacts") : null}
            </p>
          </div>
          <label className="relative block w-full sm:w-72">
            <span className="sr-only">{th ? "ค้นหา" : "Search"}</span>
            <Search aria-hidden="true" size={16} strokeWidth={1.5} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-light" />
            <input
              type="search"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder={th ? "ชื่อ เบอร์ หรืออีเมล" : "Name, phone or email"}
              maxLength={100}
              className="h-10 w-full rounded-md border border-border bg-card pl-9 pr-3 text-sm text-foreground placeholder:text-muted-light focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
            />
          </label>
        </div>

        <div className="overflow-hidden rounded-lg border border-border bg-card">
          <table className="w-full text-sm">
            <thead className="border-b border-border bg-secondary text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2.5 font-normal">{th ? "ชื่อ" : "Name"}</th>
                <th scope="col" className="hidden px-4 py-2.5 font-normal md:table-cell">{th ? "เบอร์" : "Phone"}</th>
                <th scope="col" className="hidden px-4 py-2.5 font-normal lg:table-cell">{th ? "อีเมล" : "Email"}</th>
                <th scope="col" className="px-4 py-2.5 text-right font-normal">{th ? "แชท" : "Chats"}</th>
                <th scope="col" className="hidden px-4 py-2.5 font-normal sm:table-cell">{th ? "แชทล่าสุด" : "Last chat"}</th>
                <th scope="col" className="px-4 py-2.5 font-normal">{th ? "ใครดูแล" : "Handled by"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((row) => (
                <tr key={row.id} className="transition-colors hover:bg-secondary">
                  <td className="px-4 py-3">
                    <Link href={`/app/contacts/${row.id}`} className="flex items-center gap-3 text-foreground hover:underline">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-secondary text-xs text-muted-foreground">
                        {row.avatar_url ? <img src={row.avatar_url} alt="" className="h-full w-full object-cover" /> : contactName(row, unnamed).charAt(0)}
                      </span>
                      <span className="truncate">{contactName(row, unnamed)}</span>
                    </Link>
                  </td>
                  <td className="hidden px-4 py-3 font-mono text-muted-foreground tabular-nums md:table-cell">{row.phone || "—"}</td>
                  <td className="hidden max-w-56 truncate px-4 py-3 text-muted-foreground lg:table-cell">{row.email || "—"}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-foreground">{row.conversation_count ?? "—"}</td>
                  <td className="hidden px-4 py-3 font-mono text-xs text-muted-foreground tabular-nums sm:table-cell">
                    {formatContactTime(row.last_message_at, locale)}
                  </td>
                  <td className="px-4 py-3">
                    {row.handler ? <HandlerBadge handler={row.handler} locale={locale} /> : <span className="text-muted-light">—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {isLoading ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">{th ? "กำลังโหลด" : "Loading"}</p>
          ) : error ? (
            <p role="alert" className="px-4 py-8 text-center text-sm text-danger">{error}</p>
          ) : rows.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">
              {search
                ? th ? `ไม่พบลูกค้าที่ตรงกับ "${search}"` : `No contacts match "${search}"`
                : th ? "ยังไม่มีลูกค้า ลูกค้าจะขึ้นที่นี่เมื่อทักเข้ามาทาง LINE" : "No contacts yet. They appear here after they message your LINE OA"}
            </p>
          ) : null}
        </div>

        {pageCount > 1 ? (
          <nav aria-label={th ? "หน้า" : "Pages"} className="flex items-center justify-end gap-3 text-sm">
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              {page} / {pageCount}
            </span>
            <button
              type="button"
              disabled={page <= 1 || isLoading}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
              className="h-8 rounded-md border border-border bg-card px-3 text-foreground transition-colors hover:bg-secondary disabled:opacity-50"
            >
              {th ? "ก่อนหน้า" : "Previous"}
            </button>
            <button
              type="button"
              disabled={page >= pageCount || isLoading}
              onClick={() => setPage((current) => current + 1)}
              className="h-8 rounded-md border border-border bg-card px-3 text-foreground transition-colors hover:bg-secondary disabled:opacity-50"
            >
              {th ? "ถัดไป" : "Next"}
            </button>
          </nav>
        ) : null}
      </section>
    </div>
  );
}
