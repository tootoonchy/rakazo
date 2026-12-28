// Modified by Agental: moved out of CreditChoice.tsx, so the credits plan's card can use it too.
import { Card, CardContent, CardFooter, CardHeader, SectionHeading } from "@rakazo/ui-web";
import { Check } from "lucide-react";
import type { ReactNode } from "react";
import { InfoTooltip } from "../InfoTooltip";

/** A checked line on a plan, with more about it behind an info button when it needs it. */
export type PlanFeature = string | { text: string; info: { label: string; text: string } };

/** One plan to choose: its name, price, what it includes and the button that picks it. */
export function PlanCard({
  title,
  titleAction,
  price,
  detail,
  features,
  action,
  highlighted = false,
}: {
  title: ReactNode;
  /** Beside the title, in a row as tall as a segmented toggle so cards side by side line up. */
  titleAction?: ReactNode;
  price: ReactNode;
  detail?: ReactNode;
  features: PlanFeature[];
  action: ReactNode;
  highlighted?: boolean;
}) {
  return (
    <Card className={highlighted ? "ring-2 ring-primary" : undefined}>
      <CardHeader className="flex min-h-9 flex-wrap items-center justify-between gap-3">
        <SectionHeading as="h2" variant="heading">
          {title}
        </SectionHeading>
        {titleAction}
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-4">
        {price}
        {detail ? <p className="text-body text-muted-foreground">{detail}</p> : null}
        <ul className="space-y-3 text-body">
          {features.map((feature) => {
            const text = typeof feature === "string" ? feature : feature.text;
            return (
              <li key={text} className="flex gap-2">
                <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <span>{text}</span>
                {typeof feature === "string" ? null : (
                  <InfoTooltip label={feature.info.label}>{feature.info.text}</InfoTooltip>
                )}
              </li>
            );
          })}
        </ul>
      </CardContent>
      <CardFooter className="border-t-0 bg-transparent">{action}</CardFooter>
    </Card>
  );
}
