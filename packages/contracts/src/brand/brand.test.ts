// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { describe, expect, it } from "vitest";
import { BRANDS } from "./brand.js";

describe("brands", () => {
  it("keeps Humanic and Agental apart", () => {
    const { agental, humanic } = BRANDS;
    expect(agental).toMatchObject({ name: "Agental", bots: "agental", mark: "square" });
    expect(humanic).toMatchObject({ name: "Humanic", bots: "humanic", mark: "dot" });
    // Installed side by side, neither app replaces the other or opens its links.
    for (const key of ["ios", "android", "desktop", "scheme"] as const)
      expect(humanic.appIds[key]).not.toBe(agental.appIds[key]);
    expect(JSON.stringify({ ...humanic, source: null }).toLowerCase()).not.toContain("agental");
  });

  it("does not give Humanic Agental's price", () => {
    expect(BRANDS.humanic.ownKeyPlan).toBeNull();
  });
});
