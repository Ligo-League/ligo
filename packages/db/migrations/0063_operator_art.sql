CREATE TABLE `operator_art` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`title` text NOT NULL,
	`key` text NOT NULL,
	`picture_key` text NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "operator_art_title_check" CHECK("operator_art"."title" in ('r6', 'valorant', 'rocket_league', 'lol', 'cs'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `operator_art_title_key_unique` ON `operator_art` (`title`,`key`);