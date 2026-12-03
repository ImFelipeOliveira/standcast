ALTER TABLE "team_reports" ADD COLUMN "frequency" text DEFAULT 'weekly' NOT NULL;--> statement-breakpoint
ALTER TABLE "team_reports" ADD COLUMN "environments" text DEFAULT 'production' NOT NULL;--> statement-breakpoint
ALTER TABLE "team_reports" ADD COLUMN "staging_branch" text;