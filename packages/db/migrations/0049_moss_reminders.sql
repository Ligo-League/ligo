ALTER TABLE `match` ADD `reported_at` integer;--> statement-breakpoint
ALTER TABLE `match` ADD `moss_reminders` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `match` ADD `moss_reminded_at` integer;--> statement-breakpoint
ALTER TABLE `match` ADD `moss_staff_alerted_at` integer;