import type { CSSProperties } from "react";
import { useTx } from "@/platform/i18n";
import { Button, Icon, Spinner, tooltipAttrs, type ButtonProps } from "@/ui";
import styles from "./SubmitButton.module.css";

// Keep custom agents on the user's normal button palette.
const accents = new Map([
  ["claude", "#be603e"], ["codex", "#157568"], ["agy", "#406bc4"],
  ["copilot", "#7554b6"], ["cursor", "#454b59"], ["opencode", "#505662"],
  ["qwen", "#6645ae"], ["kimi", "#2461c7"], ["goose", "#83601d"],
  ["auggie", "#196989"], ["kiro", "#7d45c2"], ["vibe", "#b25027"], ["omp", "#506495"],
]);

export function SubmitButton({
  provider,
  label,
  pending = false,
  variant = "primary",
  ...props
}: Pick<ButtonProps, "disabled" | "onClick" | "variant"> & {
  provider: string;
  label: "Start" | "Starting…" | "Send" | "Queue";
  pending?: boolean;
}) {
  const tx = useTx();
  const name = tx(label);
  const agent = provider === "claude-acp" || provider === "codex-acp" ? provider.slice(0, -4) : provider;
  const accent = accents.get(agent);
  const style: CSSProperties & { "--send-accent"?: string } = { "--send-accent": accent };
  return (
    <Button
      {...props}
      variant={variant}
      size="small"
      className={styles.submit}
      data-agent={accent ? agent : undefined}
      style={style}
      aria-label={name}
      aria-busy={pending || undefined}
      {...tooltipAttrs(name)}
    >
      {pending ? <Spinner size={12} /> : agent === "claude" ? (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false">
          <path d="M13 3v5a2 2 0 0 1-2 2H3m3.5-3.5L3 10l3.5 3.5" stroke="currentColor"
            strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : <Icon name="arrow-up" size={14} />}
    </Button>
  );
}
