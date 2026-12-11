// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { CreateRoutineInput } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { PROJECT_TYPES, STARTER_BOTS, STARTER_ROUTINES } from "./service-starters.js";

describe("starter bots and routines", () => {
  it("gives every kind of project a CEO that checks in every six hours and writes a daily update", () => {
    expect(STARTER_BOTS.map((bot) => bot.name)).toEqual(["Operator", "Leads", "Content", "CEO"]);
    for (const type of PROJECT_TYPES) {
      const ceo = STARTER_ROUTINES[type].filter((routine) => routine.bot === "ceo");
      expect(ceo.map(({ name, cron }) => [name, cron])).toEqual([
        ["Check-in", "0 */6 * * *"],
        ["Founder update", "0 8 * * *"],
      ]);
    }
  });

  it("makes every starter routine a valid paused routine for a starter bot", () => {
    const keys = new Set(STARTER_BOTS.map((bot) => bot.key));
    for (const type of PROJECT_TYPES) {
      for (const routine of STARTER_ROUTINES[type]) {
        expect(keys.has(routine.bot)).toBe(true);
        const parsed = CreateRoutineInput.safeParse({
          botId: "bot",
          name: routine.name,
          prompt: routine.prompt,
          crons: [routine.cron],
          active: false,
        });
        expect(parsed.success).toBe(true);
      }
    }
  });
});
