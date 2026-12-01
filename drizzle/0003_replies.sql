CREATE TABLE "request_reply_table" (
	"id" serial PRIMARY KEY NOT NULL,
	"request_id" integer NOT NULL,
	"helper_id" integer NOT NULL,
	"message" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "request_reply_unique" UNIQUE("request_id","helper_id"),
	CONSTRAINT "request_reply_message_length" CHECK (char_length(btrim("request_reply_table"."message")) BETWEEN 1 AND 1000)
);
--> statement-breakpoint
ALTER TABLE "request_reply_table" ADD CONSTRAINT "request_reply_table_request_id_request_table_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."request_table"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_reply_table" ADD CONSTRAINT "request_reply_table_helper_id_user_table_id_fk" FOREIGN KEY ("helper_id") REFERENCES "public"."user_table"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "request_reply_request_idx" ON "request_reply_table" USING btree ("request_id","created_at" DESC NULLS LAST);