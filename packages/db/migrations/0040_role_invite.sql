CREATE TABLE `role_invite` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`season_id` integer NOT NULL,
	`team_id` integer NOT NULL,
	`discord_user_id` text NOT NULL,
	`display_name` text NOT NULL,
	`role` text DEFAULT 'player' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`created_by_player_id` integer,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`answered_at` integer,
	FOREIGN KEY (`season_id`) REFERENCES `season`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`team_id`) REFERENCES `team`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by_player_id`) REFERENCES `player`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "role_invite_role_check" CHECK("role_invite"."role" in ('player', 'sub')),
	CONSTRAINT "role_invite_status_check" CHECK("role_invite"."status" in ('pending', 'accepted', 'declined', 'cancelled'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `role_invite_pending_unique` ON `role_invite` (`season_id`,`team_id`,`discord_user_id`) WHERE "role_invite"."status" = 'pending';--> statement-breakpoint
CREATE INDEX `role_invite_user_idx` ON `role_invite` (`discord_user_id`);