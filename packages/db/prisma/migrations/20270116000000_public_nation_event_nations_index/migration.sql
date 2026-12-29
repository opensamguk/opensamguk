-- INT-32: 국가별 기록 조회는 main의 nations 열을 함께 쓴다. 같은 뜻의 번호 열을 따로 두지 않는다.
CREATE INDEX "PublicNationEvent_nations_idx" ON "PublicNationEvent" USING GIN ("nations" jsonb_path_ops);
