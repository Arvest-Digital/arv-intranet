import { Schema } from 'effect';
import { strict } from '../shared/strict';

/**
 * A member of a project (OpenAPI `ProjectMember`, own-schedule-editing AC-11, ADR-0002): an
 * employee id, never checked against org, with when and by whom it was added. No name: where
 * names come from is open question 8; adding them later is additive.
 */
export const ProjectMember = Schema.Struct({
  employeeId: Schema.UUID,
  addedAt: Schema.Date,
  /** The manage-projects holder (user id) who added the member. */
  addedBy: Schema.UUID,
});
export type ProjectMember = typeof ProjectMember.Type;
export type ProjectMemberEncoded = typeof ProjectMember.Encoded;

/**
 * `listProjectMembers` 200: every member of the project, ordered by when they were added. Not
 * paged: a project's team is a bounded sub-collection, not an entity list.
 */
export const ProjectMemberList = Schema.Struct({ items: Schema.Array(ProjectMember) });
export type ProjectMemberList = typeof ProjectMemberList.Type;
export type ProjectMemberListEncoded = typeof ProjectMemberList.Encoded;

/** `addProjectMember` body (AC-11). */
export const AddProjectMember = strict(Schema.Struct({ employeeId: Schema.UUID }));
export type AddProjectMember = typeof AddProjectMember.Type;

/** `removeProjectMember` path parameters. */
export const ProjectMemberPath = Schema.Struct({
  projectId: Schema.UUID,
  employeeId: Schema.UUID,
});
