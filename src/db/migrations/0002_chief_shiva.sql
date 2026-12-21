CREATE TYPE "public"."payout_change_state" AS ENUM('requested', 'submitted', 'confirmed', 'failed');--> statement-breakpoint
CREATE TABLE "partner_api_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"partner_name" text NOT NULL,
	"key_prefix" text NOT NULL,
	"key_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "payout_status_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instruction_id" uuid NOT NULL,
	"from_status" "payout_status" NOT NULL,
	"to_status" "payout_status" NOT NULL,
	"memo" text NOT NULL,
	"actor" text NOT NULL,
	"note" text,
	"state" "payout_change_state" DEFAULT 'requested' NOT NULL,
	"tx_hash" text,
	"signed_xdr" text,
	"source_account" text,
	"ledger_seq" integer,
	"horizon_response" jsonb,
	"failure_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_at" timestamp with time zone,
	"confirmed_at" timestamp with time zone,
	CONSTRAINT "payout_change_memo_fits" CHECK (octet_length("payout_status_changes"."memo") <= 28),
	CONSTRAINT "payout_change_hash_when_sent" CHECK ("payout_status_changes"."state" = 'requested' or "payout_status_changes"."state" = 'failed' or ("payout_status_changes"."tx_hash" is not null and "payout_status_changes"."signed_xdr" is not null))
);
--> statement-breakpoint
ALTER TABLE "payout_status_changes" ADD CONSTRAINT "payout_status_changes_instruction_id_payout_instructions_id_fk" FOREIGN KEY ("instruction_id") REFERENCES "public"."payout_instructions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "partner_api_keys_prefix_key" ON "partner_api_keys" USING btree ("key_prefix");--> statement-breakpoint
CREATE UNIQUE INDEX "payout_status_changes_tx_hash_key" ON "payout_status_changes" USING btree ("tx_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "payout_status_changes_open_key" ON "payout_status_changes" USING btree ("instruction_id") WHERE state in ('requested', 'submitted');--> statement-breakpoint
CREATE INDEX "payout_status_changes_instruction_idx" ON "payout_status_changes" USING btree ("instruction_id");