-- 유니크 경매(INT-32). 입찰한 포인트와 돌려준 포인트를 유산 원장에, 끝난 경매를 겨루기 기록에 적는다.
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
    $check$("kind" = 'AUCTION_BID' AND "delta" < 0) OR ("kind" = 'AUCTION_REFUND' AND "delta" > 0)$check$);
SELECT pg_temp.widen_check('"ContestRecord"', 'ContestRecord_kind_check', $check$"kind" = 'unique'$check$);
DROP FUNCTION pg_temp.widen_check(REGCLASS, TEXT, TEXT);

-- 이미 있는 월드에는 열린 유니크 경매가 없다.
UPDATE "World" SET "contestState" = jsonb_set("contestState", '{auction,unique}', '[]'::jsonb)
WHERE "contestState" IS NOT NULL AND NOT ("contestState"->'auction' ? 'unique');
