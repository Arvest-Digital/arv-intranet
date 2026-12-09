ALTER TABLE "scheduling"."allocation_history" ADD COLUMN "joined_into" uuid;--> statement-breakpoint
ALTER TABLE "scheduling"."allocations" ADD COLUMN "split_root" uuid;