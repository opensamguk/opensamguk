-- INT-32: 서신을 보낸 계정이다. 장수를 넘겨받은 사람이 앞 주인의 서신을 지우지 못한다.
-- 전에 보낸 서신은 누가 보냈는지 알 수 없어 비워 둔다. 지울 수 있는 시간이 5분뿐이라 곧 지난다.
ALTER TABLE "Message" ADD COLUMN "senderUserId" TEXT;

-- 끝난 월드에서 바로 적은 표의 요청 번호다. 응답을 잃은 화면이 이 번호로 결과를 찾는다.
ALTER TABLE "SurveyBallot" ADD COLUMN "requestId" TEXT;
CREATE UNIQUE INDEX "SurveyBallot_userId_requestId_key" ON "SurveyBallot"("userId", "requestId");

-- 대소문자만 다른 별명은 같은 별명이다. 이미 겹친 별명은 먼저 만든 계정만 남기고 다시 정하게 한다.
UPDATE "User" u SET "nickname" = NULL
WHERE EXISTS (
    SELECT 1 FROM "User" other
    WHERE lower(other."nickname") = lower(u."nickname")
      AND (other."createdAt", other."id") < (u."createdAt", u."id")
);
DROP INDEX "User_nickname_key";
CREATE UNIQUE INDEX "User_nickname_key" ON "User"(lower("nickname"));

-- 주인 이름은 확인한 계정의 유산 내역에만 남긴다. 장수의 기록은 장수를 넘겨받은 사람도 읽는다.
UPDATE "GeneralLog" SET "text" = '다른 장수의 주인을 확인했습니다.'
WHERE "commandKey" = 'affair.checkOwner' AND "text" LIKE '%의 주인은 %입니다.';
