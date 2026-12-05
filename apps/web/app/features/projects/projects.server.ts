import type { OrgRoutes, ProjectsRoutes } from '@arv/api';
import { EmployeeDirectory, type EmployeeRef } from '@arv/contracts/org';
import {
  Project,
  type ProjectListItem,
  ProjectPage,
  type ProjectType,
} from '@arv/contracts/projects';
import { PAGE_LIMIT_MAX } from '@arv/contracts/shared';
import { Schema } from 'effect';
import { hc } from 'hono/client';
import { API_BASE_URL, type ApiResult, bindingFetch, failure } from '../../shared/lib/api.server';

const decodePage = Schema.decodeUnknownSync(ProjectPage);
const decodeProject = Schema.decodeUnknownSync(Project);
const decodeDirectory = Schema.decodeUnknownSync(EmployeeDirectory);

/**
 * Projects API calls for loaders and actions. `sessionToken` is forwarded as
 * `Authorization: Bearer`. Responses are decoded with the contract schemas.
 */
export function projectsGateway(api: Fetcher, sessionToken: string | null) {
  const client = hc<ProjectsRoutes>(API_BASE_URL, { fetch: bindingFetch(api, sessionToken) });
  const org = hc<OrgRoutes>(API_BASE_URL, { fetch: bindingFetch(api, sessionToken) });

  return {
    /**
     * Every project the viewer may see, by name (projects number in the hundreds at most). Leave
     * projects are left out for viewers who may not see leave reasons (AC-29). Each carries its
     * members' ids (own-schedule-editing T12).
     */
    async listProjects(): Promise<ApiResult<ReadonlyArray<ProjectListItem>>> {
      const items: ProjectListItem[] = [];
      let after: string | undefined;
      for (;;) {
        const res = await client.projects.$get({
          query: { limit: PAGE_LIMIT_MAX, ...(after ? { after } : {}) },
        });
        if (!res.ok) return failure(res, 'Could not load the projects');
        const page = decodePage(await res.json());
        items.push(...page.items);
        if (!page.hasNext || !page.nextCursor) return { ok: true, value: items };
        after = page.nextCursor;
      }
    },

    /** Creates an open project (AC-23); a name an open project has answers 409 (AC-24). */
    async createProject(input: {
      readonly name: string;
      readonly type: ProjectType;
    }): Promise<ApiResult<Project>> {
      const res = await client.projects.$post({ json: input });
      if (!res.ok) return failure(res, 'Could not create the project');
      return { ok: true, value: decodeProject(await res.json()) };
    },

    /**
     * Sets the close date (AC-25). Allocations it would trim or remove answer 409 with the list
     * until it is resent with `confirm: true`; without manage-projects it answers 403 (AC-26).
     */
    async closeProject(
      projectId: string,
      input: { readonly closeDate: string; readonly confirm?: boolean },
    ): Promise<ApiResult<Project>> {
      const res = await client.projects[':projectId'].close.$post({
        param: { projectId },
        json: { closeDate: input.closeDate, confirm: input.confirm === true },
      });
      if (!res.ok) return failure(res, 'Could not close the project');
      return { ok: true, value: decodeProject(await res.json()) };
    },

    /**
     * Every employee as id, name and team (own-schedule-editing open question 8): the members
     * dialog's picker and names. Without manage-projects, edit-allocations or
     * manage-employee-records the api answers 403.
     */
    async listEmployeeDirectory(): Promise<ApiResult<ReadonlyArray<EmployeeRef>>> {
      const res = await org.org['employee-directory'].$get();
      if (!res.ok) return failure(res, 'Could not load the employees');
      return { ok: true, value: decodeDirectory(await res.json()).items };
    },

    /** Adds a member (AC-11); someone already a member answers 201 unchanged. */
    async addMember(projectId: string, employeeId: string): Promise<ApiResult<void>> {
      const res = await client.projects[':projectId'].members.$post({
        param: { projectId },
        json: { employeeId },
      });
      if (!res.ok) return failure(res, 'Could not add the member');
      return { ok: true, value: undefined };
    },

    /** Removes a member (AC-11); their allocations stay. */
    async removeMember(projectId: string, employeeId: string): Promise<ApiResult<void>> {
      const res = await client.projects[':projectId'].members[':employeeId'].$delete({
        param: { projectId, employeeId },
      });
      if (!res.ok) return failure(res, 'Could not remove the member');
      return { ok: true, value: undefined };
    },
  };
}
