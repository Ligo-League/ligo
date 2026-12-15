CREATE TABLE `past_result` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`competition_id` integer NOT NULL,
	`season_name` text NOT NULL,
	`team_id` integer NOT NULL,
	`division` text,
	`rank` integer,
	`cup` text,
	FOREIGN KEY (`competition_id`) REFERENCES `competition`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`team_id`) REFERENCES `team`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "past_result_rank_check" CHECK("past_result"."rank" is null or "past_result"."rank" >= 1),
	CONSTRAINT "past_result_cup_check" CHECK("past_result"."cup" is null or "past_result"."cup" in ('won', 'final', 'semi', 'quarter', 'eighth', 'sixteenth', 'preliminary')),
	CONSTRAINT "past_result_known_check" CHECK("past_result"."division" is not null or "past_result"."rank" is not null or "past_result"."cup" is not null)
);
--> statement-breakpoint
CREATE INDEX `past_result_team_idx` ON `past_result` (`team_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `past_result_season_team_unique` ON `past_result` (`competition_id`,`season_name`,`team_id`);