ALTER TABLE "scheduling"."allocations" ADD COLUMN "anchor_on" date;--> statement-breakpoint
ALTER TABLE "scheduling"."allocations" ADD COLUMN "anchor_at_minute" integer;--> statement-breakpoint
ALTER TABLE "scheduling"."allocations" ADD COLUMN "follows" boolean;