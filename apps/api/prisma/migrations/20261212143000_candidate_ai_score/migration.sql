-- AlterTable
ALTER TABLE "candidates" ADD COLUMN "ai_score" INTEGER,
ADD COLUMN "ai_summary" TEXT,
ADD COLUMN "ai_reasoning" TEXT,
ADD COLUMN "ai_scored_at" TIMESTAMP(3);
