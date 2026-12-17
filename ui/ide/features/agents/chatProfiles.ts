import { useEffect, useState } from "react";
import type { AgentChatProfile } from "@/bindings";
import { call, commands, isTauri } from "@/platform/ipc";

const CHANGED = "omniterm:chat-profiles-changed";

/** Invalidate all local pickers after a successful create, even if a previous scan is in flight. */
export function refreshChatProfiles(): void {
  window.dispatchEvent(new Event(CHANGED));
}

let pending: Promise<AgentChatProfile[]> | undefined;

/** Only the native wrapper registry can say which profiles are safe to start. */
export function loadChatProfiles(): Promise<AgentChatProfile[]> {
  if (!isTauri()) return Promise.resolve([]);
  pending ??= call(commands.listAgentChatProfiles())
    .catch(() => [])
    .finally(() => {
      pending = undefined;
    });
  return pending;
}

export function useChatProfiles(): readonly AgentChatProfile[] {
  const [profiles, setProfiles] = useState<AgentChatProfile[]>([]);
  useEffect(() => {
    if (!isTauri()) return;
    let revision = 0;
    const refresh = (afterInFlight = false) => {
      const request = ++revision;
      setProfiles([]);
      // A scan that began before focus may have captured the previous binding.
      // Wait for it to finish, then share a fresh scan among all focused pickers.
      const previous = afterInFlight ? pending : undefined;
      const current = previous ? previous.then(loadChatProfiles) : loadChatProfiles();
      void current.then((items) => {
        if (revision === request) setProfiles(items);
      });
    };
    const onFocus = () => refresh(true);
    refresh();
    window.addEventListener("focus", onFocus);
    window.addEventListener(CHANGED, onFocus);
    return () => {
      revision++;
      window.removeEventListener("focus", onFocus);
      window.removeEventListener(CHANGED, onFocus);
    };
  }, []);
  return profiles;
}
