-- INT-32: 관리자가 계정 초상을 지우거나 올리기를 막는다. 행이 있으면 그 계정은 초상을 올릴 수 없다.
CREATE TABLE "PortraitBlock" (
    "userId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PortraitBlock_pkey" PRIMARY KEY ("userId"),
    CONSTRAINT "PortraitBlock_reason_check" CHECK (char_length("reason") BETWEEN 1 AND 200)
);
ALTER TABLE "PortraitBlock" ADD CONSTRAINT "PortraitBlock_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
