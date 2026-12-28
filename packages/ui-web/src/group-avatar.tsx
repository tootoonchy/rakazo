import type { BotAvatarSet } from "@rakazo/contracts";
import { memo } from "react";
import { BotAvatar } from "./bot-avatar.js";
import { cn } from "./lib/utils.js";

export interface GroupAvatarMember {
  botId?: string;
  name?: string;
  color: string;
  avatarSet?: BotAvatarSet;
  status?: string;
}

export interface GroupAvatarProps {
  members: GroupAvatarMember[];
  size?: number;
  className?: string;
}

const TILE_GAP = 2;

export const GroupAvatar = memo(function GroupAvatar({
  members,
  size = 38,
  className,
}: GroupAvatarProps) {
  const firstMember = members[0];
  if (!firstMember) {
    return (
      <div
        className={cn(
          "rakazo-group-avatar relative flex items-center justify-center border border-border bg-muted text-muted-foreground",
          className,
        )}
        style={{ width: size, height: size, flex: "none" }}
      >
        <svg
          aria-hidden="true"
          style={{ width: Math.round(size * 0.48), height: Math.round(size * 0.48) }}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
          <path d="M16 3.13a4 4 0 0 1 0 7.75" />
        </svg>
      </div>
    );
  }

  if (members.length === 1) {
    return (
      <BotAvatar
        color={firstMember.color}
        avatarSet={firstMember.avatarSet}
        identity={firstMember.botId ?? firstMember.name}
        size={size}
        status={firstMember.status}
        className={cn("rakazo-group-avatar", className)}
      />
    );
  }

  // Square tiles side by side with a small gap, never overlapping.
  const tile = Math.floor((size - TILE_GAP) / 2);
  const shown = members.slice(0, members.length > 4 ? 3 : 4);
  const more = members.length - shown.length;

  return (
    <div
      className={cn("rakazo-group-avatar flex flex-wrap content-center select-none", className)}
      style={{ width: size, height: size, flex: "none", gap: TILE_GAP }}
    >
      {shown.map((member, index) => (
        <BotAvatar
          key={member.botId ?? index}
          color={member.color}
          avatarSet={member.avatarSet}
          identity={member.botId ?? member.name}
          size={tile}
          status={member.status}
        />
      ))}
      {more > 0 ? (
        <div
          aria-hidden="true"
          // off-scale: count must fit the mini avatar tile
          className="flex items-center justify-center bg-secondary text-[10px] font-semibold text-secondary-foreground"
          style={{ width: tile, height: tile }}
        >
          {`+${more}`}
        </div>
      ) : null}
    </div>
  );
});
