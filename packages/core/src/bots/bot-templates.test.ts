import { BOT_COLOR_LIST, BotTemplateSchema } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { looksLikeCredential } from "../agent-import/index.js";
import { matchFeaturedConnectorId } from "../integrations/featured-connectors.js";
import { presetFromCron } from "../routines/schedule.js";
import { extractRoutineSkillMentions } from "../skills/agent-skill.js";
import {
  BOT_TEMPLATES as BRAND_TEMPLATES,
  findBotTemplate,
  HUMANIC_BOT_TEMPLATES,
  oppositeSideTemplate,
  templateBotAvatar,
} from "./bot-templates.js";

// Tests run as one brand, so the other brand's set is checked beside it.
const BOT_TEMPLATES = [...BRAND_TEMPLATES, ...HUMANIC_BOT_TEMPLATES];

describe("bot templates", () => {
  it("each validates strictly and has a unique id", () => {
    for (const template of BOT_TEMPLATES) {
      expect(BotTemplateSchema.parse(template)).toEqual(template);
    }
    const ids = BOT_TEMPLATES.map((template) => template.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(findBotTemplate("morning-briefing")?.name).toBe("Morning briefing");
    expect(findBotTemplate("missing")).toBeUndefined();
  });

  it("carry nothing shaped like a credential", () => {
    for (const template of BOT_TEMPLATES) {
      const texts = [
        template.sample ?? "",
        template.instructions,
        ...template.skills.flatMap((skill) => [skill.description, skill.body]),
        ...template.routines.map((routine) => routine.prompt),
      ];
      expect(texts.filter(looksLikeCredential)).toEqual([]);
    }
  });

  it("mention only their own skills, and every skill is used by a routine", () => {
    for (const template of BOT_TEMPLATES) {
      const names = template.skills.map((skill) => skill.name);
      const mentioned = template.routines.flatMap((routine) =>
        extractRoutineSkillMentions(routine.prompt),
      );
      expect(new Set(mentioned)).toEqual(new Set(names));
    }
  });

  it("use schedules the routine editor shows without Advanced", () => {
    for (const template of BOT_TEMPLATES) {
      for (const cron of template.routines.flatMap((routine) => routine.crons)) {
        expect(presetFromCron(cron).freq).not.toBe("Advanced");
      }
    }
  });

  it("name apps the connection catalog knows", () => {
    // Featured apps match by alias; the code host is matched by its own slug.
    for (const app of BOT_TEMPLATES.flatMap((template) => template.apps)) {
      expect(app === "github" || matchFeaturedConnectorId(app) !== null).toBe(true);
    }
  });

  it("keep Humanic's team out of the other brands", () => {
    expect(BRAND_TEMPLATES.some((template) => template.id.startsWith("humanic-"))).toBe(false);
    expect(HUMANIC_BOT_TEMPLATES.map((template) => template.name)).toEqual([
      "Podcast Producer",
      "Social Media Manager",
      "Researcher",
      "News Editor",
      "Brand Strategist",
      "AEO & SEO Specialist",
      "Article Writer",
      "Guest Booker",
      "Expert Assistant",
      "Sponsorship Manager",
    ]);
  });

  it("set the brand's agent and the expert's agent against each other, and nobody else", () => {
    expect(oppositeSideTemplate("humanic-expert")).toBe("humanic-sponsor");
    expect(oppositeSideTemplate("humanic-sponsor")).toBe("humanic-expert");
    const sided = BOT_TEMPLATES.filter((template) => oppositeSideTemplate(template.id));
    expect(sided).toHaveLength(2);
  });

  it("give each Humanic bot its own color from the app's list", () => {
    const hexes = HUMANIC_BOT_TEMPLATES.map(
      (template) => templateBotAvatar(template.id)?.color.split("::")[0],
    );
    expect(new Set(hexes).size).toBe(HUMANIC_BOT_TEMPLATES.length);
    const known: (string | undefined)[] = BOT_COLOR_LIST.map((color) => color.hex);
    expect(hexes.every((hex) => known.includes(hex))).toBe(true);
  });
});
