import type { AgentChatProfile } from "@/bindings";
import { tx } from "@/platform/i18n";
import type { ClaudeProfileChoice } from "../../../utils/sessionQuickStart";
import { isBoundProfile, type ChatProfileSelection } from "./profileIdentity";

type WrapperProfileChoice =
  | { kind: "profile"; key: string; label: string; selection: ChatProfileSelection }
  | { kind: "terminal-only"; key: string; label: string };

// The bare Claude terminal names allowed by the scanner (unlike arbitrary shell text or paths).
const TERMINAL_NAME = /^claude-[A-Za-z0-9_.]{1,40}$/;

/** A matching name is not proof a shell shortcut uses that configuration. */
export function wrapperProfileChoices(
  provider: string,
  profiles: readonly AgentChatProfile[],
  terminals: readonly ClaudeProfileChoice[],
  translate = tx,
): WrapperProfileChoice[] {
  const aliases = provider === "claude"
    ? [...new Set(terminals.map(({ command }) => command).filter((name) => name.trim() === name && TERMINAL_NAME.test(name)))]
    : [];
  const bound = profiles.filter((profile) => profile.agent === provider && isBoundProfile(profile));
  // The backend read these launchers and found they only select this configuration.
  const launched = new Set(bound.filter((profile) => profile.launcher).map((profile) => profile.profileId.toLowerCase()));
  const shortcuts = aliases.filter((alias) => !launched.has(alias.toLowerCase()));
  const aliasNames = new Set(shortcuts.map((alias) => alias.toLowerCase()));
  return [
    ...bound.map(
      ({ profileId, profileBindingKey, displayName }): WrapperProfileChoice => ({
        kind: "profile",
        key: JSON.stringify([profileId, profileBindingKey]),
        label: aliasNames.has(profileId.toLowerCase()) || aliasNames.has(displayName.toLowerCase())
          ? translate`${displayName} · Config profile`
          : displayName,
        selection: { profileId, profileBindingKey },
      }),
    ),
    // Informational only: these rows have no command or account binding to pass to a wrapper.
    ...shortcuts.map((name): WrapperProfileChoice => ({
      kind: "terminal-only",
      key: `terminal-only:${name}`,
      label: translate`${name} · Terminal only`,
    })),
  ];
}
