PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_stage_entry` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`stage_id` integer NOT NULL,
	`slot_id` integer,
	`player_id` integer,
	`team_id` integer,
	`seed` integer NOT NULL,
	FOREIGN KEY (`stage_id`) REFERENCES `stage`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`slot_id`) REFERENCES `slot`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`player_id`) REFERENCES `player`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`team_id`) REFERENCES `team`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "stage_entry_participant_check" CHECK(("__new_stage_entry"."slot_id" is not null) + ("__new_stage_entry"."player_id" is not null) + ("__new_stage_entry"."team_id" is not null) = 1)
);
--> statement-breakpoint
INSERT INTO `__new_stage_entry`("id", "stage_id", "slot_id", "player_id", "team_id", "seed") SELECT "id", "stage_id", "slot_id", "player_id", NULL, "seed" FROM `stage_entry`;--> statement-breakpoint
DROP TABLE `stage_entry`;--> statement-breakpoint
ALTER TABLE `__new_stage_entry` RENAME TO `stage_entry`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `stage_entry_stage_slot_unique` ON `stage_entry` (`stage_id`,`slot_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `stage_entry_stage_player_unique` ON `stage_entry` (`stage_id`,`player_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `stage_entry_stage_team_unique` ON `stage_entry` (`stage_id`,`team_id`);