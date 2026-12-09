import type { ProjectListItem } from '@arv/contracts/projects';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRoutesStub } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { PATHS } from '~/shared/paths';
import { type Employee, PROJECT_MESSAGE, type ProjectActionResult } from '../project';
import { ProjectMembersDialog } from './project-members-dialog';

afterEach(cleanup);

const olena: Employee = {
  id: '01933b8e-0000-7000-8000-000000000301',
  fullName: 'Test User Olena',
  team: { id: '01933b8e-0000-7000-8000-000000000901', name: 'Platform' },
};
const iryna: Employee = {
  id: '01933b8e-0000-7000-8000-000000000302',
  fullName: 'Test User Iryna',
  team: null,
};
const unknownId = '01933b8e-0000-7000-8000-00000000ffff';

const atlas = (memberIds: string[]): ProjectListItem => ({
  id: '01933b8e-0000-7000-8000-000000000501',
  name: 'Atlas CRM',
  type: 'client',
  closeDate: null,
  status: 'open',
  createdAt: new Date('2026-10-31T09:00:00Z'),
  memberIds,
});

function renderDialog(
  props: {
    project: ProjectListItem;
    employees?: ReadonlyArray<Employee> | null;
    canManage?: boolean;
  },
  answer?: ProjectActionResult,
) {
  const forms: FormData[] = [];
  const Stub = createRoutesStub([
    {
      path: PATHS.projects,
      Component: () => (
        <ProjectMembersDialog
          project={props.project}
          employees={props.employees === undefined ? [olena, iryna] : props.employees}
          canManage={props.canManage ?? true}
          onOpenChange={() => {}}
        />
      ),
      action: async ({ request }) => {
        forms.push(await request.formData());
        return answer ?? null;
      },
    },
  ]);
  render(<Stub initialEntries={[PATHS.projects]} />);
  return forms;
}

const field = (form: FormData | undefined) =>
  form ? Object.fromEntries([...form.entries()].map(([k, v]) => [k, String(v)])) : undefined;

describe('ProjectMembersDialog (own-schedule-editing AC-11)', () => {
  it('lists members by name and team, an unknown id as «Unknown employee»', async () => {
    renderDialog({ project: atlas([olena.id, unknownId]) });
    const dialog = await screen.findByRole('dialog', { name: 'Members of Atlas CRM' });
    const list = within(dialog).getByRole('region', { name: /^Members/ });
    expect(within(list).getByText('Test User Olena')).toBeTruthy();
    expect(within(list).getByText('Platform')).toBeTruthy();
    expect(within(list).getByText(PROJECT_MESSAGE.unknownEmployee)).toBeTruthy();
    expect(within(list).getByRole('heading').textContent).toContain('2');
  });

  it('adds an employee found by name, offering only non-members', async () => {
    const forms = renderDialog(
      { project: atlas([olena.id]) },
      { ok: true, intent: 'add-member', projectId: atlas([]).id, employeeId: iryna.id },
    );
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'Members of Atlas CRM' });
    await user.type(within(dialog).getByLabelText('Add a member'), 'test user');
    const matches = within(dialog).getByRole('list', { name: 'Matching employees' });
    expect(within(matches).queryByText('Test User Olena')).toBeNull();
    await user.click(within(matches).getByRole('button', { name: 'Add Test User Iryna' }));
    await waitFor(() => expect(forms).toHaveLength(1));
    expect(field(forms[0])).toEqual({
      intent: 'add-member',
      projectId: atlas([]).id,
      employeeId: iryna.id,
    });
    await waitFor(() =>
      expect(within(dialog).getByRole('status').textContent).toBe('Test User Iryna added.'),
    );
  });

  it('says when no employee matches', async () => {
    renderDialog({ project: atlas([]) });
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'Members of Atlas CRM' });
    expect(within(dialog).getByText(/No members yet/)).toBeTruthy();
    await user.type(within(dialog).getByLabelText('Add a member'), 'nobody');
    expect(within(dialog).getByText('No employees match.')).toBeTruthy();
  });

  it('removes a member, and shows a refusal from the action', async () => {
    const forms = renderDialog(
      { project: atlas([olena.id]) },
      { ok: false, kind: 'error', error: PROJECT_MESSAGE.memberGone },
    );
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'Members of Atlas CRM' });
    await user.click(within(dialog).getByRole('button', { name: 'Remove Test User Olena' }));
    await waitFor(() => expect(forms).toHaveLength(1));
    expect(field(forms[0])).toMatchObject({ intent: 'remove-member', employeeId: olena.id });
    expect((await within(dialog).findByRole('alert')).textContent).toBe(PROJECT_MESSAGE.memberGone);
  });

  it('is read-only for a planner: no picker, no remove', async () => {
    renderDialog({ project: atlas([olena.id]), canManage: false });
    const dialog = await screen.findByRole('dialog', { name: 'Members of Atlas CRM' });
    expect(within(dialog).getByText('Test User Olena')).toBeTruthy();
    expect(within(dialog).queryByLabelText('Add a member')).toBeNull();
    expect(within(dialog).queryByRole('button', { name: /^Remove / })).toBeNull();
    expect(within(dialog).getByText(/needs the manage projects permission/)).toBeTruthy();
  });

  it('without the directory, shows members unnamed and no picker', async () => {
    renderDialog({ project: atlas([olena.id]), employees: null });
    const dialog = await screen.findByRole('dialog', { name: 'Members of Atlas CRM' });
    expect(within(dialog).getByText(/Could not load the employees/)).toBeTruthy();
    expect(within(dialog).getByText(PROJECT_MESSAGE.unknownEmployee)).toBeTruthy();
    expect(within(dialog).queryByLabelText('Add a member')).toBeNull();
  });
});
