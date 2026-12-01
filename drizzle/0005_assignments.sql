CREATE TYPE "public"."assignment_status_enum" AS ENUM('PENDING_AGREEMENT', 'ON_PROGRESS', 'COMPLETION_REQUESTED', 'COMPLETED', 'CANCELLATION_REQUESTED', 'CANCELLED', 'DISPUTED');--> statement-breakpoint
CREATE TYPE "public"."dispute_status_enum" AS ENUM('OPEN', 'RESOLVED');--> statement-breakpoint
CREATE TYPE "public"."wallet_transaction_type_enum" AS ENUM('TOPUP', 'WITHDRAWAL', 'HOLD', 'RELEASE', 'REFUND', 'PAYOUT');--> statement-breakpoint
CREATE TABLE "agreement_table" (
	"id" serial PRIMARY KEY NOT NULL,
	"assignment_id" integer NOT NULL,
	"terms" jsonb NOT NULL,
	"requester_approved_at" timestamp with time zone,
	"helper_approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agreement_table_assignment_id_unique" UNIQUE("assignment_id")
);
--> statement-breakpoint
CREATE TABLE "assignment_table" (
	"id" serial PRIMARY KEY NOT NULL,
	"request_id" integer NOT NULL,
	"requester_id" integer NOT NULL,
	"helper_id" integer NOT NULL,
	"amount" integer NOT NULL,
	"status" "assignment_status_enum" DEFAULT 'PENDING_AGREEMENT' NOT NULL,
	"funded_at" timestamp with time zone,
	"completion_requested_at" timestamp with time zone,
	"completion_requested_by" integer,
	"completed_at" timestamp with time zone,
	"cancellation_requested_at" timestamp with time zone,
	"cancellation_requested_by" integer,
	"cancellation_reason" text,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assignment_request_helper_unique" UNIQUE("request_id","helper_id"),
	CONSTRAINT "assignment_amount_nonnegative" CHECK ("assignment_table"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "audit_log_table" (
	"id" serial PRIMARY KEY NOT NULL,
	"actor_id" integer,
	"action" varchar(80) NOT NULL,
	"entity_type" varchar(40) NOT NULL,
	"entity_id" integer NOT NULL,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dispute_table" (
	"id" serial PRIMARY KEY NOT NULL,
	"assignment_id" integer NOT NULL,
	"raised_by" integer NOT NULL,
	"reason" text NOT NULL,
	"evidence_keys" jsonb NOT NULL,
	"status" "dispute_status_enum" DEFAULT 'OPEN' NOT NULL,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notification_table" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"type" varchar(60) NOT NULL,
	"title" varchar(150) NOT NULL,
	"body" text NOT NULL,
	"data" jsonb,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "review_table" (
	"id" serial PRIMARY KEY NOT NULL,
	"assignment_id" integer NOT NULL,
	"requester_id" integer NOT NULL,
	"helper_id" integer NOT NULL,
	"rating" integer NOT NULL,
	"comment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "review_table_assignment_id_unique" UNIQUE("assignment_id"),
	CONSTRAINT "review_rating_range" CHECK ("review_table"."rating" BETWEEN 1 AND 5)
);
--> statement-breakpoint
CREATE TABLE "wallet_table" (
	"user_id" integer PRIMARY KEY NOT NULL,
	"balance" integer DEFAULT 0 NOT NULL,
	"held" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wallet_balance_nonnegative" CHECK ("wallet_table"."balance" >= 0),
	CONSTRAINT "wallet_held_nonnegative" CHECK ("wallet_table"."held" >= 0)
);
--> statement-breakpoint
CREATE TABLE "wallet_transaction_table" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"type" "wallet_transaction_type_enum" NOT NULL,
	"amount" integer NOT NULL,
	"balance_after" integer NOT NULL,
	"reference_type" varchar(40),
	"reference_id" integer,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wallet_transaction_amount_positive" CHECK ("wallet_transaction_table"."amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "agreement_table" ADD CONSTRAINT "agreement_table_assignment_id_assignment_table_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."assignment_table"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_table" ADD CONSTRAINT "assignment_table_request_id_request_table_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."request_table"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_table" ADD CONSTRAINT "assignment_table_requester_id_user_table_id_fk" FOREIGN KEY ("requester_id") REFERENCES "public"."user_table"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_table" ADD CONSTRAINT "assignment_table_helper_id_user_table_id_fk" FOREIGN KEY ("helper_id") REFERENCES "public"."user_table"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_table" ADD CONSTRAINT "assignment_table_completion_requested_by_user_table_id_fk" FOREIGN KEY ("completion_requested_by") REFERENCES "public"."user_table"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_table" ADD CONSTRAINT "assignment_table_cancellation_requested_by_user_table_id_fk" FOREIGN KEY ("cancellation_requested_by") REFERENCES "public"."user_table"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log_table" ADD CONSTRAINT "audit_log_table_actor_id_user_table_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user_table"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispute_table" ADD CONSTRAINT "dispute_table_assignment_id_assignment_table_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."assignment_table"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispute_table" ADD CONSTRAINT "dispute_table_raised_by_user_table_id_fk" FOREIGN KEY ("raised_by") REFERENCES "public"."user_table"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_table" ADD CONSTRAINT "notification_table_user_id_user_table_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user_table"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_table" ADD CONSTRAINT "review_table_assignment_id_assignment_table_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."assignment_table"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_table" ADD CONSTRAINT "review_table_requester_id_user_table_id_fk" FOREIGN KEY ("requester_id") REFERENCES "public"."user_table"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_table" ADD CONSTRAINT "review_table_helper_id_user_table_id_fk" FOREIGN KEY ("helper_id") REFERENCES "public"."user_table"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_table" ADD CONSTRAINT "wallet_table_user_id_user_table_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user_table"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_transaction_table" ADD CONSTRAINT "wallet_transaction_table_user_id_user_table_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user_table"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assignment_requester_idx" ON "assignment_table" USING btree ("requester_id","status");--> statement-breakpoint
CREATE INDEX "assignment_helper_idx" ON "assignment_table" USING btree ("helper_id","status");--> statement-breakpoint
CREATE INDEX "audit_log_entity_idx" ON "audit_log_table" USING btree ("entity_type","entity_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "audit_log_actor_idx" ON "audit_log_table" USING btree ("actor_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "dispute_assignment_idx" ON "dispute_table" USING btree ("assignment_id");--> statement-breakpoint
CREATE INDEX "dispute_status_idx" ON "dispute_table" USING btree ("status","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "notification_user_idx" ON "notification_table" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "review_helper_idx" ON "review_table" USING btree ("helper_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "wallet_transaction_user_idx" ON "wallet_transaction_table" USING btree ("user_id","created_at" DESC NULLS LAST);