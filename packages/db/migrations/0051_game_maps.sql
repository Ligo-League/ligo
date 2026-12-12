CREATE TABLE `game_map` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`title` text NOT NULL,
	`key` text NOT NULL,
	`name` text NOT NULL,
	`picture_key` text,
	`retired_at` integer,
	`created_at` integer NOT NULL,
	CONSTRAINT "game_map_title_check" CHECK("game_map"."title" in ('r6', 'valorant', 'rocket_league', 'lol', 'cs'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `game_map_title_key_unique` ON `game_map` (`title`,`key`);