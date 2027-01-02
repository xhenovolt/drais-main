/**
 * Cuts a saved report down to the learners a reader may see, before it leaves
 * the server. One list of per-learner parts, used by the parent portal and by
 * the public QR link, so a new part cannot be forgotten in one of them.
 * Pure: no database.
 */
type Loose = Record<string, any>;

/** Top-level parts kept by learner number. */
const BY_LEARNER = ['customValues', 'genericSkills', 'projects', 'exams', 'fees', 'attendance'] as const;

export function pruneToLearners(snapshot: Loose, allowed: ReadonlySet<number>, opts: { fees: boolean }): void {
  const only = (m: unknown) => (m && typeof m === 'object' ? Object.fromEntries(Object.entries(m as Loose).filter(([k]) => allowed.has(Number(k)))) : m);
  if (Array.isArray(snapshot.classes)) {
    snapshot.classes = snapshot.classes
      .map((c: Loose) => ({ ...c, students: (Array.isArray(c.students) ? c.students : []).filter((s: Loose) => allowed.has(Number(s.studentDbId))) }))
      .filter((c: Loose) => c.students.length);
  }
  for (const key of BY_LEARNER) if (snapshot[key]) snapshot[key] = only(snapshot[key]);
  if (snapshot.setup?.learners) snapshot.setup = { ...snapshot.setup, learners: only(snapshot.setup.learners) };
  // A link printed on paper can be scanned by anyone who finds it: no money on it.
  if (!opts.fees) delete snapshot.fees;
  // Names every learner of the class with their marks: staff only.
  delete snapshot.audit;
}
