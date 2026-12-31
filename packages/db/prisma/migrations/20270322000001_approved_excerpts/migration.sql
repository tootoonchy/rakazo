-- Modified by Agental: pieces of a meeting its owner approved for Humanic to use.
CREATE TABLE "approved_excerpts" (
    "id" TEXT PRIMARY KEY,
    "spaceId" TEXT NOT NULL REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "meetingSessionId" TEXT NOT NULL REFERENCES "meeting_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "turn" INTEGER NOT NULL,
    "startMs" INTEGER NOT NULL,
    "speaker" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX "approved_excerpts_meetingSessionId_turn_key"
    ON "approved_excerpts"("meetingSessionId", "turn");
CREATE INDEX "approved_excerpts_spaceId_id_idx" ON "approved_excerpts"("spaceId", "id");
CREATE INDEX "approved_excerpts_userId_idx" ON "approved_excerpts"("userId");

ALTER TABLE "approved_excerpts" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "approved_excerpts_tenant" ON "approved_excerpts"
    USING ("spaceId" = current_setting('app.space_id', true) AND "userId" = current_setting('app.user_id', true));
CREATE POLICY "approved_excerpts_system" ON "approved_excerpts"
    USING ((SELECT app_rls_bypass()));
