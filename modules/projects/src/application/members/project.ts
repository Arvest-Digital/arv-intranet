import type { ProjectId } from '@arv/kernel';
import { Effect, Option } from 'effect';
import { ProjectNotFound } from '../../domain/errors';
import { ProjectRepository } from '../ports';

/** The project, or `ProjectNotFound`: members of an unknown project are never read or written. */
export const requireProject = (id: ProjectId) =>
  Effect.flatMap(ProjectRepository, (projects) => projects.findById(id)).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.fail(new ProjectNotFound({ id })),
        onSome: Effect.succeed,
      }),
    ),
  );
