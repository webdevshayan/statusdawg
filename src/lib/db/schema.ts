/**
 * Drizzle schema — contracts/data.md. Timestamps are integer epoch-ms UTC;
 * primary keys are 24-char app-generated ids; every table carries created_at.
 */
import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

export const users = sqliteTable(
  'users',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('users_email_key').on(t.email)],
);

export const pages = sqliteTable(
  'pages',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('pages_user_id_idx').on(t.userId),
    uniqueIndex('pages_slug_key').on(t.slug),
  ],
);

export const components = sqliteTable(
  'components',
  {
    id: text('id').primaryKey(),
    pageId: text('page_id')
      .notNull()
      .references(() => pages.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    checkUrl: text('check_url').notNull(),
    /** 'up' | 'down' | null (null = never checked). */
    lastStatus: text('last_status'),
    lastCheckedAt: integer('last_checked_at'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('components_page_id_idx').on(t.pageId)],
);

export const checks = sqliteTable(
  'checks',
  {
    id: text('id').primaryKey(),
    componentId: text('component_id')
      .notNull()
      .references(() => components.id, { onDelete: 'cascade' }),
    /** null = network error / timeout / DNS failure / SSRF block. */
    statusCode: integer('status_code'),
    /** 0-30000; null iff status_code null (contracts/data.md). */
    latencyMs: integer('latency_ms'),
    checkedAt: integer('checked_at').notNull(),
  },
  (t) => [
    // Hot query path: history + uptime (contracts/data.md indexes).
    index('checks_component_checked_idx').on(t.componentId, sql`${t.checkedAt} DESC`),
  ],
);

export const incidents = sqliteTable(
  'incidents',
  {
    id: text('id').primaryKey(),
    componentId: text('component_id')
      .notNull()
      .references(() => components.id, { onDelete: 'cascade' }),
    startedAt: integer('started_at').notNull(),
    /** null = open (ADR-002). */
    resolvedAt: integer('resolved_at'),
    /** null until written; write-once (M4 gate). */
    summaryMd: text('summary_md'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('incidents_component_started_idx').on(t.componentId, sql`${t.startedAt} DESC`),
    // Enforces "single open incident per component" at the storage layer.
    uniqueIndex('incidents_one_open_key')
      .on(t.componentId)
      .where(sql`${t.resolvedAt} IS NULL`),
  ],
);

export const subscribers = sqliteTable(
  'subscribers',
  {
    id: text('id').primaryKey(),
    pageId: text('page_id')
      .notNull()
      .references(() => pages.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    /** null = unverified; never receives alerts (security.md §3). */
    verifiedAt: integer('verified_at'),
    verifyToken: text('verify_token').notNull(),
    verifyExpiresAt: integer('verify_expires_at').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('subscribers_page_id_idx').on(t.pageId),
    index('subscribers_verify_token_idx').on(t.verifyToken),
    uniqueIndex('subscribers_page_email_key').on(t.pageId, t.email),
  ],
);

export const alerts = sqliteTable(
  'alerts',
  {
    id: text('id').primaryKey(),
    incidentId: text('incident_id')
      .notNull()
      .references(() => incidents.id, { onDelete: 'cascade' }),
    subscriberId: text('subscriber_id')
      .notNull()
      .references(() => subscribers.id, { onDelete: 'cascade' }),
    /** 'open' | 'resolve'. */
    event: text('event').notNull(),
    /** 'pending' | 'sent' | 'failed' | 'skipped'. */
    status: text('status').notNull(),
    /** null = delivery pending (ADR-004). */
    alertedAt: integer('alerted_at'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('alerts_incident_id_idx').on(t.incidentId),
    // Idempotent re-dispatch (contracts/data.md).
    uniqueIndex('alerts_unique_dispatch_key').on(t.incidentId, t.subscriberId, t.event),
  ],
);
