// Tests for next-version.mts: commit parsing and the semver rule. `pnpm test:scripts`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyBump, bumpFor, isReleaseCommit, parseCommit } from './next-version.mts';

const c = (subject: string, body = '') => parseCommit('abc1234', subject, body);

test('parses type, scope and subject', () => {
  assert.deepEqual(c('feat(identity): add user search'), {
    sha: 'abc1234',
    type: 'feat',
    scope: 'identity',
    breaking: false,
    subject: 'add user search',
  });
  assert.equal(c('ci: deploy on tag').scope, null);
});

test('breaking change from ! or a BREAKING CHANGE footer', () => {
  assert.equal(c('feat(api)!: drop v1 routes').breaking, true);
  assert.equal(c('refactor(db): new pool', 'BREAKING CHANGE: Database tag renamed').breaking, true);
  assert.equal(c('fix(web): typo', 'mentions breaking change in prose').breaking, false);
});

test('a subject that is not a Conventional Commit is kept as type other', () => {
  assert.equal(c('Merge stuff by hand').type, 'other');
});

test('chore(release) commits are recognised and skipped', () => {
  assert.equal(isReleaseCommit(c('chore(release): 0.1.1')), true);
  assert.equal(isReleaseCommit(c('chore(claude): skills')), false);
});

test('bump: feat → minor, fix/ci/docs only → patch', () => {
  assert.equal(bumpFor([c('fix(web): x'), c('ci: y')], '0.1.1'), 'patch');
  assert.equal(bumpFor([c('fix(web): x'), c('feat(org): y')], '0.1.1'), 'minor');
});

test('bump: a breaking change is MINOR while 0.x and MAJOR from 1.0.0', () => {
  assert.equal(bumpFor([c('feat(api)!: drop v1')], '0.4.2'), 'minor');
  assert.equal(bumpFor([c('feat(api)!: drop v1')], '1.4.2'), 'major');
});

test('applyBump', () => {
  assert.equal(applyBump('0.1.1', 'patch'), '0.1.2');
  assert.equal(applyBump('0.1.1', 'minor'), '0.2.0');
  assert.equal(applyBump('1.4.2', 'major'), '2.0.0');
  assert.throws(() => applyBump('1.x', 'patch'));
});
