import { sql } from 'drizzle-orm';
import { date, index, pgSchema, primaryKey, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';

/** This module's Postgres schema. Define its tables with `projectsSchema.table(...)`. */
export const projectsSchema = pgSchema('projects');

// Projects of every type, open until the end of their close date.
export const projects = projectsSchema.table(
  'projects',
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    name: varchar({ length: 200 }).notNull(),
    // client | internal | bench | training | leave; validated in the domain.
    type: varchar({ length: 16 }).notNull(),
    // Null while open with no planned end.
    closeDate: date({ mode: 'string' }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // AC-24: "open project with the same name ignoring case and surrounding spaces".
    // Not UNIQUE: uniqueness holds only among open projects, and "open" depends on today's date.
    index('idx_projects_name_key').on(sql`lower(btrim(${t.name}))`),
  ],
);

// Who is on a project's team (ADR-0002, AC-11). employee_id points into the org schema and
// added_by into identity: no cross-schema foreign keys. A member is a member until removed.
export const projectMembers = projectsSchema.table(
  'project_members',
  {
    // Members go with their project.
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    employeeId: uuid().notNull(),
    addedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    addedBy: uuid().notNull(),
  },
  (t) => [
    // project_id leads: the PK is also the project_id FK index (a project's members).
    primaryKey({ columns: [t.projectId, t.employeeId] }),
    // «My projects»: the projects an employee is a member of.
    index('idx_project_members_employee_id').on(t.employeeId),
  ],
);
