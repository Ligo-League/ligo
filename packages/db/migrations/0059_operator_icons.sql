CREATE TABLE `operator_icon` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`title` text NOT NULL,
	`key` text NOT NULL,
	`picture_key` text NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "operator_icon_title_check" CHECK("operator_icon"."title" in ('r6', 'valorant', 'rocket_league', 'lol', 'cs'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `operator_icon_title_key_unique` ON `operator_icon` (`title`,`key`);