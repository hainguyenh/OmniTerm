import { expect, it } from "vitest";

const catalogs = import.meta.glob<Record<string, string>>("../../../../platform/locales/text/*.json", {
  eager: true,
  import: "default",
});

/** Labels the regrouped settings pages added, each shown through the translator. */
const KEYS = [
  "Show IDE settings",
  "Color schemes",
  "Monitoring",
  "Schedule",
  "Time",
  "After the reset",
  "Hide while weekly usage is under",
  "Artwork preview",
  "Extension to exclude",
];

it("has the new settings labels in every language", () => {
  expect(Object.keys(catalogs)).toHaveLength(8);
  for (const [path, texts] of Object.entries(catalogs)) {
    expect(
      KEYS.filter((key) => !texts[key]?.trim()),
      path,
    ).toEqual([]);
  }
});
