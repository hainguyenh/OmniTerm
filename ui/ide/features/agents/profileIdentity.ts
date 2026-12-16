import type { AgentChatProfile, AgentTask } from "@/bindings";

export type ChatProfileSelection = Pick<AgentChatProfile, "profileId" | "profileBindingKey">;
interface Identity {
  profileId?: string | null;
  profileBindingKey?: string | null;
}

export function isBoundProfile(profile: Identity): profile is ChatProfileSelection {
  return typeof profile.profileId === "string" && profile.profileId.length > 0
    && typeof profile.profileBindingKey === "string" && profile.profileBindingKey.length > 0;
}

/** Drafts may omit both fields for default. An incomplete named identity never matches. */
export function sameDraftProfile(a: Identity, b: Identity): boolean {
  if (a.profileId == null && b.profileId == null) return a.profileBindingKey == null && b.profileBindingKey == null;
  return isBoundProfile(a) && isBoundProfile(b)
    && a.profileId === b.profileId && a.profileBindingKey === b.profileBindingKey;
}

/** On the wire absence means unknown; a verified default must explicitly report both nulls. */
export function verifiedDefaultProfile(task: Identity): boolean {
  return task.profileId === null && task.profileBindingKey === null;
}

export function matchesNamedProfile(task: Pick<AgentTask, "provider" | "profileId" | "profileBindingKey">, provider: string, target: Identity): boolean {
  return task.provider === provider && isBoundProfile(target) && sameDraftProfile(task, target);
}
