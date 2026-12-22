import { Layer } from 'effect';
import { SchedulingApiLive } from './application/scheduling-api';
import { DrizzleAllocationRepositoryLive } from './infrastructure/drizzle-allocation-repository';
import { DrizzleAllocationHistoryRepositoryLive } from './infrastructure/drizzle-history-repository';
import { DrizzleImportRunRepositoryLive } from './infrastructure/drizzle-import-run-repository';
import { DrizzleTimeEntryRepositoryLive } from './infrastructure/drizzle-time-entry-repository';

// org's and projects' ports, implemented here and wired by the host (ADR-0007). Each requires
// scheduling's repositories, `OrgApi`, `ProjectsApi` and `Today`.
export { ProjectClosingHookLive } from './application/project-closing-hook';
export { ScheduleReflowHookLive } from './application/schedule-reflow-hook';

const RepositoriesLive = Layer.mergeAll(
  DrizzleAllocationRepositoryLive,
  DrizzleAllocationHistoryRepositoryLive,
  DrizzleImportRunRepositoryLive,
  DrizzleTimeEntryRepositoryLive,
);

/**
 * Everything the scheduling module provides: the facade and its Drizzle repositories. Requires
 * `Database` and `Today`.
 */
export const SchedulingModuleLive = SchedulingApiLive.pipe(Layer.provideMerge(RepositoriesLive));
