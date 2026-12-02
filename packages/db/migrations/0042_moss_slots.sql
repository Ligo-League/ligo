PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_evidence` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`match_id` integer NOT NULL,
	`game_id` integer,
	`kind` text NOT NULL,
	`object_key` text,
	`url` text,
	`post_channel_id` text,
	`post_message_id` text,
	`uploaded_by` integer NOT NULL,
	`player_id` integer,
	`moss_side` text,
	`moss_slot` integer,
	`sha256` text,
	`deleted_at` integer,
	`visibility` text DEFAULT 'staff' NOT NULL,
	`at` integer NOT NULL,
	FOREIGN KEY (`match_id`) REFERENCES `match`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`game_id`) REFERENCES `game`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`uploaded_by`) REFERENCES `player`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`player_id`) REFERENCES `player`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "evidence_kind_check" CHECK("__new_evidence"."kind" in ('score_screenshot', 'moss', 'vod_link', 'other')),
	CONSTRAINT "evidence_visibility_check" CHECK("__new_evidence"."visibility" in ('staff', 'teams', 'public')),
	CONSTRAINT "evidence_location_check" CHECK("__new_evidence"."object_key" is not null or "__new_evidence"."url" is not null),
	CONSTRAINT "evidence_moss_player_check" CHECK("__new_evidence"."kind" <> 'moss' or "__new_evidence"."player_id" is not null or ("__new_evidence"."moss_side" is not null and "__new_evidence"."moss_slot" is not null)),
	CONSTRAINT "evidence_moss_side_check" CHECK("__new_evidence"."moss_side" in ('a', 'b'))
);
--> statement-breakpoint
INSERT INTO `__new_evidence`("id", "match_id", "game_id", "kind", "object_key", "url", "post_channel_id", "post_message_id", "uploaded_by", "player_id", "moss_side", "moss_slot", "sha256", "deleted_at", "visibility", "at") SELECT "id", "match_id", "game_id", "kind", "object_key", "url", "post_channel_id", "post_message_id", "uploaded_by", "player_id", NULL, NULL, NULL, "deleted_at", "visibility", "at" FROM `evidence`;--> statement-breakpoint
DROP TABLE `evidence`;--> statement-breakpoint
ALTER TABLE `__new_evidence` RENAME TO `evidence`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `evidence_match_idx` ON `evidence` (`match_id`);