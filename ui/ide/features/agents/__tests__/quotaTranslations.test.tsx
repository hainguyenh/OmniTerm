// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { useI18n } from "@/platform/i18n";
import { QuotaMeter } from "../QuotaMeter";

const catalogs = import.meta.glob<Record<string, string>>("../../../platform/locales/text/*.json", {
  eager: true,
  import: "default",
});
const KEYS = [
  "Unlimited", "Unavailable", "{percent}% used", "Reset time not reported", "Resets {time}, in {duration}",
  "Credits left", "Usage resets left", "{name}: unavailable", "Usage limits. {detail}", "Estimated cost", "Quota",
];

const initial = useI18n.getState();
afterEach(() => {
  cleanup();
  useI18n.setState(initial, true);
});

it("has the quota and cost strings in every language, with their placeholders", () => {
  const names = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
  expect(Object.keys(catalogs)).toHaveLength(8);
  for (const [path, texts] of Object.entries(catalogs)) {
    for (const key of KEYS) expect(names(texts[key] ?? "{missing}"), `${path}: ${key}`).toEqual(names(key));
  }
});

it("shows the popup in the chosen language", () => {
  const french = Object.entries(catalogs).find(([path]) => path.endsWith("fr.json"))![1];
  useI18n.setState({ locale: "fr", texts: french });
  render(<QuotaMeter limits={[{ window: "five_hour", usedPercent: 12, resetsMs: null }]} resets={1} now={0} />);
  fireEvent.click(screen.getByRole("button"));
  const dialog = screen.getByRole("dialog");
  expect(dialog).toHaveTextContent("12 % utilisés");
  expect(dialog).toHaveTextContent("Heure de réinitialisation non communiquée");
  expect(dialog).toHaveTextContent("Réinitialisations d'utilisation restantes1");
});
