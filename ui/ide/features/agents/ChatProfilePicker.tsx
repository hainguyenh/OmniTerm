import type { AgentChatProfile } from "@/bindings";
import { Select, type SelectOption } from "@/ui";
import { isBoundProfile, sameDraftProfile, type ChatProfileSelection } from "./profileIdentity";

interface Props {
  provider: string;
  profiles: readonly AgentChatProfile[];
  profileId?: string | null;
  profileBindingKey?: string | null;
  disabled: boolean;
  onChange: (selection: ChatProfileSelection | null) => void;
}

const DEFAULT = "";
const UNAVAILABLE = "unavailable";
const optionId = (profile: ChatProfileSelection) =>
  JSON.stringify([profile.profileId, profile.profileBindingKey]);

/** Only a draft can change account. A missing or rebound profile never masquerades as the default. */
export function ChatProfilePicker({ provider, profiles, profileId, profileBindingKey, disabled, onChange }: Props) {
  const choices = profiles.filter((item) => item.agent === provider && isBoundProfile(item));
  if (!choices.length && profileId == null) return null;
  const selected = choices.find((profile) => sameDraftProfile(profile, { profileId, profileBindingKey }));
  // These identifiers are kept by Select, not rendered. Key rows by binding
  // instead of list position so a refresh cannot retarget a stale option.
  const options: SelectOption[] = [
    { value: DEFAULT, label: "Default profile" },
    ...choices.map((p) => ({ value: optionId(p), label: p.displayName, verbatim: true })),
  ];
  if (profileId != null && !selected) {
    options.push({ value: UNAVAILABLE, label: "Unavailable profile", disabled: true });
  }
  return (
    <Select
      variant="ghost"
      aria-label="Chat profile"
      value={profileId == null ? DEFAULT : selected ? optionId(selected) : UNAVAILABLE}
      options={options}
      disabled={disabled}
      onChange={(value) => {
        if (value === DEFAULT) onChange(null);
        else if (value !== UNAVAILABLE) {
          const option = choices.find((p) => optionId(p) === value);
          if (option) onChange({ profileId: option.profileId, profileBindingKey: option.profileBindingKey });
        }
      }}
    />
  );
}
