-- 월드 사건과 통일 뒤 이민족(INT-32). 이미 있는 월드는 eventState가 NULL이고 기능이 꺼진 채 그대로 돈다.
ALTER TABLE "World" ADD COLUMN "eventState" JSONB;
ALTER TABLE "World" ADD CONSTRAINT "World_eventState_check" CHECK (
    "eventState" IS NULL OR
    ("replayFormat" = 3 AND COALESCE(
        jsonb_typeof("eventState") = 'object' AND
        "eventState"->'version' = '1'::jsonb AND
        jsonb_typeof("eventState"->'config') = 'object' AND
        jsonb_typeof("eventState"->'leaders') = 'object', FALSE))
);

-- 장수 등장, 국가 등장, 이민족 소식을 천하 기록에 적는다. 앞선 종류는 그대로 둔다.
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
SELECT pg_temp.widen_check('"PublicNationEvent"', 'PublicNationEvent_kind_check', $check$"kind" = 'event'$check$);
DROP FUNCTION pg_temp.widen_check(REGCLASS, TEXT, TEXT);
