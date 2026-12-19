import { useRef, useState } from "react";
import type { AgentChatProfile } from "@/bindings";
import { writeClipboardText } from "@/platform/clipboard";
import { useTx } from "@/platform/i18n";
import { call, commands, IpcError } from "@/platform/ipc";
import { usePlatform } from "@/platform/platformInfo";
import { Dialog, Icon, Input, Select } from "@/ui";
import { refreshChatProfiles } from "./chatProfiles";
import { isBoundProfile, sameDraftProfile, type ChatProfileSelection } from "./profileIdentity";
import styles from "./ClaudeProfileCreator.module.css";

interface Props {
  profiles: readonly AgentChatProfile[];
  onClose: () => void;
  onUse: (profile: ChatProfileSelection) => void;
}

const VALID = /^[a-zA-Z0-9][a-zA-Z0-9_]{0,39}$/;

/** The user runs this explicitly; never execute a shell alias or change the parent shell's environment. */
function loginCommand(name: string, windows: boolean) {
  return windows
    ? `powershell.exe -NoProfile -Command '$env:CLAUDE_CONFIG_DIR = Join-Path $HOME .claude-${name}; claude auth login'`
    : `CLAUDE_CONFIG_DIR="$HOME/.claude-${name}" claude auth login`;
}

export function ClaudeProfileCreator({ profiles, onClose, onUse }: Props) {
  const tx = useTx();
  const windows = usePlatform((s) => s.os === "windows");
  const [name, setName] = useState("");
  const [template, setTemplate] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [created, setCreated] = useState<AgentChatProfile | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const options = profiles.filter((p) => p.agent === "claude" && isBoundProfile(p)).map((p) => ({
    value: JSON.stringify([p.profileId, p.profileBindingKey]), label: p.displayName, verbatim: true, profile: p,
  }));
  const source = options.find((o) => o.value === template)?.profile;
  const suffix = name.trim();
  const duplicate = options.some((o) => o.profile.profileId.toLowerCase() === "claude-" + suffix.toLowerCase());
  const issue = duplicate ? tx("That profile already exists.") : template && !source
    ? tx("The source profile changed. Choose it again.") : "";
  const valid = VALID.test(suffix);
  const listed = created && options.some(({ profile }) => sameDraftProfile(profile, created));
  const command = loginCommand(suffix, windows);

  const create = async () => {
    if (pending.current || !valid || issue || created) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const profile = await call(commands.createClaudeProfile(
        suffix, source?.profileId ?? null, source?.profileBindingKey ?? null,
      ));
      refreshChatProfiles();
      if (profile.agent !== "claude" || !isBoundProfile(profile) || profile.profileId !== "claude-" + suffix) {
        setError(tx("Profile could not be verified. Refresh the profile list."));
        return;
      }
      setCreated(profile);
    } catch (e) {
      setError(e instanceof IpcError ? e.message : tx("Could not create this local Claude profile."));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      title={created ? tx("Claude profile created") : tx("Create Claude profile")}
      width="min(430px, 92vw)"
      onClose={() => { if (!pending.current) onClose(); }}
      buttons={created ? [
        { label: "Use profile", role: "default", disabled: !listed, onClick: () => {
          if (listed) onUse({ profileId: created.profileId, profileBindingKey: created.profileBindingKey });
        } },
        { label: "Close", role: "cancel" },
      ] : [
        { label: busy ? "Creating…" : "Create profile", role: "default", disabled: busy || !valid || !!issue, onClick: () => void create() },
        { label: "Cancel", role: "cancel", disabled: busy },
      ]}
    >
      <div className={styles.form}>
        {created ? (
          <>
            <strong role="status" className={styles.label}><Icon name="review-default-avatar" size={14} />{created.displayName}</strong>
            <span>{windows ? tx("Sign in separately in PowerShell:") : tx("Sign in separately in a terminal:")}</span>
            <code className={styles.command}>{command}</code>
            <button type="button" className={styles.copy} onClick={() => {
              void writeClipboardText(command).then(() => { setCopied(true); setError(""); })
                .catch(() => setError(tx("Select and copy the command manually.")));
            }}><Icon name={copied ? "check" : "copy"} size={14} />{copied ? tx("Copied") : tx("Copy sign-in command")}</button>
            <span className={styles.note}>
              {listed ? tx("Use profile selects it for this draft. No prompt will be sent.")
                : tx("Waiting for this profile to appear in the local list. Refocus the window to refresh.")}
            </span>
          </>
        ) : (
          <>
            <div className={styles.field}>
              <label className={styles.field}>
                <span className={styles.label}><Icon name="review-default-avatar" size={14} />{tx("Profile name")}</span>
                <Input aria-label="Profile name" placeholder="work" value={name} disabled={busy} invalid={!!name && (!valid || duplicate)}
                  onChange={(e) => { setName(e.target.value); setError(""); }} />
              </label>
              <div className={styles.note}>{valid ? <code>~/.claude-{suffix}</code>
                : tx("1–40 letters, digits or underscores. Start with a letter or digit.")}</div>
            </div>
            <div className={styles.field}>
              <span className={styles.label}><Icon name="settings" size={14} />{tx("Settings")}</span>
              <Select aria-label="Settings source" value={template} disabled={busy}
                options={[{ label: "Start empty", value: "", icon: "file" }, ...options.map(({ value, label }) => ({
                  value, label: tx("Copy preferences from") + " " + label, verbatim: true, icon: "copy",
                }))]}
                onChange={(value) => { setTemplate(value); setError(""); }} />
              <div className={styles.note}>{tx("Only safe display and model preferences can be copied. Sign-in, history, permissions and hooks stay separate.")}</div>
            </div>
          </>
        )}
        {(error || (!created && issue)) && <span role="alert" className={styles.error}>{error || issue}</span>}
      </div>
    </Dialog>
  );
}
