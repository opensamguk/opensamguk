-- 장수 신상과 설문(INT-32). 무작위 유니크와 주인 확인에 쓴 포인트를 유산 원장에 적는다.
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
    $check$("kind" IN ('UNIQUE_BUY', 'OWNER_CHECK') AND "delta" < 0) OR ("kind" = 'UNIQUE_REFUND' AND "delta" > 0)$check$);
DROP FUNCTION pg_temp.widen_check(REGCLASS, TEXT, TEXT);

-- 다른 사람에게 보이는 계정 별명이다. 정하지 않은 계정은 NULL이다.
ALTER TABLE "User" ADD COLUMN "nickname" TEXT;
CREATE UNIQUE INDEX "User_nickname_key" ON "User"("nickname");
ALTER TABLE "User" ADD CONSTRAINT "User_nickname_check"
    CHECK ("nickname" IS NULL OR char_length("nickname") BETWEEN 2 AND 12);

CREATE TABLE "Survey" (
    "id" SERIAL PRIMARY KEY,
    "worldId" TEXT NOT NULL REFERENCES "World"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "title" VARCHAR(200) NOT NULL,
    "body" VARCHAR(5000) NOT NULL,
    "options" JSONB NOT NULL,
    "multiple" INTEGER NOT NULL,
    "reveal" TEXT NOT NULL,
    "endsAt" TIMESTAMPTZ(3),
    "closedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Survey_check" CHECK (
        COALESCE(jsonb_typeof("options") = 'array', FALSE) AND "multiple" >= 0
        AND "reveal" IN ('after_vote', 'after_end')
    )
);
CREATE INDEX "Survey_worldId_id_idx" ON "Survey"("worldId", "id");

CREATE TABLE "SurveyBallot" (
    "surveyId" INTEGER NOT NULL REFERENCES "Survey"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "generalId" INTEGER NOT NULL,
    "userId" TEXT NOT NULL,
    "choices" JSONB NOT NULL,
    -- 통일 뒤의 표에는 보상이 없다.
    "rewarded" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("surveyId", "generalId")
);

CREATE TABLE "SurveyComment" (
    "id" SERIAL PRIMARY KEY,
    "surveyId" INTEGER NOT NULL REFERENCES "Survey"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "generalId" INTEGER NOT NULL,
    "authorName" TEXT NOT NULL,
    "nationName" TEXT,
    "text" VARCHAR(200) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "SurveyComment_surveyId_id_idx" ON "SurveyComment"("surveyId", "id");
