CREATE TABLE "pending_connections" (
	"installation_id" bigint NOT NULL,
	"provider" text NOT NULL,
	"secret_ciphertext" text NOT NULL,
	"choices" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pending_connections_installation_id_provider_pk" PRIMARY KEY("installation_id","provider")
);
--> statement-breakpoint
ALTER TABLE "connections" ADD COLUMN "report_due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "member_identities" ADD COLUMN "source" text;--> statement-breakpoint
ALTER TABLE "member_identities" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "pending_connections" ADD CONSTRAINT "pending_connections_installation_id_installations_id_fk" FOREIGN KEY ("installation_id") REFERENCES "public"."installations"("id") ON DELETE cascade ON UPDATE no action;