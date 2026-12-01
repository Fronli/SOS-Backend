CREATE TABLE "conversation_table" (
	"id" serial PRIMARY KEY NOT NULL,
	"request_id" integer NOT NULL,
	"requester_id" integer NOT NULL,
	"helper_id" integer NOT NULL,
	"requester_last_read_at" timestamp with time zone,
	"helper_last_read_at" timestamp with time zone,
	"declined_at" timestamp with time zone,
	"last_message_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversation_unique_pair" UNIQUE("request_id","helper_id")
);
--> statement-breakpoint
CREATE TABLE "message_table" (
	"id" serial PRIMARY KEY NOT NULL,
	"conversation_id" integer NOT NULL,
	"sender_id" integer NOT NULL,
	"body" text,
	"file_key" varchar(512),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_content_present" CHECK ("message_table"."body" IS NOT NULL OR "message_table"."file_key" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "conversation_table" ADD CONSTRAINT "conversation_table_request_id_request_table_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."request_table"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_table" ADD CONSTRAINT "conversation_table_requester_id_user_table_id_fk" FOREIGN KEY ("requester_id") REFERENCES "public"."user_table"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_table" ADD CONSTRAINT "conversation_table_helper_id_user_table_id_fk" FOREIGN KEY ("helper_id") REFERENCES "public"."user_table"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_table" ADD CONSTRAINT "message_table_conversation_id_conversation_table_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversation_table"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_table" ADD CONSTRAINT "message_table_sender_id_user_table_id_fk" FOREIGN KEY ("sender_id") REFERENCES "public"."user_table"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conversation_requester_idx" ON "conversation_table" USING btree ("requester_id","last_message_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "conversation_helper_idx" ON "conversation_table" USING btree ("helper_id","last_message_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "message_conversation_idx" ON "message_table" USING btree ("conversation_id","id" DESC NULLS LAST);