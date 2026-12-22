/** The agent session tab holding focus, for actions that act on it (Find in Conversation, Quote Selection). */
import { setContext } from "@/platform/context";

export interface FocusedSession {
  openFind(): void;
  /** Whether the conversation has selected text that can be quoted. */
  hasSelection(): boolean;
  /** Quotes the selected conversation text in the composer; false when there is none. */
  quoteSelection(): boolean;
}

let focused: FocusedSession | null = null;

export function setFocusedSession(session: FocusedSession | null) {
  focused = session;
  setContext("agentSessionFocus", !!session);
}

export const focusedSession = () => focused;
