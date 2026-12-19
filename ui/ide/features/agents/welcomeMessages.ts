/** Headings for the new-chat page; one is picked when the page opens, so it never flickers. */
export const WELCOME_MESSAGES = [
  "What are we building today?",
  "What should we work on?",
  "Where do you want to start?",
  "What's on your list today?",
  "Ready when you are. What's the task?",
  "What can I take off your plate?",
  "Describe the change, and I'll get going.",
  "Bug, feature, or cleanup?",
  "What needs fixing, finding, or finishing?",
  "Point me at a problem.",
] as const;

/** One welcome message; `random` returns a number in [0, 1) like `Math.random`. */
export function pickWelcomeMessage(random: () => number = Math.random): string {
  const index = Math.min(WELCOME_MESSAGES.length - 1, Math.floor(random() * WELCOME_MESSAGES.length));
  return WELCOME_MESSAGES[Math.max(0, index)] ?? WELCOME_MESSAGES[0];
}
