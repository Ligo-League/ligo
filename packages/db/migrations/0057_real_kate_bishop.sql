CREATE TABLE `accreditation` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`competition_id` integer NOT NULL,
	`player_id` integer NOT NULL,
	`kind` text NOT NULL,
	`granted_by` integer NOT NULL,
	`granted_at` integer NOT NULL,
	`revoked_at` integer,
	FOREIGN KEY (`competition_id`) REFERENCES `competition`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`player_id`) REFERENCES `player`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`granted_by`) REFERENCES `player`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "accreditation_kind_check" CHECK("accreditation"."kind" in ('commentator'))
);
--> statement-breakpoint
CREATE INDEX `accreditation_competition_player_idx` ON `accreditation` (`competition_id`,`player_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `accreditation_active_player_kind_unique` ON `accreditation` (`competition_id`,`player_id`,`kind`) WHERE "accreditation"."revoked_at" is null;