CREATE TABLE "scheduling"."time_entries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"allocation_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"starts_on" date NOT NULL,
	"starts_at_minute" integer NOT NULL,
	"ends_on" date,
	"ends_at_minute" integer,
	"version" integer NOT NULL,
	"last_changed_by" uuid NOT NULL,
	"last_changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "scheduling"."time_entries" ADD CONSTRAINT "time_entries_allocation_id_allocations_id_fk" FOREIGN KEY ("allocation_id") REFERENCES "scheduling"."allocations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_time_entries_allocation_id" ON "scheduling"."time_entries" USING btree ("allocation_id");--> statement-breakpoint
CREATE INDEX "idx_time_entries_employee_id" ON "scheduling"."time_entries" USING btree ("employee_id");