-- League roles and team channels (M-69, maintainer, 12 December 2026): discord_object takes
-- three more kinds. The table is rebuilt for its CHECK; every row is kept as it is.
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_discord_object` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`guild_id` text NOT NULL,
	`kind` text NOT NULL,
	`key` text NOT NULL,
	`discord_id` text NOT NULL,
	`created_by_ligo` integer NOT NULL,
	`name_managed` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT "discord_object_kind_check" CHECK("__new_discord_object"."kind" in ('team_role', 'league_role', 'week_category', 'archive_category', 'team_category', 'match_channel', 'team_channel'))
);
--> statement-breakpoint
INSERT INTO `__new_discord_object`("id", "guild_id", "kind", "key", "discord_id", "created_by_ligo", "name_managed", "created_at") SELECT "id", "guild_id", "kind", "key", "discord_id", "created_by_ligo", "name_managed", "created_at" FROM `discord_object`;--> statement-breakpoint
DROP TABLE `discord_object`;--> statement-breakpoint
ALTER TABLE `__new_discord_object` RENAME TO `discord_object`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `discord_object_guild_kind_key_unique` ON `discord_object` (`guild_id`,`kind`,`key`);--> statement-breakpoint
CREATE UNIQUE INDEX `discord_object_guild_discord_id_unique` ON `discord_object` (`guild_id`,`discord_id`);