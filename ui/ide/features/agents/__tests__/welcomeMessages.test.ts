import { describe, expect, it } from "vitest";

import { WELCOME_MESSAGES, pickWelcomeMessage } from "../welcomeMessages";

describe("pickWelcomeMessage", () => {
  it("maps the random value onto the list and stays in range at the edges", () => {
    expect(pickWelcomeMessage(() => 0)).toBe(WELCOME_MESSAGES[0]);
    expect(pickWelcomeMessage(() => 0.5)).toBe(WELCOME_MESSAGES[5]);
    expect(pickWelcomeMessage(() => 0.999999)).toBe(WELCOME_MESSAGES.at(-1));
    expect(pickWelcomeMessage(() => 1)).toBe(WELCOME_MESSAGES.at(-1));
    expect(pickWelcomeMessage(() => -1)).toBe(WELCOME_MESSAGES[0]);
  });
});
