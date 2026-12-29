// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { describe, expect, it } from "vitest";
import { loadEnv } from "../env.js";
import { hubPrefix } from "./service-api.js";

const base = { DATABASE_URL: "postgres://rakazo:rakazo@127.0.0.1:5433/rakazo", NODE_ENV: "test" };
const main = "m".repeat(32);
const hub = {
  id: "visa",
  secret: "v".repeat(32),
  url: "https://visa.example.test/hook",
  hubSecret: "h".repeat(32),
};

describe("SERVICE_HUBS", () => {
  it("is off unless set", () => {
    expect(loadEnv({ ...base, SERVICE_API_SECRET: main }).serviceHubs).toBeUndefined();
  });

  it("reads each hub with its own secret and optional addresses", () => {
    const env = loadEnv({ ...base, SERVICE_API_SECRET: main, SERVICE_HUBS: JSON.stringify([hub]) });
    expect(env.serviceHubs).toEqual([hub]);
  });

  it("refuses a hub that reuses a secret, repeats an id or has no service secret to sit beside", () => {
    const load = (hubs: unknown[], secret: string | undefined = main) =>
      loadEnv({
        ...base,
        ...(secret ? { SERVICE_API_SECRET: secret } : {}),
        SERVICE_HUBS: JSON.stringify(hubs),
      });
    expect(() => load([{ ...hub, secret: main }])).toThrow(/no other hub/);
    expect(() => load([hub, { ...hub, secret: "w".repeat(32) }])).toThrow(/unique/);
    expect(() => load([hub], "")).toThrow(/needs SERVICE_API_SECRET/);
    for (const id of ["visa-project-b", "visa-project"]) {
      const extended = { id, secret: "w".repeat(32) };
      expect(() => load([hub, extended])).toThrow(/extend another/);
      expect(() => load([extended, hub])).toThrow(/extend another/);
    }
    expect(() => load([{ ...hub, url: "http://visa.example.test" }])).toThrow(/https/);
  });

  it("keeps each hub's Spaces apart by slug prefix", () => {
    expect(hubPrefix()).toBe("project-");
    expect(hubPrefix("visa")).toBe("hub-visa-project-");
    expect(hubPrefix("visa").startsWith(hubPrefix())).toBe(false);
  });
});
