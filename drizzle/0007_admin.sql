CREATE TYPE "public"."dispute_decision_enum" AS ENUM('FULL_REFUND', 'PARTIAL_REFUND', 'RELEASE');--> statement-breakpoint
CREATE TYPE "public"."report_status_enum" AS ENUM('OPEN', 'RESOLVED', 'DISMISSED');--> statement-breakpoint
CREATE TYPE "public"."report_target_enum" AS ENUM('REQUEST', 'USER');--> statement-breakpoint
CREATE TYPE "public"."verification_status_enum" AS ENUM('PENDING', 'APPROVED', 'REJECTED');--> statement-breakpoint
CREATE TABLE "report_table" (
	"id" serial PRIMARY KEY NOT NULL,
	"reporter_id" integer NOT NULL,
	"target_type" "report_target_enum" NOT NULL,
	"target_id" integer NOT NULL,
	"reason" text NOT NULL,
	"status" "report_status_enum" DEFAULT 'OPEN' NOT NULL,
	"claimed_by" integer,
	"claimed_at" timestamp with time zone,
	"resolution_action" varchar(40),
	"resolution_reason" text,
	"resolved_by" integer,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "student_verification_table" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"student_number" varchar(40) NOT NULL,
	"document_key" varchar(512) NOT NULL,
	"status" "verification_status_enum" DEFAULT 'PENDING' NOT NULL,
	"claimed_by" integer,
	"claimed_at" timestamp with time zone,
	"note" text,
	"reviewed_by" integer,
	"reviewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "dispute_table" ADD COLUMN "claimed_by" integer;--> statement-breakpoint
ALTER TABLE "dispute_table" ADD COLUMN "claimed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "dispute_table" ADD COLUMN "evidence_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "dispute_table" ADD COLUMN "evidence_request_note" text;--> statement-breakpoint
ALTER TABLE "dispute_table" ADD COLUMN "decision" "dispute_decision_enum";--> statement-breakpoint
ALTER TABLE "dispute_table" ADD COLUMN "refund_amount" integer;--> statement-breakpoint
ALTER TABLE "dispute_table" ADD COLUMN "decision_basis" text;--> statement-breakpoint
ALTER TABLE "dispute_table" ADD COLUMN "resolved_by" integer;--> statement-breakpoint
ALTER TABLE "user_table" ADD COLUMN "suspended_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user_table" ADD COLUMN "suspension_reason" text;--> statement-breakpoint
ALTER TABLE "report_table" ADD CONSTRAINT "report_table_reporter_id_user_table_id_fk" FOREIGN KEY ("reporter_id") REFERENCES "public"."user_table"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_table" ADD CONSTRAINT "report_table_claimed_by_user_table_id_fk" FOREIGN KEY ("claimed_by") REFERENCES "public"."user_table"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_table" ADD CONSTRAINT "report_table_resolved_by_user_table_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."user_table"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_verification_table" ADD CONSTRAINT "student_verification_table_user_id_user_table_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user_table"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_verification_table" ADD CONSTRAINT "student_verification_table_claimed_by_user_table_id_fk" FOREIGN KEY ("claimed_by") REFERENCES "public"."user_table"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_verification_table" ADD CONSTRAINT "student_verification_table_reviewed_by_user_table_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."user_table"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "report_status_idx" ON "report_table" USING btree ("status","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "report_target_idx" ON "report_table" USING btree ("target_type","target_id");--> statement-breakpoint
CREATE INDEX "student_verification_status_idx" ON "student_verification_table" USING btree ("status","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "student_verification_user_idx" ON "student_verification_table" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "dispute_table" ADD CONSTRAINT "dispute_table_claimed_by_user_table_id_fk" FOREIGN KEY ("claimed_by") REFERENCES "public"."user_table"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispute_table" ADD CONSTRAINT "dispute_table_resolved_by_user_table_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."user_table"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispute_table" ADD CONSTRAINT "dispute_refund_nonnegative" CHECK ("dispute_table"."refund_amount" IS NULL OR "dispute_table"."refund_amount" >= 0);