// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { AgentChatProfile } from "@/bindings";
import { useChatProfiles } from "../chatProfiles";

const list = vi.hoisted(() => vi.fn<() => Promise<AgentChatProfile[]>>());
vi.mock("@/platform/ipc", () => ({
  call: async (payload: unknown) => payload,
  commands: { listAgentChatProfiles: list },
  isTauri: () => true,
}));

const named = (profileBindingKey: string): AgentChatProfile[] =>
  [{ agent: "claude", profileId: "work", displayName: "Work", profileBindingKey }];

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((callback) => { resolve = callback; });
  return { promise, resolve };
}

it("does not display an in-flight old binding when focus requires a fresh local scan", async () => {
  const old = deferred<AgentChatProfile[]>();
  const fresh = deferred<AgentChatProfile[]>();
  list.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
  const { result } = renderHook(() => useChatProfiles());
  expect(list).toHaveBeenCalledTimes(1);
  act(() => window.dispatchEvent(new Event("focus")));
  expect(list).toHaveBeenCalledTimes(1);
  await act(async () => old.resolve(named("old")));
  expect(result.current).toEqual([]);
  expect(list).toHaveBeenCalledTimes(2);
  await act(async () => fresh.resolve(named("fresh")));
  await waitFor(() => expect(result.current).toEqual(named("fresh")));
});
