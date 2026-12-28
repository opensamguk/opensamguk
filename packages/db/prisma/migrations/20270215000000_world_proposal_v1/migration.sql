-- INT-32: 사용자가 새 월드를 신청하고 다른 사용자가 추천한다. 관리자가 받아들이면 월드 생성 요청으로 이어진다.
CREATE TYPE "WorldProposalStatus" AS ENUM ('PENDING', 'RESERVED', 'REJECTED', 'WITHDRAWN', 'EXPIRED');
CREATE TABLE "WorldProposal" (
    "id" TEXT NOT NULL,
    "requestedBy" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "scenarioTitle" TEXT NOT NULL,
    "input" JSONB NOT NULL,
    "status" "WorldProposalStatus" NOT NULL DEFAULT 'PENDING',
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMPTZ(3),
    "decidedBy" TEXT,
    "reason" TEXT,
    "createRequestId" TEXT,
    CONSTRAINT "WorldProposal_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "WorldProposal_reserved_check" CHECK (("status" = 'RESERVED') = ("createRequestId" IS NOT NULL))
);
CREATE UNIQUE INDEX "WorldProposal_createRequestId_key" ON "WorldProposal"("createRequestId");
CREATE INDEX "WorldProposal_status_createdAt_id_idx" ON "WorldProposal"("status", "createdAt", "id");
-- 한 사람이 기다리는 신청은 하나뿐이다.
CREATE UNIQUE INDEX "WorldProposal_pending_key" ON "WorldProposal"("requestedBy") WHERE "status" = 'PENDING';
CREATE TABLE "WorldProposalEndorsement" (
    "proposalId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    CONSTRAINT "WorldProposalEndorsement_pkey" PRIMARY KEY ("proposalId", "userId")
);
CREATE INDEX "WorldProposalEndorsement_userId_idx" ON "WorldProposalEndorsement"("userId");
CREATE TABLE "WorldProposalPolicy" (
    "id" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "lifetimeDays" INTEGER NOT NULL DEFAULT 7,
    "endorsementThreshold" INTEGER,
    "updatedBy" TEXT,
    CONSTRAINT "WorldProposalPolicy_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "WorldProposalPolicy_range_check" CHECK (
        "id" = 'default' AND "lifetimeDays" BETWEEN 1 AND 365
        AND ("endorsementThreshold" IS NULL OR "endorsementThreshold" BETWEEN 1 AND 10000)
    )
);
INSERT INTO "WorldProposalPolicy" ("id") VALUES ('default');
ALTER TABLE "WorldProposal" ADD CONSTRAINT "WorldProposal_requestedBy_fkey"
    FOREIGN KEY ("requestedBy") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorldProposal" ADD CONSTRAINT "WorldProposal_createRequestId_fkey"
    FOREIGN KEY ("createRequestId") REFERENCES "WorldCreateRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorldProposalEndorsement" ADD CONSTRAINT "WorldProposalEndorsement_proposalId_fkey"
    FOREIGN KEY ("proposalId") REFERENCES "WorldProposal"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorldProposalEndorsement" ADD CONSTRAINT "WorldProposalEndorsement_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
