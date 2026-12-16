import { useState } from "react";
import { useTx } from "@/platform/i18n";
import { Toggle } from "@/ui/Checkbox";
import { isImeKey } from "@/platform/ime";
import styles from "./ChildConversation.module.css";

interface ChildConversationProps {
  taskId: string;
  childId: string;
  unavailable: string | null;
  send: (taskId: string, childId: string, text: string) => Promise<unknown>;
}

/** An opt-in belongs only to this mounted child view, never to the task composer. */
export function ChildConversation(props: ChildConversationProps) {
  const tx = useTx();
  if (props.unavailable) {
    return (
      <div className={styles.controls}>
        <Toggle disabled checked={false} onChange={() => {}} label={tx("Enable chat")} />
        <span>{props.unavailable}</span>
      </div>
    );
  }
  return <ChildPrompt key={JSON.stringify([props.taskId, props.childId])} {...props} />;
}

function ChildPrompt({ taskId, childId, send }: ChildConversationProps) {
  const tx = useTx();
  const [enabled, setEnabled] = useState(false);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    const text = message.trim();
    if (!enabled || pending || !text) return;
    setPending(true);
    setError(null);
    try {
      await send(taskId, childId, text);
      setMessage("");
    } catch (reason) {
      setError(String(reason));
    } finally {
      setPending(false);
    }
  };
  return (
    <div className={styles.controls}>
      <Toggle checked={enabled} onChange={setEnabled} label={tx("Enable chat")} disabled={pending} />
      {!enabled ? <span>{tx("Read-only. Enable chat to message this subagent.")}</span> : (
        <>
          <textarea aria-label={tx("Message subagent")} placeholder={tx("Message this subagent…")} rows={2}
            value={message} onChange={(e) => setMessage(e.target.value)} disabled={pending}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !isImeKey(e.nativeEvent)) {
                e.preventDefault();
                void submit();
              }
            }} />
          <button type="button" disabled={pending || !message.trim()} onClick={() => void submit()}>
            {tx("Send")}
          </button>
        </>
      )}
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
