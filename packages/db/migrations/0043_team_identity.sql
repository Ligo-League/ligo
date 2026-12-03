CREATE TABLE `slug_alias` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`org_id` integer NOT NULL,
	`entity` text NOT NULL,
	`entity_id` integer NOT NULL,
	`slug` text NOT NULL,
	`until` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `org`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "slug_alias_entity_check" CHECK("slug_alias"."entity" in ('team', 'club'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `slug_alias_org_entity_slug_unique` ON `slug_alias` (`org_id`,`entity`,`slug`);--> statement-breakpoint
ALTER TABLE `team` ADD `stream_url` text;--> statement-breakpoint
ALTER TABLE `team` ADD `description` text;--> statement-breakpoint
ALTER TABLE `team` ADD `renamed_at` integer;--> statement-breakpoint
ALTER TABLE `discord_object` ADD `name_managed` integer DEFAULT false NOT NULL;