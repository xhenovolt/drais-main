import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planLearnerContacts, saveLearnerContacts, ownContactPerson } from '../learner-contacts.ts';

/** Answers queries by the first matching pattern and records what ran. */
const fakeConn = (answers = []) => {
  const ran = []; let id = 100;
  return { ran, execute: async (sql, args) => {
    ran.push({ sql: sql.replace(/\s+/g, ' ').trim(), args });
    const hit = answers.find(([re]) => re.test(sql));
    return [hit ? hit[1] : /^\s*SELECT/.test(sql) ? [] : { insertId: ++id }];
  } };
};

test('names, phones and roles are kept', () => {
  const [m, g] = planLearnerContacts([
    { contact_type: 'mother', name: ' NAKATO  AMINA SARAH ', contact: '0700 000 001', occupation: 'Nurse' },
    { contact_type: 'guardian', name: 'OKELLO', contact: '0700000002', is_primary: 1 },
  ]);
  assert.deepEqual([m.firstName, m.lastName, m.phone, m.relationship, m.occupation, m.isPrimary], ['NAKATO', 'AMINA SARAH', '0700 000 001', 'Mother', 'Nurse', false]);
  assert.deepEqual([g.firstName, g.lastName, g.isPrimary], ['OKELLO', '', true]);
});

test('one person entered twice is saved once; two people sharing a phone stay two', () => {
  const same = planLearnerContacts([
    { contact_type: 'guardian', name: 'Okello John', contact: '0700-000-002', is_primary: 1 },
    { contact_type: 'next_of_kin', name: 'OKELLO JOHN', contact: '0700000002', relationship: 'Uncle' },
  ]);
  assert.equal(same.length, 1);
  assert.equal(same[0].relationship, 'Guardian, Uncle');
  assert.equal(planLearnerContacts([{ contact_type: 'mother', name: 'A B', contact: '1' }, { contact_type: 'father', name: 'C D', contact: '1' }]).length, 2);
});

test('exactly one primary contact, and one who can be called', () => {
  const p = planLearnerContacts([
    { contact_type: 'mother', name: 'A', contact: '1', alive_status: 'deceased' },
    { contact_type: 'father', name: 'B', contact: '2' },
    { contact_type: 'guardian', name: 'C', is_primary: 1 },
  ]);
  assert.deepEqual(p.map(x => x.isPrimary), [false, true, false]);
});

test('bad input is ignored', () => {
  for (const x of [undefined, null, '', {}, [null, 'x', 3]]) assert.deepEqual(planLearnerContacts(x), []);
});

test('each contact gets a person of their own, linked to the learner', async () => {
  const c = fakeConn();
  await saveLearnerContacts(c, 7, 50, [{ contact_type: 'guardian', name: 'OKELLO JOHN', contact: '0700000002', is_primary: 1 }]);
  const [find, person, contact, link] = c.ran;
  assert.match(find.sql, /c\.school_id = \?/); assert.equal(find.args[0], 7);
  assert.deepEqual(person.args, [7, 'OKELLO', 'JOHN', '0700000002']);
  assert.equal(contact.args[1], 101);
  assert.deepEqual(link.args, [50, 102, 'Guardian', 1]);
});

test('a parent already on file is linked, not copied; another name on that phone is not reused', async () => {
  const onFile = [[/FROM contacts c JOIN people/, [{ id: 9, first_name: 'Okello', last_name: 'John' }]]];
  const same = fakeConn(onFile);
  await saveLearnerContacts(same, 7, 50, [{ name: 'OKELLO JOHN', contact: '0700000002' }]);
  assert.equal(same.ran.length, 2); assert.equal(same.ran[1].args[1], 9);
  const other = fakeConn(onFile);
  await saveLearnerContacts(other, 7, 50, [{ name: 'AKELLO MARY', contact: '0700000002' }]);
  assert.ok(other.ran.some(q => /INSERT INTO people/.test(q.sql)));
});

test("an older contact pointing at the learner gets its own person before it is edited", async () => {
  const old = fakeConn([[/FROM students WHERE person_id/, [{ id: 50 }]]]);
  assert.equal(await ownContactPerson(old, 7, 9, 40), 101);
  assert.deepEqual(old.ran.at(-1).args, [101, 9, 7]);
  assert.equal(await ownContactPerson(fakeConn(), 7, 9, 40), 40);
});
