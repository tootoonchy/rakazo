import { cn } from "@rakazo/ui-web";
import type { ReactNode } from "react";

export function ChatBubble({
  speaker,
  children,
  className,
  quoteMessageId,
  tint,
}: {
  speaker: "user" | "bot";
  children: ReactNode;
  className?: string;
  quoteMessageId?: string;
  /** The bubble color of someone else in a shared chat. */
  tint?: string;
}) {
  return (
    <div
      data-testid={speaker === "user" ? "message-user-bubble" : "message-bot-bubble"}
      data-quote-message-id={quoteMessageId}
      dir="auto"
      className={cn(
        "max-w-full text-body-lg",
        speaker === "user" && "whitespace-pre-wrap wrap-anywhere",
        speaker === "bot" || tint
          ? cn("text-foreground", tint && "px-4 py-2.5")
          : "bg-chat-user px-4 py-2.5 text-chat-user-foreground",
        className,
      )}
      style={tint ? { backgroundColor: tint } : undefined}
    >
      {children}
    </div>
  );
}
