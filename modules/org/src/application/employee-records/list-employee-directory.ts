import { Permission } from '@arv/kernel';
import { Effect } from 'effect';
import { MANAGE_EMPLOYEE_RECORDS } from '../../permissions';
import { requireAnyPermission } from '../access';
import { EmployeeRecordRepository } from '../ports';
import { type EmployeeRef, employeeRefs } from './views';

/**
 * Who may read the employee directory (own-schedule-editing open question 8, ruling (a)): record
 * maintenance, project-member management (the members dialog's picker and names) and the planners
 * who see those members read-only. The foreign keys are spelled out here because org imports
 * neither projects nor scheduling. A renamed key fails closed. See TODO.md.
 */
export const EMPLOYEE_DIRECTORY_READERS = [
  MANAGE_EMPLOYEE_RECORDS,
  Permission.make('projects:manage-projects'),
  Permission.make('scheduling:edit-allocations'),
] as const;

const byName = (a: EmployeeRef, b: EmployeeRef) =>
  a.fullName.localeCompare(b.fullName, 'en', { sensitivity: 'base' }) ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Every employee record as a ref (id, full name, team), by name. Nothing else: no employment
 * dates, contract or login, so nothing here needs redacting (sad §8 Visibility). Missing all of
 * `EMPLOYEE_DIRECTORY_READERS` → `PermissionDenied`, nothing read.
 */
export const listEmployeeDirectory = Effect.gen(function* () {
  yield* requireAnyPermission(EMPLOYEE_DIRECTORY_READERS);
  const records = yield* EmployeeRecordRepository;
  const all = yield* records.list();
  const refs = yield* employeeRefs(all.map((r) => r.id));
  return [...refs.values()].sort(byName);
});
