import { Either, Schema } from 'effect';
import { describe, expect, it } from 'vitest';
import { ApiErrorBody } from '../shared';
import { AddProjectMember, ProjectMember, ProjectMemberList, ProjectMemberPath } from './members';

// Examples from docs/features/own-schedule-editing/contracts/openapi.yaml (components.examples).
const member = {
  employeeId: '01933b8e-0000-7000-8000-000000000301',
  addedAt: '2026-12-04T09:00:00.000Z',
  addedBy: '01933b8e-0000-7000-8000-000000000101',
};

const decodes = <A, I>(schema: Schema.Schema<A, I>, value: unknown) =>
  Either.isRight(Schema.decodeUnknownEither(schema)(value));

describe('project member contracts (own-schedule-editing AC-11)', () => {
  it('accept the OpenAPI examples', () => {
    expect(decodes(ProjectMember, member)).toBe(true);
    expect(decodes(ProjectMemberList, { items: [member] })).toBe(true);
    expect(decodes(ProjectMemberList, { items: [] })).toBe(true);
    expect(decodes(AddProjectMember, { employeeId: member.employeeId })).toBe(true);
    expect(
      decodes(ApiErrorBody, {
        error: {
          _tag: 'NotFound',
          code: 'projects.member_not_found',
          message: `Project member ${member.employeeId} not found`,
        },
      }),
    ).toBe(true);
  });

  it('round-trips a member, addedAt as an ISO instant', () => {
    const decoded = Schema.decodeUnknownSync(ProjectMember)(member);
    expect(decoded.addedAt).toBeInstanceOf(Date);
    expect(Schema.encodeSync(ProjectMember)(decoded)).toEqual(member);
  });

  it.each([
    ['no employee id', {}],
    ['an employee id that is not a uuid', { employeeId: '42' }],
    ['an unknown field', { employeeId: member.employeeId, name: 'Test User' }],
  ])('AddProjectMember refuses %s', (_, body) => {
    expect(decodes(AddProjectMember, body)).toBe(false);
  });

  it('the member path takes two uuids', () => {
    expect(
      decodes(ProjectMemberPath, {
        projectId: '01933b8e-0000-7000-8000-000000000501',
        employeeId: member.employeeId,
      }),
    ).toBe(true);
    expect(decodes(ProjectMemberPath, { projectId: '42', employeeId: member.employeeId })).toBe(
      false,
    );
  });
});
