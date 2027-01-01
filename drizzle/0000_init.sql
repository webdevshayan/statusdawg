CREATE TABLE `alerts` (
	`id` text PRIMARY KEY NOT NULL,
	`incident_id` text NOT NULL,
	`subscriber_id` text NOT NULL,
	`event` text NOT NULL,
	`status` text NOT NULL,
	`alerted_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`incident_id`) REFERENCES `incidents`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`subscriber_id`) REFERENCES `subscribers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `alerts_incident_id_idx` ON `alerts` (`incident_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `alerts_unique_dispatch_key` ON `alerts` (`incident_id`,`subscriber_id`,`event`);--> statement-breakpoint
CREATE TABLE `checks` (
	`id` text PRIMARY KEY NOT NULL,
	`component_id` text NOT NULL,
	`status_code` integer,
	`latency_ms` integer,
	`checked_at` integer NOT NULL,
	FOREIGN KEY (`component_id`) REFERENCES `components`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `checks_component_checked_idx` ON `checks` (`component_id`,"checked_at" DESC);--> statement-breakpoint
CREATE TABLE `components` (
	`id` text PRIMARY KEY NOT NULL,
	`page_id` text NOT NULL,
	`name` text NOT NULL,
	`check_url` text NOT NULL,
	`last_status` text,
	`last_checked_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`page_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `components_page_id_idx` ON `components` (`page_id`);--> statement-breakpoint
CREATE TABLE `incidents` (
	`id` text PRIMARY KEY NOT NULL,
	`component_id` text NOT NULL,
	`started_at` integer NOT NULL,
	`resolved_at` integer,
	`summary_md` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`component_id`) REFERENCES `components`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `incidents_component_started_idx` ON `incidents` (`component_id`,"started_at" DESC);--> statement-breakpoint
CREATE UNIQUE INDEX `incidents_one_open_key` ON `incidents` (`component_id`) WHERE "incidents"."resolved_at" IS NULL;--> statement-breakpoint
CREATE TABLE `pages` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `pages_user_id_idx` ON `pages` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `pages_slug_key` ON `pages` (`slug`);--> statement-breakpoint
CREATE TABLE `subscribers` (
	`id` text PRIMARY KEY NOT NULL,
	`page_id` text NOT NULL,
	`email` text NOT NULL,
	`verified_at` integer,
	`verify_token` text NOT NULL,
	`verify_expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`page_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `subscribers_page_id_idx` ON `subscribers` (`page_id`);--> statement-breakpoint
CREATE INDEX `subscribers_verify_token_idx` ON `subscribers` (`verify_token`);--> statement-breakpoint
CREATE UNIQUE INDEX `subscribers_page_email_key` ON `subscribers` (`page_id`,`email`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`password_hash` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_key` ON `users` (`email`);