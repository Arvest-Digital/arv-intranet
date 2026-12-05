import { Database, type DbError, query } from '@arv/db';
import { EmployeeId, ProjectId, UserId } from '@arv/kernel';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { Effect, Layer, Option } from 'effect';
import { ProjectMemberRepository } from '../application/ports';
import { type MemberAdded, ProjectMember } from '../domain/membership';
import { projectMembers } from './schema';

type Row = typeof projectMembers.$inferSelect;

const toMember = (row: Row) =>
  new ProjectMember({
    projectId: ProjectId.make(row.projectId),
    employeeId: EmployeeId.make(row.employeeId),
    addedAt: row.addedAt,
    addedBy: UserId.make(row.addedBy),
  });

const memberOf = (projectId: ProjectId, employeeId: EmployeeId) =>
  and(eq(projectMembers.projectId, projectId), eq(projectMembers.employeeId, employeeId));

export const DrizzleProjectMemberRepositoryLive = Layer.effect(
  ProjectMemberRepository,
  Effect.gen(function* () {
    // Resolved once, so the port's methods have no requirements. DB failures become defects.
    const database = yield* Database;
    const run = <A>(effect: Effect.Effect<A, DbError, Database>) =>
      effect.pipe(Effect.provideService(Database, database), Effect.orDie);

    const find = (projectId: ProjectId, employeeId: EmployeeId) =>
      run(
        query((db) =>
          db.select().from(projectMembers).where(memberOf(projectId, employeeId)).limit(1),
        ),
      ).pipe(Effect.map((rows) => Option.fromNullable(rows[0]).pipe(Option.map(toMember))));

    return {
      // ON CONFLICT DO NOTHING keeps the stored member (and a concurrent add's) as it is; no row
      // back means it was already there, so it is read and answered unchanged.
      add: (input) =>
        run(
          query((db) =>
            db
              .insert(projectMembers)
              .values({
                projectId: input.projectId,
                employeeId: input.employeeId,
                addedBy: input.addedBy,
              })
              .onConflictDoNothing()
              .returning(),
          ),
        ).pipe(
          Effect.flatMap(
            ([row]): Effect.Effect<MemberAdded> =>
              row !== undefined
                ? Effect.succeed({ member: toMember(row), changed: true })
                : find(input.projectId, input.employeeId).pipe(
                    Effect.map((existing) => {
                      if (Option.isNone(existing)) {
                        throw new Error('project member INSERT conflicted but no row was found');
                      }
                      return { member: existing.value, changed: false };
                    }),
                  ),
          ),
        ),
      remove: (projectId, employeeId) =>
        run(
          query((db) =>
            db.delete(projectMembers).where(memberOf(projectId, employeeId)).returning(),
          ),
        ).pipe(Effect.map((rows) => Option.fromNullable(rows[0]).pipe(Option.map(toMember)))),
      listByProject: (projectId) =>
        run(
          query((db) =>
            db
              .select()
              .from(projectMembers)
              .where(eq(projectMembers.projectId, projectId))
              .orderBy(asc(projectMembers.addedAt), asc(projectMembers.employeeId)),
          ),
        ).pipe(Effect.map((rows) => rows.map(toMember))),
      listByProjects: (projectIds) =>
        projectIds.length === 0
          ? Effect.succeed([])
          : run(
              query((db) =>
                db
                  .select()
                  .from(projectMembers)
                  // The PK leads with project_id, so this reads the index.
                  .where(inArray(projectMembers.projectId, [...projectIds]))
                  .orderBy(
                    asc(projectMembers.projectId),
                    asc(projectMembers.addedAt),
                    asc(projectMembers.employeeId),
                  ),
              ),
            ).pipe(Effect.map((rows) => rows.map(toMember))),
      isMember: (projectId, employeeId) =>
        find(projectId, employeeId).pipe(Effect.map(Option.isSome)),
      listProjectsOf: (employeeId) =>
        run(
          query((db) =>
            db
              .select({ projectId: projectMembers.projectId })
              .from(projectMembers)
              .where(eq(projectMembers.employeeId, employeeId)),
          ),
        ).pipe(Effect.map((rows) => rows.map((row) => ProjectId.make(row.projectId)))),
    };
  }),
);
