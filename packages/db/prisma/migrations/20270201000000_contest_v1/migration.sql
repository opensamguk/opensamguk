-- 토너먼트, 베팅, 자원 경매(INT-32). 이미 있는 월드는 contestState가 NULL이고 기능이 꺼진 채 그대로 돈다.
ALTER TABLE "World" ADD COLUMN "contestState" JSONB;
ALTER TABLE "World" ADD CONSTRAINT "World_contestState_check" CHECK (
    "contestState" IS NULL OR
    ("replayFormat" = 3 AND COALESCE(
        jsonb_typeof("contestState") = 'object' AND
        "contestState"->'version' = '1'::jsonb AND
        jsonb_typeof("contestState"->'tournament') = 'object' AND
        jsonb_typeof("contestState"->'nationBetting') = 'object' AND
        jsonb_typeof("contestState"->'auction') = 'object', FALSE))
);

CREATE TABLE "ContestRecord" (
    "id" SERIAL NOT NULL,
    "worldId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "tick" INTEGER NOT NULL,
    "sequence" INTEGER NOT NULL,
    "data" JSONB NOT NULL,

    CONSTRAINT "ContestRecord_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ContestRecord_kind_check" CHECK ("kind" IN ('tournament', 'betting', 'auction')),
    CONSTRAINT "ContestRecord_number_check" CHECK ("number" > 0 AND "tick" >= 0 AND "sequence" > 0)
);
CREATE UNIQUE INDEX "ContestRecord_worldId_kind_number_key" ON "ContestRecord"("worldId", "kind", "number");
CREATE INDEX "ContestRecord_worldId_kind_id_idx" ON "ContestRecord"("worldId", "kind", "id");
ALTER TABLE "ContestRecord" ADD CONSTRAINT "ContestRecord_worldId_fkey"
    FOREIGN KEY ("worldId") REFERENCES "World"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "TournamentStanding" (
    "worldId" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "generalId" INTEGER NOT NULL,
    "games" INTEGER NOT NULL DEFAULT 0,
    "win" INTEGER NOT NULL DEFAULT 0,
    "draw" INTEGER NOT NULL DEFAULT 0,
    "lose" INTEGER NOT NULL DEFAULT 0,
    -- 점수는 질 때 줄어 0보다 작을 수 있다.
    "score" INTEGER NOT NULL DEFAULT 0,
    "prizes" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "TournamentStanding_pkey" PRIMARY KEY ("worldId", "event", "generalId"),
    CONSTRAINT "TournamentStanding_event_check" CHECK ("event" IN ('total', 'leadership', 'strength', 'intel')),
    CONSTRAINT "TournamentStanding_counts_check" CHECK (
        "win" >= 0 AND "draw" >= 0 AND "lose" >= 0 AND "prizes" >= 0 AND "games" = "win" + "draw" + "lose")
);
CREATE INDEX "TournamentStanding_worldId_event_score_idx" ON "TournamentStanding"("worldId", "event", "score");
ALTER TABLE "TournamentStanding" ADD CONSTRAINT "TournamentStanding_worldId_fkey"
    FOREIGN KEY ("worldId") REFERENCES "World"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 국가 베팅과 토너먼트 상을 유산 원장에, 대회 소식을 천하 기록에 적는다.
-- 앞선 migration이 정한 종류와 범위는 그대로 두고 새 종류만 더한다.
CREATE FUNCTION pg_temp.widen_check(target REGCLASS, name TEXT, extra TEXT) RETURNS VOID AS $$
DECLARE
    before_check TEXT;
BEGIN
    SELECT pg_get_expr(conbin, conrelid) INTO STRICT before_check
    FROM pg_constraint WHERE conrelid = target AND conname = name;
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', target, name);
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I CHECK ((%s) OR %s)', target, name, before_check, extra);
END;
$$ LANGUAGE plpgsql;
SELECT pg_temp.widen_check('"HeritageEntry"', 'HeritageEntry_delta_check',
    $check$("kind" = 'BET_STAKE' AND "delta" < 0) OR
        ("kind" IN ('BET_PAYOUT', 'BET_REFUND', 'TOURNAMENT') AND "delta" > 0)$check$);
-- disaster와 boom은 월 정산이 이미 쓰지만 표의 검사에 빠져 있어, 재해가 난 달의 정산이 실패한다. 함께 넣는다.
SELECT pg_temp.widen_check('"PublicNationEvent"', 'PublicNationEvent_kind_check',
    $check$"kind" IN ('disaster', 'boom', 'tournament', 'betting', 'auction')$check$);
DROP FUNCTION pg_temp.widen_check(REGCLASS, TEXT, TEXT);
