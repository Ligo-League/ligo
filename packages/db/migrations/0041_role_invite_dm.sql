PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_role_invite` (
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
	`dm_status` text,
	FOREIGN KEY (`season_id`) REFERENCES `season`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`team_id`) REFERENCES `team`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by_player_id`) REFERENCES `player`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "role_invite_role_check" CHECK("__new_role_invite"."role" in ('player', 'sub')),
	CONSTRAINT "role_invite_status_check" CHECK("__new_role_invite"."status" in ('pending', 'accepted', 'declined', 'cancelled')),
	CONSTRAINT "role_invite_dm_status_check" CHECK("__new_role_invite"."dm_status" in ('sent', 'failed'))
);
--> statement-breakpoint
INSERT INTO `__new_role_invite`("id", "season_id", "team_id", "discord_user_id", "display_name", "role", "status", "created_by_player_id", "created_at", "expires_at", "answered_at", "dm_status") SELECT "id", "season_id", "team_id", "discord_user_id", "display_name", "role", "status", "created_by_player_id", "created_at", "expires_at", "answered_at", NULL FROM `role_invite`;--> statement-breakpoint
DROP TABLE `role_invite`;--> statement-breakpoint
ALTER TABLE `__new_role_invite` RENAME TO `role_invite`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `role_invite_pending_unique` ON `role_invite` (`season_id`,`team_id`,`discord_user_id`) WHERE "role_invite"."status" = 'pending';--> statement-breakpoint
CREATE INDEX `role_invite_user_idx` ON `role_invite` (`discord_user_id`);