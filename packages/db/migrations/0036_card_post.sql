CREATE TABLE `card_post` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`match_id` integer NOT NULL,
	`channel_id` text NOT NULL,
	`message_id` text NOT NULL,
	`content` text NOT NULL,
	`drawn` text NOT NULL,
	`posted_at` integer NOT NULL,
	FOREIGN KEY (`match_id`) REFERENCES `match`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `card_post_match_idx` ON `card_post` (`match_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `card_post_message_unique` ON `card_post` (`channel_id`,`message_id`);