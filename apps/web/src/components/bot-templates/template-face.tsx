import { BOT_TEMPLATES, templateBotAvatar } from "@rakazo/core";
import { BotAvatar } from "@rakazo/ui-web";

/** The hue of each face's own drawing, so the tile behind it is a pale version of the same color. */
const FACE_HUES: Record<string, number> = {
  "agental-chief-of-staff": 300,
  "agental-content": 350,
  "agental-marketing": 50,
  "agental-sales": 160,
  "agental-operations": 250,
  "agental-legal": 60,
};

/** An Agental Bot's own face, calmed down, on a square tile of its color. */
export function TemplateFace({ id, size }: { id: string; size: number }) {
  const avatar = templateBotAvatar(id);
  if (!avatar) return null;
  // A color is a drawn face, the same one the bot has once it is made.
  if (avatar.color.startsWith("#"))
    return <BotAvatar color={avatar.color} identity={id} size={size} activity="idle" />;
  const hue = FACE_HUES[id];
  return (
    <span
      aria-hidden
      className="grid shrink-0 place-items-center"
      style={{
        width: size,
        height: size,
        backgroundColor: hue === undefined ? "var(--secondary)" : `oklch(.94 .014 ${hue})`,
      }}
    >
      <img
        alt=""
        src={avatar.color}
        className="size-[82%] object-contain brightness-[.8] saturate-[.55]"
      />
    </span>
  );
}

/** The ready-made bots that have a face of their own. */
export const FACED_TEMPLATES = BOT_TEMPLATES.filter((template) => templateBotAvatar(template.id));
