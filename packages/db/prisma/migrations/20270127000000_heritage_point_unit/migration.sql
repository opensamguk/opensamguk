-- 유산 포인트를 devsam 단위로 맞춘다. 능력치 1점이 1포인트에서 1,000포인트로 바뀐다.
-- 옛 단위로 쌓인 잔액과 원장만 1,000배 한다. 출생 조건, 특기, 턴 시간, 능력치 초기화 기록은 처음부터 새 단위로 적었다.
ALTER TABLE "HeritageEntry" DROP CONSTRAINT "HeritageEntry_delta_check";
ALTER TABLE "HeritageEntry" DISABLE TRIGGER "HeritageEntry_immutable";

UPDATE "HeritageAccount" SET "balance" = "balance" * 1000;
UPDATE "HeritageEntry"
SET
    "delta" = "delta" * 1000,
    "detail" = CASE
        WHEN "kind" = 'SEASON_CREDIT' THEN "detail"
            || CASE WHEN jsonb_typeof("detail"->'activityPoints') = 'number'
                THEN jsonb_build_object('activityPoints', ("detail"->>'activityPoints')::int * 1000) ELSE '{}'::jsonb END
            || CASE WHEN jsonb_typeof("detail"->'winPoints') = 'number'
                THEN jsonb_build_object('winPoints', ("detail"->>'winPoints')::int * 1000) ELSE '{}'::jsonb END
        WHEN "kind" = 'CREATION_SPEND' THEN "detail" || jsonb_build_object('version', 2, 'cost', "delta" * -1000)
        ELSE "detail"
    END
WHERE "kind" IN ('SEASON_CREDIT', 'CREATION_SPEND', 'CREATION_REFUND', 'FORFEIT');

ALTER TABLE "HeritageEntry" ENABLE TRIGGER "HeritageEntry_immutable";
ALTER TABLE "HeritageEntry" ADD CONSTRAINT "HeritageEntry_delta_check" CHECK (
    ("kind" = 'SEASON_CREDIT' AND "delta" BETWEEN 1000 AND 5000) OR
    ("kind" = 'CREATION_SPEND' AND "delta" BETWEEN -15500 AND -1000 AND ("detail"->'version' = '2'::jsonb) IS TRUE) OR
    ("kind" = 'CREATION_REFUND' AND "delta" BETWEEN 1000 AND 15500) OR
    ("kind" = 'BENEFIT_SPEND' AND (
        ("detail" ? 'benefit' AND "delta" BETWEEN -3000 AND -200) OR
        ("detail" ? 'stats' AND "delta" = -1000) OR
        (("detail" ? 'heritageSpecialty' OR "detail" ? 'heritageTurnTime') AND "delta" BETWEEN -2147483647 AND -1000)
    )) OR
    ("kind" = 'SPECIALTY_REFUND' AND "delta" = 4000) OR
    ("kind" = 'FORFEIT' AND "delta" < 0)
);
