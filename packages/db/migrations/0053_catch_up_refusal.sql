CREATE TABLE `catch_up_refusal` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`match_id` integer NOT NULL,
	`side` text NOT NULL,
	`reason_key` text NOT NULL,
	`details` text,
	`another_week` integer NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`filed_by` integer NOT NULL,
	`filed_at` integer NOT NULL,
	`decided_by` integer,
	`decided_at` integer,
	`note` text,
	FOREIGN KEY (`match_id`) REFERENCES `match`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`filed_by`) REFERENCES `player`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`decided_by`) REFERENCES `player`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "catch_up_refusal_side_check" CHECK("catch_up_refusal"."side" in ('a', 'b')),
	CONSTRAINT "catch_up_refusal_status_check" CHECK("catch_up_refusal"."status" in ('pending', 'postponed', 'cancelled', 'rejected')),
	CONSTRAINT "catch_up_refusal_decided_check" CHECK(("catch_up_refusal"."status" = 'pending') = ("catch_up_refusal"."decided_at" is null))
);
--> statement-breakpoint
CREATE INDEX `catch_up_refusal_match_idx` ON `catch_up_refusal` (`match_id`);--> statement-breakpoint
ALTER TABLE `match` ADD `catch_up_side` text;