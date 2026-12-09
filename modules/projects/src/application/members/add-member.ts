import { type EmployeeId, type ProjectId, requirePermission } from '@arv/kernel';
import { Effect } from 'effect';
import { MANAGE_PROJECTS } from '../../permissions';
import { signedInUser } from '../access';
import { ProjectMemberRepository } from '../ports';
import { requireProject } from './project';

/**
 * Adds `employeeId` to the project's members (own-schedule-editing AC-11, ADR-0002), attributed
 * to the signed-in user. The id isn't checked against org: an unknown one grants nothing.
 *
 * - Missing `projects:manage-projects` → `PermissionDenied`, nothing read.
 * - Unknown project → `ProjectNotFound`. A closed project still takes members (closing leaves
 *   them as they are; creating work on it is refused anyway).
 * - Already a member → the stored member, unchanged (`changed: false`); never a duplicate.
 */
export const addMember = (projectId: ProjectId, employeeId: EmployeeId) =>
  Effect.gen(function* () {
    yield* requirePermission(MANAGE_PROJECTS);
    const addedBy = yield* signedInUser;
    yield* requireProject(projectId);
    const members = yield* ProjectMemberRepository;
    return yield* members.add({ projectId, employeeId, addedBy });
  });
