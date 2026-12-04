import { EmployeeId, ProjectId, UserId } from '@arv/kernel';
import { Either, Schema } from 'effect';
import { NotAMember } from './errors';

/**
 * An employee on a project's team (ADR-0002, AC-11). A plain `EmployeeId`, not checked against
 * org: an unknown id never matches an actor, so it grants nothing. No dates: a member is a member
 * until removed. Membership gates creating work allocations only (BRIEF D-04).
 */
export class ProjectMember extends Schema.Class<ProjectMember>('ProjectMember')({
  projectId: ProjectId,
  employeeId: EmployeeId,
  addedAt: Schema.DateFromSelf,
  /** The manage-projects holder who added the member. */
  addedBy: UserId,
}) {}

/** What a member is added from; the database assigns `addedAt`. */
export type NewProjectMember = {
  readonly projectId: ProjectId;
  readonly employeeId: EmployeeId;
  readonly addedBy: UserId;
};

/**
 * The outcome of adding a member. Adding an existing member is a no-op: `changed` is false and
 * `member` is the stored one, with its original `addedAt` and `addedBy`.
 */
export interface MemberAdded {
  readonly member: ProjectMember;
  readonly changed: boolean;
}

const isMemberOf =
  (projectId: ProjectId, employeeId: EmployeeId) =>
  (member: Pick<ProjectMember, 'projectId' | 'employeeId'>): boolean =>
    member.projectId === projectId && member.employeeId === employeeId;

/** Whether `employeeId` is among `members` of `projectId`; members of other projects don't count. */
export const isMember = (
  members: ReadonlyArray<ProjectMember>,
  projectId: ProjectId,
  employeeId: EmployeeId,
): boolean => members.some(isMemberOf(projectId, employeeId));

/**
 * Adds `input` to `members` at `addedAt` (AC-11). Already a member of that project → the existing
 * member, unchanged (`changed: false`); never a duplicate and never an error.
 */
export const addMember = (
  members: ReadonlyArray<ProjectMember>,
  input: NewProjectMember,
  addedAt: Date,
): MemberAdded => {
  const existing = members.find(isMemberOf(input.projectId, input.employeeId));
  return existing === undefined
    ? { member: new ProjectMember({ ...input, addedAt }), changed: true }
    : { member: existing, changed: false };
};

/**
 * Removes `employeeId` from `projectId`'s members (AC-11), answering the removed member. Not a
 * member of that project → `NotAMember`. Their allocations are left as they are.
 */
export const removeMember = (
  members: ReadonlyArray<ProjectMember>,
  projectId: ProjectId,
  employeeId: EmployeeId,
): Either.Either<ProjectMember, NotAMember> => {
  const existing = members.find(isMemberOf(projectId, employeeId));
  return existing === undefined
    ? Either.left(new NotAMember({ projectId, employeeId }))
    : Either.right(existing);
};
