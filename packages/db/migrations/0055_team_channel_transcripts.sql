-- Team channels (M-69, maintainer, 12 December 2026): a team channel's messages are saved before
-- Ligo deletes it, once its team takes part in no season left open.
CREATE TABLE `team_channel_transcript` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`guild_id` text NOT NULL,
	`team_id` integer NOT NULL,
	`channel_id` text NOT NULL,
	`storage_key` text NOT NULL,
	`message_count` integer NOT NULL,
	`saved_at` integer NOT NULL,
	FOREIGN KEY (`team_id`) REFERENCES `team`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `team_channel_transcript_guild_channel_unique` ON `team_channel_transcript` (`guild_id`,`channel_id`);