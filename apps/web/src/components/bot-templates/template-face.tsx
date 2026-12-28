import { agentalBotAvatar, BOT_TEMPLATES } from "@rakazo/core";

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
  const avatar = agentalBotAvatar(id);
  if (!avatar) return null;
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
export const FACED_TEMPLATES = BOT_TEMPLATES.filter((template) => agentalBotAvatar(template.id));
