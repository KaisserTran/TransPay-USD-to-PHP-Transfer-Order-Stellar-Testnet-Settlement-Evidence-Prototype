CREATE TYPE "public"."payout_status" AS ENUM('created', 'dispatched', 'paid', 'failed', 'returned');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('sender', 'operator');--> statement-breakpoint
CREATE TABLE "payout_instructions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"settlement_id" uuid NOT NULL,
	"reference_id" text NOT NULL,
	"php_amount" numeric(20, 2) NOT NULL,
	"locked_fx_rate" numeric(20, 7) NOT NULL,
	"settled_usd" numeric(20, 7) NOT NULL,
	"recipient_name" text NOT NULL,
	"recipient_bank_name" text NOT NULL,
	"recipient_bank_code" text,
	"recipient_account_masked" text NOT NULL,
	"status" "payout_status" DEFAULT 'created' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "php_amount_positive" CHECK ("payout_instructions"."php_amount" > 0),
	CONSTRAINT "payout_reference_fits_memo" CHECK (octet_length("payout_instructions"."reference_id") <= 28)
);
--> statement-breakpoint
CREATE TABLE "rate_limit_hits" (
	"key" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "rate_limit_hits_key_window_start_pk" PRIMARY KEY("key","window_start")
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token_hash" text NOT NULL,
	"user_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" "user_role" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_is_normalized" CHECK ("users"."email" = lower(btrim("users"."email")))
);
--> statement-breakpoint
ALTER TABLE "transfer_orders" ADD COLUMN "sender_user_id" uuid;--> statement-breakpoint
ALTER TABLE "payout_instructions" ADD CONSTRAINT "payout_instructions_order_id_transfer_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."transfer_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_instructions" ADD CONSTRAINT "payout_instructions_settlement_id_settlements_id_fk" FOREIGN KEY ("settlement_id") REFERENCES "public"."settlements"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payout_instructions_order_id_key" ON "payout_instructions" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payout_instructions_settlement_id_key" ON "payout_instructions" USING btree ("settlement_id");--> statement-breakpoint
CREATE INDEX "payout_instructions_status_idx" ON "payout_instructions" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "sessions_token_hash_key" ON "sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "sessions_user_id_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_key" ON "users" USING btree ("email");--> statement-breakpoint
ALTER TABLE "transfer_orders" ADD CONSTRAINT "transfer_orders_sender_user_id_users_id_fk" FOREIGN KEY ("sender_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "transfer_orders_sender_user_id_idx" ON "transfer_orders" USING btree ("sender_user_id");