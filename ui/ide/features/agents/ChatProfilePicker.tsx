import { useState } from "react";
import { ClaudeProfileCreator } from "./ClaudeProfileCreator";
import type { AgentChatProfile } from "@/bindings";
import { useTx } from "@/platform/i18n";
import { Select, type SelectOption } from "@/ui";
import type { ClaudeProfileChoice } from "../../../utils/sessionQuickStart";
import { providerIcon } from "./model";
import { sameDraftProfile, type ChatProfileSelection } from "./profileIdentity";
import { wrapperProfileChoices } from "./wrapperProfileChoices";
import { webSupports } from "../../../web/webMode";

interface Props {
  provider: string;
  profiles: readonly AgentChatProfile[];
  terminals?: readonly ClaudeProfileChoice[];
  profileId?: string | null;
  profileBindingKey?: string | null;
  canCreate?: boolean;
  disabled: boolean;
  onChange: (selection: ChatProfileSelection | null) => void;
}

const CREATE = "create-profile";
const DEFAULT = "";
const UNAVAILABLE = "unavailable";

/** Only a draft can change account. A missing or rebound profile never masquerades as the default. */
export function ChatProfilePicker({ provider, profiles, terminals = [], profileId, profileBindingKey, disabled, canCreate, onChange }: Props) {
  const tx = useTx();
  const [creating, setCreating] = useState(false);
  const allowCreation = provider === "claude" && canCreate && webSupports("create_claude_profile");
  const choices = wrapperProfileChoices(provider, profiles, terminals, tx);
  if (provider !== "claude" && !choices.length && profileId == null) return null;
  const selected = choices.find((choice) => choice.kind === "profile"
    && sameDraftProfile(choice.selection, { profileId, profileBindingKey }));
  // Values are stable across a refresh, and only verified native bindings are selectable.
  const options: SelectOption[] = [
    { value: DEFAULT, label: "Default profile", icon: providerIcon(provider) },
    ...(allowCreation ? [{ value: CREATE, label: "Create Claude profile…", icon: "plus" }] : []),
    ...choices.map((choice) => ({
      value: choice.key,
      label: choice.label,
      verbatim: true,
      icon: choice.kind === "terminal-only" ? "terminal" : "review-default-avatar",
      disabled: choice.kind === "terminal-only",
    })),
  ];
  if (profileId != null && !selected) {
    options.push({ value: UNAVAILABLE, label: "Unavailable profile", icon: "warning", disabled: true });
  }
  return (
    <>
      <Select
        variant="ghost"
        aria-label="Chat profile"
        value={profileId == null ? DEFAULT : selected?.key ?? UNAVAILABLE}
        options={options}
        disabled={disabled}
        onChange={(value) => {
          if (value === CREATE && allowCreation) setCreating(true);
          else if (value === DEFAULT) onChange(null);
          else {
            const option = choices.find((choice) => choice.key === value);
            if (option?.kind === "profile") onChange(option.selection);
          }
        }}
      />
      {creating && allowCreation && !disabled && (
        <ClaudeProfileCreator
          profiles={profiles}
          onClose={() => setCreating(false)}
          onUse={(profile) => { setCreating(false); onChange(profile); }}
        />
      )}
    </>
  );
}
