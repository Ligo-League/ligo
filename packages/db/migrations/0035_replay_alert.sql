CREATE TABLE `replay_alert` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`match_id` integer NOT NULL,
	`key` text NOT NULL,
	`kind` text NOT NULL,
	`details_json` text NOT NULL,
	`created_at` integer NOT NULL,
	`alerted_at` integer,
	FOREIGN KEY (`match_id`) REFERENCES `match`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "replay_alert_kind_check" CHECK("replay_alert"."kind" in ('mismatch', 'unlisted_player', 'crossed_player', 'needs_review', 'unassigned'))
);
--> statement-breakpoint
CREATE INDEX `replay_alert_pending_idx` ON `replay_alert` (`alerted_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `replay_alert_match_key_unique` ON `replay_alert` (`match_id`,`key`);