-- INT-32: 국가 게시판의 글과 댓글에 그림을 한 장씩 붙인다. 서버가 다시 읽어 확인한 PNG만 넣는다.
CREATE TABLE "NationBoardImage" (
    "id" TEXT NOT NULL,
    "postId" TEXT,
    "replyId" TEXT,
    "userId" TEXT,
    "png" BYTEA NOT NULL,
    CONSTRAINT "NationBoardImage_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "NationBoardImage_owner_check" CHECK (num_nonnulls("postId", "replyId") = 1),
    CONSTRAINT "NationBoardImage_png_check" CHECK (octet_length("png") BETWEEN 45 AND 700000)
);
CREATE UNIQUE INDEX "NationBoardImage_postId_key" ON "NationBoardImage"("postId");
CREATE UNIQUE INDEX "NationBoardImage_replyId_key" ON "NationBoardImage"("replyId");
CREATE INDEX "NationBoardImage_userId_idx" ON "NationBoardImage"("userId");
ALTER TABLE "NationBoardImage" ADD CONSTRAINT "NationBoardImage_postId_fkey"
    FOREIGN KEY ("postId") REFERENCES "NationBoardPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "NationBoardImage" ADD CONSTRAINT "NationBoardImage_replyId_fkey"
    FOREIGN KEY ("replyId") REFERENCES "NationBoardReply"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "NationBoardImage" ADD CONSTRAINT "NationBoardImage_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
