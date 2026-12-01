CREATE TYPE "public"."payment_status_enum" AS ENUM('PENDING', 'PAID', 'EXPIRED', 'FAILED');--> statement-breakpoint
CREATE TYPE "public"."withdrawal_status_enum" AS ENUM('PENDING', 'PROCESSED', 'FAILED');--> statement-breakpoint
CREATE TABLE "bank_account_table" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"bank_code" varchar(30) NOT NULL,
	"account_holder_name" varchar(255) NOT NULL,
	"account_number_masked" varchar(40) NOT NULL,
	"provider_token" varchar(255),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payment_attempt_table" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"provider" varchar(30) DEFAULT 'midtrans' NOT NULL,
	"provider_order_id" varchar(64) NOT NULL,
	"amount" integer NOT NULL,
	"payment_method" varchar(20) DEFAULT 'qris' NOT NULL,
	"status" "payment_status_enum" DEFAULT 'PENDING' NOT NULL,
	"qr_string" text,
	"qr_url" text,
	"provider_transaction_id" varchar(100),
	"provider_status" varchar(40),
	"expires_at" timestamp with time zone,
	"paid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_attempt_table_provider_order_id_unique" UNIQUE("provider_order_id"),
	CONSTRAINT "payment_attempt_amount_positive" CHECK ("payment_attempt_table"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "withdrawal_table" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"bank_account_id" integer NOT NULL,
	"amount" integer NOT NULL,
	"status" "withdrawal_status_enum" DEFAULT 'PENDING' NOT NULL,
	"processed_at" timestamp with time zone,
	"failure_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "withdrawal_min_amount" CHECK ("withdrawal_table"."amount" >= 10000)
);
--> statement-breakpoint
ALTER TABLE "bank_account_table" ADD CONSTRAINT "bank_account_table_user_id_user_table_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user_table"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_attempt_table" ADD CONSTRAINT "payment_attempt_table_user_id_user_table_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user_table"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "withdrawal_table" ADD CONSTRAINT "withdrawal_table_user_id_user_table_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user_table"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "withdrawal_table" ADD CONSTRAINT "withdrawal_table_bank_account_id_bank_account_table_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_account_table"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bank_account_user_idx" ON "bank_account_table" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "payment_attempt_user_idx" ON "payment_attempt_table" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "payment_attempt_status_idx" ON "payment_attempt_table" USING btree ("status");--> statement-breakpoint
CREATE INDEX "withdrawal_user_idx" ON "withdrawal_table" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "withdrawal_status_idx" ON "withdrawal_table" USING btree ("status");