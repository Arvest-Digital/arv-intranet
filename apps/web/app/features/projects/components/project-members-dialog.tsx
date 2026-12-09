import type { ProjectListItem } from '@arv/contracts/projects';
import { CircleAlertIcon, PlusIcon, SearchIcon, XIcon } from 'lucide-react';
import { useId, useState } from 'react';
import { useFetcher } from 'react-router';
import { Alert } from '~/shared/ui/alert';
import { Button } from '~/shared/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '~/shared/ui/dialog';
import { Input } from '~/shared/ui/input';
import { type Employee, PROJECT_MESSAGE, type ProjectActionResult } from '../project';

/** How many matches the picker lists at once; typing more narrows them. */
const PICKER_LIMIT = 8;

/**
 * A project's members (own-schedule-editing AC-11). Holders of manage-projects add people from
 * org's directory and remove them; planners see the list read-only. Members are named from the
 * directory (open question 8, ruling (a)); an id it doesn't know reads «Unknown employee».
 * `project` comes from the loader, so the list follows each save once the page revalidates.
 */
export function ProjectMembersDialog({
  project,
  employees,
  canManage,
  onOpenChange,
}: {
  project: ProjectListItem | null;
  /** org's directory, or null when it could not be loaded. */
  employees: ReadonlyArray<Employee> | null;
  canManage: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={project !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100vh-2rem)] overflow-y-auto sm:max-w-[480px]">
        {project ? (
          <MembersBody project={project} employees={employees} canManage={canManage} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function MembersBody({
  project,
  employees,
  canManage,
}: {
  project: ProjectListItem;
  employees: ReadonlyArray<Employee> | null;
  canManage: boolean;
}) {
  const fetcher = useFetcher<ProjectActionResult>();
  const [search, setSearch] = useState('');
  const id = useId();

  const byId = new Map((employees ?? []).map((e) => [e.id, e]));
  const nameOf = (employeeId: string) =>
    byId.get(employeeId)?.fullName ?? PROJECT_MESSAGE.unknownEmployee;
  const members = new Set(project.memberIds);

  const result = fetcher.state === 'idle' ? fetcher.data : undefined;
  const error = result && !result.ok && result.kind === 'error' ? result.error : null;
  const done =
    result?.ok && (result.intent === 'add-member' || result.intent === 'remove-member')
      ? `${nameOf(result.employeeId)} ${result.intent === 'add-member' ? 'added' : 'removed'}.`
      : '';
  const pending = fetcher.state !== 'idle' ? fetcher.formData?.get('employeeId') : null;

  const submit = (intent: 'add-member' | 'remove-member', employeeId: string) =>
    fetcher.submit({ intent, projectId: project.id, employeeId }, { method: 'post' });

  const query = search.trim().toLowerCase();
  const matches =
    query === ''
      ? []
      : (employees ?? []).filter(
          (e) => !members.has(e.id) && e.fullName.toLowerCase().includes(query),
        );

  const searchId = `${id}-search`;

  return (
    <div className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>Members of {project.name}</DialogTitle>
        <DialogDescription>
          {canManage
            ? 'Members can book their own work on this project from My Schedule.'
            : 'Members can book their own work on this project. Adding and removing members needs the manage projects permission.'}
        </DialogDescription>
      </DialogHeader>
      {error ? (
        <Alert variant="destructive">
          <CircleAlertIcon aria-hidden="true" />
          <p>{error}</p>
        </Alert>
      ) : null}
      {employees === null ? (
        <Alert>
          <CircleAlertIcon aria-hidden="true" />
          <p>Could not load the employees, so members are shown without names.</p>
        </Alert>
      ) : null}
      <p role="status" className="sr-only">
        {done}
      </p>

      {canManage && employees !== null ? (
        <div className="flex flex-col gap-2">
          <label htmlFor={searchId} className="font-medium">
            Add a member
          </label>
          <div className="relative">
            <SearchIcon
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              id={searchId}
              type="search"
              placeholder="Search employees…"
              className="pl-8"
              autoComplete="off"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          {query === '' ? null : matches.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">No employees match.</p>
          ) : (
            <ul aria-label="Matching employees" className="flex flex-col">
              {matches.slice(0, PICKER_LIMIT).map((employee) => (
                <li
                  key={employee.id}
                  className="flex items-center gap-2 rounded-sm py-1 pl-2 hover:bg-accent"
                >
                  <PersonName employee={employee} />
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Add ${employee.fullName}`}
                    disabled={pending === employee.id}
                    onClick={() => submit('add-member', employee.id)}
                  >
                    <PlusIcon aria-hidden="true" />
                    Add
                  </Button>
                </li>
              ))}
              {matches.length > PICKER_LIMIT ? (
                <li className="py-1 pl-2 text-[13px] text-muted-foreground">
                  {matches.length - PICKER_LIMIT} more — type more of the name.
                </li>
              ) : null}
            </ul>
          )}
        </div>
      ) : null}

      <section aria-labelledby={`${id}-members`} className="flex flex-col gap-2">
        <h3 id={`${id}-members`} className="font-medium">
          Members <span className="num font-normal text-muted-foreground">· {members.size}</span>
        </h3>
        {members.size === 0 ? (
          <p className="text-muted-foreground">
            No members yet{canManage ? '. Search above to add one.' : '.'}
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
            {project.memberIds.map((employeeId) => {
              const employee = byId.get(employeeId);
              const name = nameOf(employeeId);
              return (
                <li key={employeeId} className="flex min-h-10 items-center gap-2 py-1 pr-1 pl-3">
                  {employee ? (
                    <PersonName employee={employee} />
                  ) : (
                    <span className="grow text-muted-foreground">{name}</span>
                  )}
                  {canManage ? (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Remove ${name}`}
                      disabled={pending === employeeId}
                      onClick={() => submit('remove-member', employeeId)}
                    >
                      <XIcon aria-hidden="true" />
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        {canManage ? (
          <p className="text-xs text-muted-foreground">
            Removing a member keeps their allocations; it only stops new ones.
          </p>
        ) : null}
      </section>

      <DialogFooter>
        <DialogClose render={<Button variant="outline" />}>Done</DialogClose>
      </DialogFooter>
    </div>
  );
}

function PersonName({ employee }: { employee: Employee }) {
  return (
    <span className="flex min-w-0 grow flex-col">
      <span className="truncate">{employee.fullName}</span>
      {employee.team ? (
        <span className="truncate text-xs text-muted-foreground">{employee.team.name}</span>
      ) : null}
    </span>
  );
}
