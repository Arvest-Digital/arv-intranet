import { EmployeeId, ProjectId, UserId } from '@arv/kernel';
import { Either } from 'effect';
import { describe, expect, it } from 'vitest';
import { NotAMember } from './errors';
import { addMember, isMember, type ProjectMember, removeMember } from './membership';

const ATLAS = ProjectId.make('0190a0b0-0000-7000-8000-000000000001');
const BOREAS = ProjectId.make('0190a0b0-0000-7000-8000-000000000002');
const ANNA = EmployeeId.make('0190a0b0-0000-7000-8000-0000000000a1');
const BORIS = EmployeeId.make('0190a0b0-0000-7000-8000-0000000000b1');
const MANAGER = UserId.make('0190a0b0-0000-7000-8000-0000000000f1');
const OTHER_MANAGER = UserId.make('0190a0b0-0000-7000-8000-0000000000f2');
const MONDAY = new Date('2026-11-16T09:00:00.000Z');
const TUESDAY = new Date('2026-11-17T09:00:00.000Z');

/** Adds each `[project, employee]` in order, as `MANAGER` on Monday. */
const membersOf = (...pairs: ReadonlyArray<readonly [ProjectId, EmployeeId]>) => {
  const members: Array<ProjectMember> = [];
  for (const [projectId, employeeId] of pairs) {
    const added = addMember(members, { projectId, employeeId, addedBy: MANAGER }, MONDAY);
    if (added.changed) members.push(added.member);
  }
  return members;
};

describe('addMember (AC-11)', () => {
  it('adds a new member with who added them and when', () => {
    const added = addMember([], { projectId: ATLAS, employeeId: ANNA, addedBy: MANAGER }, MONDAY);
    expect(added.changed).toBe(true);
    expect(added.member).toMatchObject({
      projectId: ATLAS,
      employeeId: ANNA,
      addedBy: MANAGER,
      addedAt: MONDAY,
    });
  });

  it('adding an existing member twice is a no-op that keeps the original addition', () => {
    const members = membersOf([ATLAS, ANNA]);
    const again = addMember(
      members,
      { projectId: ATLAS, employeeId: ANNA, addedBy: OTHER_MANAGER },
      TUESDAY,
    );
    expect(again.changed).toBe(false);
    expect(again.member).toBe(members[0]);
    expect(again.member).toMatchObject({ addedBy: MANAGER, addedAt: MONDAY });
  });

  it('rejects ids that are not UUIDs', () => {
    expect(() =>
      addMember(
        [],
        { projectId: ATLAS, employeeId: 'anna' as EmployeeId, addedBy: MANAGER },
        MONDAY,
      ),
    ).toThrow();
  });
});

describe('removeMember (AC-11)', () => {
  it('removes a member, answering who was removed', () => {
    const members = membersOf([ATLAS, ANNA], [ATLAS, BORIS]);
    expect(removeMember(members, ATLAS, BORIS)).toEqual(Either.right(members[1]));
  });

  it('refuses to remove a non-member with NotAMember', () => {
    expect(removeMember(membersOf([ATLAS, ANNA]), ATLAS, BORIS)).toEqual(
      Either.left(new NotAMember({ projectId: ATLAS, employeeId: BORIS })),
    );
  });

  it('refuses to remove from an empty project with NotAMember', () => {
    expect(Either.isLeft(removeMember([], ATLAS, ANNA))).toBe(true);
  });
});

describe('members of two projects are kept apart', () => {
  const members = membersOf([ATLAS, ANNA], [BOREAS, BORIS]);

  it('a member of one project is not a member of another', () => {
    expect(isMember(members, ATLAS, ANNA)).toBe(true);
    expect(isMember(members, BOREAS, ANNA)).toBe(false);
    expect(isMember(members, ATLAS, BORIS)).toBe(false);
    expect(isMember(members, BOREAS, BORIS)).toBe(true);
  });

  it('adding a member of one project to another adds them there too', () => {
    const added = addMember(
      members,
      { projectId: BOREAS, employeeId: ANNA, addedBy: MANAGER },
      TUESDAY,
    );
    expect(added.changed).toBe(true);
    expect(added.member).toMatchObject({ projectId: BOREAS, employeeId: ANNA, addedAt: TUESDAY });
  });

  it("removing from a project the employee isn't on refuses, even when they are on another", () => {
    expect(removeMember(members, BOREAS, ANNA)).toEqual(
      Either.left(new NotAMember({ projectId: BOREAS, employeeId: ANNA })),
    );
  });
});
