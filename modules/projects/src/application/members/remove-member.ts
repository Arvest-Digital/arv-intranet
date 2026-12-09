import { type EmployeeId, type ProjectId, requirePermission } from '@arv/kernel';
import { Effect, Option } from 'effect';
import { NotAMember } from '../../domain/errors';
import { MANAGE_PROJECTS } from '../../permissions';
import { ProjectMemberRepository } from '../ports';
import { requireProject } from './project';

/**
 * Removes `employeeId` from the project's members and answers the removed member
 * (own-schedule-editing AC-11). Their allocations are left as they are: membership gates
 * creating only (BRIEF D-04).
 *
 * - Missing `projects:manage-projects` → `PermissionDenied`, nothing read.
 * - Unknown project → `ProjectNotFound`; not a member of it → `NotAMember`.
 */
export const removeMember = (projectId: ProjectId, employeeId: EmployeeId) =>
  Effect.gen(function* () {
    yield* requirePermission(MANAGE_PROJECTS);
    yield* requireProject(projectId);
    const members = yield* ProjectMemberRepository;
    const removed = yield* members.remove(projectId, employeeId);
    if (Option.isNone(removed)) return yield* new NotAMember({ projectId, employeeId });
    return removed.value;
  });
