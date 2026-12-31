// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { Trans, useLingui } from "@lingui/react/macro";
import type { ApprovedExcerpt, MeetingTurn } from "@rakazo/contracts";
import { MAX_EXCERPT_LENGTH } from "@rakazo/contracts";
import { Button, Textarea } from "@rakazo/ui-web";
import { useState } from "react";
import { ErrorNotice } from "../../../components/ErrorNotice";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { errorDetails } from "../../../lib/query/user-error";

/** Under one turn of a transcript: let Humanic use these words, or take them back. */
export function ApprovedExcerptAction({
  meetingId,
  index,
  turn,
  approved,
}: {
  meetingId: string;
  index: number;
  turn: MeetingTurn;
  approved?: ApprovedExcerpt;
}) {
  const { t } = useLingui();
  const [draft, setDraft] = useState<string>();
  const queries = useSpaceQueries();
  const stale = [queries.approvedExcerpts.list.queryOptions({ input: { meetingId } }).queryKey];
  const approve = useSave({
    save: (text: string, rpc) => rpc.approvedExcerpts.approve({ meetingId, turn: index, text }),
    stale,
    onSaved: () => setDraft(undefined),
  });
  const withdraw = useSave({
    save: (id: string, rpc) => rpc.approvedExcerpts.withdraw({ id }),
    stale,
  });
  const error = approve.error ?? withdraw.error;
  const text = draft?.trim() ?? "";
  const exact = turn.text.includes(text);
  const notice = error ? (
    <ErrorNotice error={errorDetails(error, t`Could not save your choice`)} />
  ) : null;
  const hint = `excerpt-hint-${index}`;

  return (
    <div className="mt-2 flex flex-col gap-2">
      {draft !== undefined ? (
        <>
          <Textarea
            aria-label={t`Words Humanic may use`}
            aria-describedby={hint}
            value={draft}
            rows={4}
            maxLength={MAX_EXCERPT_LENGTH}
            disabled={approve.pending}
            onChange={(event) => {
              approve.reset();
              setDraft(event.target.value);
            }}
          />
          <p id={hint} role="status" className="text-body-sm text-muted-foreground">
            {exact ? (
              <Trans>Cut anything private from the start or the end.</Trans>
            ) : (
              <Trans>These must be the exact words from the transcript, without gaps.</Trans>
            )}
          </p>
          {notice}
          <div className="flex gap-2">
            <Button
              type="button"
              disabled={!text || !exact || approve.pending}
              onClick={() => approve.run(text)}
            >
              <Trans>Approve</Trans>
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={approve.pending}
              onClick={() => {
                approve.reset();
                setDraft(undefined);
              }}
            >
              <Trans>Cancel</Trans>
            </Button>
          </div>
        </>
      ) : approved ? (
        <div className="flex flex-col items-start gap-1 border-s-2 border-foreground ps-3">
          <p className="text-body-sm font-medium">
            <Trans>Approved for Humanic</Trans>
          </p>
          {approved.text === turn.text ? null : (
            <p className="whitespace-pre-wrap break-words text-body-sm" dir="auto">
              {approved.text}
            </p>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-ms-2.5 text-muted-foreground"
            disabled={withdraw.pending}
            onClick={() => withdraw.run(approved.id)}
          >
            <Trans>Withdraw</Trans>
          </Button>
          {notice}
        </div>
      ) : (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="-ms-2.5 self-start text-muted-foreground"
          onClick={() => setDraft(turn.text.slice(0, MAX_EXCERPT_LENGTH))}
        >
          <Trans>Let Humanic use this</Trans>
        </Button>
      )}
    </div>
  );
}
