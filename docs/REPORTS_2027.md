# Report cards: how they work, what was found, what changed (January 2027)

No database change. Everything new is kept in rows that already existed: `school_settings`
(key `report_setup_v1`), `dvcf_documents` (designs) and the scoring models of CAFE.

## The path of a report

1. Marks: `class_results`, one row per learner, subject and exam.
2. Making a report: `src/lib/snapshots/generator.ts` reads the marks (`queries.ts`), applies the school's
   report setup (`apply-setup.ts`), works out totals and places (`ranker.ts`) and freezes the answer as JSON.
3. Showing it: `print-state.ts` adds corrections, `adapter/toDRCEDataContext.ts` prepares the values,
   `components/drce/DRCEDocumentRenderer.tsx` draws the design.
4. Designer, preview, print page and PDF all use that one renderer. The PDF is the print page, printed by Chromium.

A report already made never changes. New rules count from the next time a report is made.

## Report setup (`/reports/setup`)

A profile says, for some learners: which subjects, how the final mark is made, which grading scale, how the
aggregate or points are counted, what to print for a missing mark, and which design. It can aim at a kind of
report, programme, curriculum, class, stream or exam. The narrowest profile wins. A learner no profile fits
gets the report exactly as before. A new profile starts switched off.

Ready sets (`src/lib/reports/report-presets.ts`) and designs (`src/lib/drce/curriculum-templates.ts`):
nursery, primary, O-Level aggregates, O-Level A to E, O-Level as NCDC printed in 2022, A-Level points,
A-Level A to E, theology. All can be edited. Scales already in the school are reused, not copied.

Fees and attendance are off until a school ticks them. Fees are read by `report-setup.server.ts` from the
learner's own fee records on the day the report is made. They are never sent to the public checking link.

## Designer: one small part

Click a section, then a word in it. The box "One small part" changes only that word or column: words, hide,
size, bold, colour, background, side, spacing, border. Double click writes in place. Stored in
`section.frame.parts`, by keys such as `total:label`, `head:<column>`, `label:<field>`. A design without
`parts` draws exactly the same page as before.

The learner panel has five layouts and a real code: QR that opens the checking page, Code 128 barcode, or a
QR of the student number. The old bars stay on old designs, but no scanner can read them.

## Faults found and fixed

- Learners with no stream were ranked as if they shared one.
- A missing mark could count as zero in some totals; now it stays missing.
- The preview, the browser's print and the PDF used different page rules.
- The public checking link returned the whole class's report data. It now returns one learner, without fees or the audit part.
- A link for a whole class could be opened by anyone who had it. It no longer opens.
- Reports without teacher initials printed the invented initials "BJM".
- Database ids arrive as text, so rules by class or subject could silently not match. They are compared safely now, and ten other checks of the same kind in the server were corrected.

## Where the school rules come from

Read directly:

- NCDC sample Term Three report card, 2022: https://ncdc.go.ug/wp-content/uploads/2024/02/NCDC-Sample_Term_Three_Report_Card-2022.pdf
- NCDC assessment framework for Advanced Secondary, 2026: https://ncdc.go.ug/wp-content/uploads/2026/07/ASSESSMENT-FRAMEWORK-FOR-ADVANCED-SECONDARY-CURRICULUM-2026_Web-file.pdf
- Order of words on cards schools print: https://shulekeeper.com/templates/

Not settled by an official source we could open (uneb.ac.ug did not answer), so each is a setting, not a rule:

- percentages for O-Level A to E,
- percentages for A-Level A to E in a school's own exams,
- PLE divisions,
- the words and marks for theology grades.

## Tests

`npm run test:drce`, `npm run test:snapshots` (includes report setup), `npm run test:i18n`. All learners in
the tests are made up. The live database was not used, so a first report on real marks should be looked at by the school.

## Putting pieces anywhere

Every block made of several pieces lets each piece be grabbed on the page: the school header (logo, name,
Arabic name, address, contacts, numbers), learner details (each field, photo, code), comments, signatures,
figure cards and the assessment line. Code: `src/components/drce/sections/Loose.tsx` (drawing),
`editor/stage/Stage.tsx` (dragging, guides, corner resize, arrow keys, Delete).

- The places are stored in `section.frame.loose`, with the height in `looseH`. Without them a block draws exactly as before.
- The first drag stores the place of every piece of that block, so nothing else jumps.
- Print and PDF draw from the same places. Marks used for dragging never reach the printed page.
- A moved block is never cut in half between two sheets.
- "Put every part back in line" removes the places.

Settings with up to eight choices are buttons. Drop-down lists stay only for long or growing lists (data fields, templates).

`theme.fitPage` ("Fit each report on one sheet", Design tab) makes a long report a little smaller, down to 60%, so it stays on one sheet. Off by default.

A PDF is refused when the report page was replaced by the sign-in page; before, the sign-in page was saved as if it were the report.

## Reports opened without a staff sign-in (QR check, parents)

Found while testing and fixed: the QR check and the portal's report list read a column the table does not have
(`created_at` instead of `generated_at`), the print page needed a staff sign-in, and the parents' PDF came out empty for
classes other than the first. The print page now opens with a QR token or `parent=1`; it holds no data itself. Marks still
come only from `/api/verify/<token>/…` (one learner, no fees) and `/api/portal/…` (linked children only).
When the check cannot be made, the page says so and no longer calls the report unrecognised.
