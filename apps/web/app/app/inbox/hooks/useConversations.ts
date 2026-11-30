import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "../../../lib/api-client";
import type { InboxConversation } from "../inbox-client";

const CONVERSATION_PAGE_SIZE = 10;

export type HandlerCounts = { awaitingHuman: number; aiHandling: number };

/** Filters the API applies itself, so they cover every chat and not only the loaded page. */
export function serverFilterQuery(filter: string): string {
  if (filter === "handoff") return "&view=handoff";
  if (filter === "ai") return "&handler=AI";
  return "";
}

function isHandlerCounts(value: unknown): value is HandlerCounts {
  return (
    Boolean(value) &&
    typeof (value as HandlerCounts).awaitingHuman === "number" &&
    typeof (value as HandlerCounts).aiHandling === "number"
  );
}

export function useConversations({
  initialConversations,
  onConversationsLoaded,
  onStateUpdateTrace,
}: {
  initialConversations: InboxConversation[];
  onConversationsLoaded: (previous: InboxConversation[], next: InboxConversation[], isAppend: boolean, isHydrated: boolean) => void;
  onStateUpdateTrace: () => void;
}) {
  const [conversations, setConversations] = useState<InboxConversation[]>(initialConversations);
  const [isLoadingConversations, setIsLoadingConversations] = useState(initialConversations.length === 0);
  const [hasMoreConversations, setHasMoreConversations] = useState(initialConversations.length === CONVERSATION_PAGE_SIZE);
  const [isLoadingMoreConversations, setIsLoadingMoreConversations] = useState(false);
  const [error, setError] = useState<string | null>(null);
  
  const [searchQuery, setSearchQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState("all");
  const [handlerCounts, setHandlerCounts] = useState<HandlerCounts | null>(null);
  const activeFilterRef = useRef(activeFilter);
  activeFilterRef.current = activeFilter;

  const conversationsHydratedRef = useRef(initialConversations.length > 0);
  const conversationsRef = useRef<InboxConversation[]>(initialConversations);
  const isMountedRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  const loadConversations = useCallback(
    async (options?: { append?: boolean; offset?: number; quiet?: boolean }): Promise<void> => {
      if (!options?.quiet) {
        setIsLoadingConversations(true);
      }
      setError(null);
      try {
        const offset = options?.offset ?? 0;
        if (!options?.append) {
          void apiFetch<unknown>("/api/v1/inbox/handler-counts")
            .then((counts) => {
              if (isMountedRef.current && isHandlerCounts(counts)) setHandlerCounts(counts);
            })
            .catch(() => undefined);
        }
        const data = await apiFetch<InboxConversation[]>(
          `/api/v1/inbox/conversations?limit=${CONVERSATION_PAGE_SIZE}&offset=${offset}${serverFilterQuery(activeFilterRef.current)}`
        );
        if (!isMountedRef.current) {
          return;
        }
        const safeData = Array.isArray(data) ? data : [];
        const previousConversations = conversationsRef.current;
        const nextConversations = options?.append
          ? [...conversationsRef.current, ...safeData]
          : safeData;

        onConversationsLoaded(previousConversations, nextConversations, !!options?.append, conversationsHydratedRef.current);

        conversationsHydratedRef.current = true;
        setHasMoreConversations(safeData.length === CONVERSATION_PAGE_SIZE);
        conversationsRef.current = nextConversations;

        onStateUpdateTrace();

        setConversations(nextConversations);
      } catch (loadError) {
        if (isMountedRef.current) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : typeof loadError === "object" && loadError && "error" in loadError
                ? String((loadError as any).error)
                : "Could not load conversations."
          );
        }
      } finally {
        if (isMountedRef.current && !options?.quiet) {
          setIsLoadingConversations(false);
        }
      }
    },
    [onConversationsLoaded, onStateUpdateTrace]
  );

  // Switching into or out of a server-side filter reloads the list from the first page.
  const previousServerQueryRef = useRef(serverFilterQuery(activeFilter));
  useEffect(() => {
    const next = serverFilterQuery(activeFilter);
    if (next === previousServerQueryRef.current) return;
    previousServerQueryRef.current = next;
    void loadConversations();
  }, [activeFilter, loadConversations]);

  return {
    handlerCounts,
    conversations,
    setConversations,
    conversationsRef,
    isLoadingConversations,
    setIsLoadingConversations,
    hasMoreConversations,
    setHasMoreConversations,
    isLoadingMoreConversations,
    setIsLoadingMoreConversations,
    searchQuery,
    setSearchQuery,
    activeFilter,
    setActiveFilter,
    error,
    setError,
    loadConversations,
    conversationsHydratedRef,
  };
}
