CREATE TABLE "download_leases" (
	"id" text PRIMARY KEY NOT NULL,
	"transfer_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"acked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "download_leases_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "transfer_chunks" (
	"transfer_id" text NOT NULL,
	"chunk_index" integer NOT NULL,
	"ciphertext_bytes" integer NOT NULL,
	"sha256" text NOT NULL,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transfer_chunks_pk" PRIMARY KEY("transfer_id","chunk_index"),
	CONSTRAINT "transfer_chunks_bounds_check" CHECK ("transfer_chunks"."chunk_index" >= 0 AND "transfer_chunks"."ciphertext_bytes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "transfers" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_user_id" text,
	"status" text NOT NULL,
	"auth_hash" text NOT NULL,
	"owner_token_hash" text NOT NULL,
	"encrypted_manifest" "bytea",
	"manifest_iv" "bytea",
	"requires_passphrase" boolean DEFAULT false NOT NULL,
	"failed_auth_attempts" integer DEFAULT 0 NOT NULL,
	"chunk_size" integer NOT NULL,
	"chunk_count" integer NOT NULL,
	"uploaded_chunks" integer DEFAULT 0 NOT NULL,
	"total_ciphertext_bytes" bigint NOT NULL,
	"max_downloads" integer,
	"downloads_used" integer DEFAULT 0 NOT NULL,
	"storage_backend" text NOT NULL,
	"storage_prefix" text NOT NULL,
	"uploader_network_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"burned_at" timestamp with time zone,
	CONSTRAINT "transfers_status_check" CHECK ("transfers"."status" IN ('uploading', 'ready', 'burned', 'expired')),
	CONSTRAINT "transfers_storage_backend_check" CHECK ("transfers"."storage_backend" IN ('local', 's3')),
	CONSTRAINT "transfers_counts_check" CHECK ("transfers"."chunk_size" > 0 AND "transfers"."chunk_count" > 0 AND "transfers"."uploaded_chunks" >= 0 AND "transfers"."uploaded_chunks" <= "transfers"."chunk_count" AND "transfers"."total_ciphertext_bytes" >= 0 AND "transfers"."failed_auth_attempts" >= 0 AND "transfers"."downloads_used" >= 0 AND ("transfers"."max_downloads" IS NULL OR "transfers"."max_downloads" > 0))
);
--> statement-breakpoint
ALTER TABLE "download_leases" ADD CONSTRAINT "download_leases_transfer_id_transfers_id_fk" FOREIGN KEY ("transfer_id") REFERENCES "transfers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_chunks" ADD CONSTRAINT "transfer_chunks_transfer_id_transfers_id_fk" FOREIGN KEY ("transfer_id") REFERENCES "transfers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "download_leases_transfer_expires_idx" ON "download_leases" USING btree ("transfer_id","expires_at");--> statement-breakpoint
CREATE INDEX "transfers_status_expires_idx" ON "transfers" USING btree ("status","expires_at");--> statement-breakpoint
CREATE INDEX "transfers_owner_created_idx" ON "transfers" USING btree ("owner_user_id","created_at");--> statement-breakpoint
CREATE INDEX "transfers_network_created_idx" ON "transfers" USING btree ("uploader_network_hash","created_at");