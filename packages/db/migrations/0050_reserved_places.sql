CREATE TABLE `reserved_place` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`season_id` integer NOT NULL,
	`division_id` integer NOT NULL,
	`team_id` integer NOT NULL,
	`from_slot_id` integer,
	`outcome` text NOT NULL,
	`status` text DEFAULT 'reserved' NOT NULL,
	`slot_id` integer,
	`released_reason` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`season_id`) REFERENCES `season`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`division_id`) REFERENCES `division`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`team_id`) REFERENCES `team`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`from_slot_id`) REFERENCES `slot`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`slot_id`) REFERENCES `slot`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "reserved_place_outcome_check" CHECK("reserved_place"."outcome" in ('champion', 'stays', 'promoted', 'relegated', 'barrage_won', 'barrage_lost', 'staff')),
	CONSTRAINT "reserved_place_status_check" CHECK("reserved_place"."status" in ('reserved', 'taken', 'released')),
	CONSTRAINT "reserved_place_taken_check" CHECK(("reserved_place"."status" = 'taken') = ("reserved_place"."slot_id" is not null)),
	CONSTRAINT "reserved_place_released_check" CHECK(("reserved_place"."status" = 'released') = ("reserved_place"."released_reason" is not null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `reserved_place_team_unique` ON `reserved_place` (`season_id`,`team_id`) WHERE "reserved_place"."status" <> 'released';--> statement-breakpoint
CREATE INDEX `reserved_place_division_idx` ON `reserved_place` (`division_id`);