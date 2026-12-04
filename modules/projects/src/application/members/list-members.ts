import { Permission, type ProjectId } from '@arv/kernel';
import { Effect } from 'effect';
import { MANAGE_PROJECTS } from '../../permissions';
import { requireAnyPermission } from '../access';
import { ProjectMemberRepository } from '../ports';
import { requireProject } from './project';

// Spelled out because projects can't import scheduling (scheduling calls projects), as in
// `list-projects.ts`. A renamed key fails closed.
const EDIT_ALLOCATIONS = Permission.make('scheduling:edit-allocations');

/**
 * Who may read a project's members (own-schedule-editing AC-11, open question 1 default): those
 * who maintain them, and planners, who see the list read-only.
 */
export const PROJECT_MEMBER_READERS = [MANAGE_PROJECTS, EDIT_ALLOCATIONS] as const;

/**
 * The project's members, ordered by when they were added (AC-11).
 *
 * - Missing all of `PROJECT_MEMBER_READERS` → `PermissionDenied`, nothing read.
 * - Unknown project → `ProjectNotFound`.
 */
export const listMembers = (projectId: ProjectId) =>
  Effect.gen(function* () {
    yield* requireAnyPermission(PROJECT_MEMBER_READERS);
    yield* requireProject(projectId);
    const members = yield* ProjectMemberRepository;
    return yield* members.listByProject(projectId);
  });
