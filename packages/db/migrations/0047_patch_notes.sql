CREATE TABLE `patch_note_post` (
	`competition_id` integer NOT NULL,
	`version` text NOT NULL,
	`channel_id` text NOT NULL,
	`message_id` text,
	`posted_at` integer NOT NULL,
	PRIMARY KEY(`competition_id`, `version`),
	FOREIGN KEY (`competition_id`) REFERENCES `competition`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `league_guild` ADD `patch_notes_channel_id` text;