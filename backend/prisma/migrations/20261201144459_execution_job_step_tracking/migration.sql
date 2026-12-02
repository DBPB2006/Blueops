-- AlterTable
ALTER TABLE "execution_jobs" ADD COLUMN     "current_step" TEXT,
ADD COLUMN     "error_message" TEXT,
ADD COLUMN     "failed_step" TEXT;
