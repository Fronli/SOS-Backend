CREATE TYPE "public"."account_status_enum" AS ENUM('ACTIVE', 'SUSPENDED');--> statement-breakpoint
CREATE TYPE "public"."request_status_enum" AS ENUM('OPEN', 'ON_PROGRESS', 'COMPLETED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."user_role_enum" AS ENUM('USER', 'ADMIN');--> statement-breakpoint
CREATE TABLE "password_reset_otp_table" (
	"user_id" integer PRIMARY KEY NOT NULL,
	"otp_hash" varchar(255) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_sent_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "refresh_token_table" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refresh_token_table_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "user_interest_table" (
	"user_id" integer NOT NULL,
	"subject_id" integer NOT NULL,
	CONSTRAINT "user_interest_table_user_id_subject_id_pk" PRIMARY KEY("user_id","subject_id")
);
--> statement-breakpoint
CREATE TABLE "user_skill_table" (
	"user_id" integer NOT NULL,
	"name" varchar(80) NOT NULL,
	CONSTRAINT "user_skill_table_user_id_name_pk" PRIMARY KEY("user_id","name")
);
--> statement-breakpoint
DROP INDEX "request_feed_idx";--> statement-breakpoint
ALTER TABLE "request_table" ADD COLUMN "status" "request_status_enum" DEFAULT 'OPEN' NOT NULL;--> statement-breakpoint
ALTER TABLE "request_table" ADD COLUMN "hidden_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user_table" ADD COLUMN "role" "user_role_enum" DEFAULT 'USER' NOT NULL;--> statement-breakpoint
ALTER TABLE "user_table" ADD COLUMN "status" "account_status_enum" DEFAULT 'ACTIVE' NOT NULL;--> statement-breakpoint
ALTER TABLE "password_reset_otp_table" ADD CONSTRAINT "password_reset_otp_table_user_id_user_table_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user_table"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refresh_token_table" ADD CONSTRAINT "refresh_token_table_user_id_user_table_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user_table"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_interest_table" ADD CONSTRAINT "user_interest_table_user_id_user_table_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user_table"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_interest_table" ADD CONSTRAINT "user_interest_table_subject_id_tag_table_id_fk" FOREIGN KEY ("subject_id") REFERENCES "public"."tag_table"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_skill_table" ADD CONSTRAINT "user_skill_table_user_id_user_table_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user_table"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "refresh_token_user_idx" ON "refresh_token_table" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "user_interest_subject_idx" ON "user_interest_table" USING btree ("subject_id");--> statement-breakpoint
CREATE INDEX "request_feed_idx" ON "request_table" USING btree ("created_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "request_table"."deleted_at" IS NULL AND "request_table"."hidden_at" IS NULL;