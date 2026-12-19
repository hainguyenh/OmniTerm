import { useEffect, useState } from "react";
import type { ExternalSession } from "@/bindings";
import { call, commands } from "@/platform/ipc";

const PROVIDERS_WITH_STORES = new Set(["claude", "codex"]);
/** A search reads older transcripts on the backend, so it waits for typing to pause. */
const SEARCH_DELAY_MS = 300;

interface Loaded {
  key: string;
  sessions: ExternalSession[];
  error: string | null;
}

/**
 * Sessions in the selected profile's own folder that no task holds yet: chats run in a terminal,
 * through the profile's launcher or the CLI. `sessions` is `null` while loading; `error` says why
 * the profile's folder could not be read.
 */
export function useProfileSessions(
  provider: string,
  profileId: string | null,
  profileBindingKey: string | null | undefined,
  query: string,
  enabled: boolean,
): { sessions: ExternalSession[] | null; error: string | null; drop: (sessionId: string) => void } {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const supported = enabled && PROVIDERS_WITH_STORES.has(provider) && (profileId === null || !!profileBindingKey);
  const search = query.trim();
  const key = JSON.stringify([provider, profileId, profileBindingKey ?? null, search]);

  useEffect(() => {
    if (!supported) return;
    let active = true;
    const load = () => {
      void call(commands.agentProfileSessions(provider, profileId, profileBindingKey ?? null, search || null)).then(
        (rows) => { if (active) setLoaded({ key, sessions: rows, error: null }); },
        (failure: unknown) => {
          if (!active) return;
          const message = failure instanceof Error ? failure.message : String(failure);
          setLoaded({ key, sessions: [], error: message });
        },
      );
    };
    // The first page loads at once; only a search waits for typing to pause.
    const timer = search ? setTimeout(load, SEARCH_DELAY_MS) : undefined;
    if (!search) load();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [supported, key, provider, profileId, profileBindingKey, search]);

  const current = supported && loaded?.key === key ? loaded : null;
  const drop = (sessionId: string) =>
    setLoaded((value) => value && { ...value, sessions: value.sessions.filter((s) => s.sessionId !== sessionId) });
  return { sessions: !supported ? [] : current?.sessions ?? null, error: current?.error ?? null, drop };
}
