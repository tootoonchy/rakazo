// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { cn } from "./lib/utils.js";

/** A white-label's mark beside its name, as on the brand's own site: an ink square or a red dot. */
export function BrandMark({
  name,
  mark = "square",
  className,
}: {
  name: string;
  mark?: "square" | "dot";
  className?: string;
}) {
  return (
    <div className={cn("flex items-center gap-2 text-foreground", className)}>
      <span
        aria-hidden="true"
        className={mark === "dot" ? "brand-dot block size-3" : "block size-2.5 bg-primary"}
      />
      <span className="text-heading3 leading-none font-semibold">{name}</span>
    </div>
  );
}
