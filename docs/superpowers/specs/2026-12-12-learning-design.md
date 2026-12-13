# Обучение — design

Date: 2026-12-12

## Intent

Worklyn needs a working learning section so HR can raise employee qualification, employees can study assigned courses themselves, and managers can watch progress. The section is new. The page structure follows the ready Обучение section of the second platform (FBDG admin). Records from that platform are not copied. Worklyn owns the data, the employee study screen, and the progress math.

The user confirmed this scope and these corrections.

## Goals

- HR manages courses, lessons, assignment, progress, certificates, and the training schedule.
- An employee studies only courses assigned to them and sees their own result.
- A manager sees progress of employees inside their access scope and does not edit courses.
- A course counts as completed only when every required lesson is viewed and every required test is at or above its pass score.
- Progress, average score, completion counts, and a division breakdown are stored in Worklyn.
- Large lesson videos upload in parts. Storage failure stops the upload with a clear error.

## Non-goals

- AI-тренажёр stays out. Аттестация is a separate section: `docs/superpowers/specs/2026-12-12-attestation-design.md`.
- Виды образования (`/catalog/education-types`) stays a dictionary and is not this module.
- Trip reason `TRAINING` and work schedules stay unrelated.
- No copy of FBDG courses, students, progress, certificates, or schedule rows.
- FBDG stays read-only. No write, assign, publish, or notify call against it.
- Mobile app routes stay unchanged in this release.
- Sales and attendance KPIs are not part of learning statistics.

## Constraints

- Stack stays NestJS, Next.js, Prisma, PostgreSQL, MinIO. No separate learning service.
- Existing nav `href` values are role-access grant keys and must not be renamed. New pages get new hrefs. `scripts/check-nav-registry.js` must pass.
- UI language is Russian. Uzbek strings go into the existing dictionary (`apps/web/src/lib/i18n-uz-full.ts`). The word Обучение already maps to O‘qitish.
- Local API is `:3002`, web is `:3001`. Demo login is `/`.
- Current MinIO keys allow only `faces/` and `marks/`. Learning files need a new prefix and a separate read rule. The public file proxy must not treat a learning key as a face photo.
- Current uploads buffer the whole file in memory and cap photos at 8 MB and punch video at 12 MB. A 2 GB lesson video cannot use that path.
- PDF writing library is absent. `pdf-parse` only reads. Certificate PDF needs a writer library.
- Notifications already deliver in-app and, through `TelegramLinksService`, to a linked Telegram chat. A category that is switched off is skipped. An entity outside the known categories is always delivered.
- Employee identity is `users.meta.employeeId`, else the employee e-mail. `GET /api/me` already allows the employee role.
- Manager visibility uses `UserAccessScope`: at least one location, optional employee ids.
- Tenant admin and platform admin bypass page grants. Other roles see a new page only when that href is granted. Tenant admin and HR already bypass or hold HR write roles.

## Approaches

1. Native Worklyn module: HR pages, employee study, progress, certificates, training schedule. Chosen. Qualification, self-study, and statistics have to live in one system.
2. HR pages only, employees study elsewhere, HR types the result. Rejected. Monitoring and self-study would stay outside Worklyn.
3. A link from Worklyn to the second platform. Rejected. Worklyn would not own the data, and the second platform must stay unchanged.

## What gets built

New nav section **Обучение**, placed after **Графики работы**.

HR and tenant admin pages:

- `/learning/courses` — Курсы
- `/learning/courses/[id]` — course editor, same page grant family as the list
- `/learning/students` — Ученики
- `/learning/progress` — Прогресс
- `/learning/certificates` — Сертификаты
- `/learning/schedule` — Расписание тренингов

Employee pages, also granted to a manager who has a linked employee record:

- `/learning/my-courses` — Мои курсы
- `/learning/my-courses/[id]` — one assigned course
- `/learning/my-certificates` — own issued certificates
- `/learning/my-schedule` — visible training sessions

Manager also gets the HR progress page in read-only form, limited to scoped employees. The students page is read-only for a manager and limited to the same scope. Course edit, assignment write, certificate settings, and schedule write stay with platform admin, tenant admin, and HR.

Default page grants for a new company include these hrefs. For a company whose role access is already saved, the new hrefs stay hidden until an admin grants them, same as other new pages. The API still enforces the role rules above even when a page grant is on.

## Course and lesson

A course has title, description, category text, sort order, cover image, and status `draft` or `published`. A new course is a draft. An employee never sees a draft. Unpublish hides the course from employees and keeps progress and assignments.

A course contains ordered modules. A module contains ordered lessons. A course with no modules still may contain lessons in one implicit module titled «Модуль 1», so a short course does not need an extra empty step. Publishing is refused while any lesson title is empty or a lesson has neither a content block nor a test question.

Lesson editor tabs match the second platform and save together on **Сохранить урок**:

- Основное: title, required flag, pass score. Default pass score is 70. Required is on by default.
- Порядок блоков: order of video, presentation, and materials.
- Видео: MP4, WebM, or MOV, up to 2 GB.
- Презентация: PDF preferred, up to 50 MB. PPT and PPTX may be stored up to 50 MB. The employee viewer shows PDF in the page. PPT and PPTX are a download, with a note that PDF is preferred. Office Online is not used, because a local Worklyn file is not a public URL.
- Материалы: any file up to 50 MB each, plus an optional Markdown block.
- Тест: questions with one correct choice, points, and drag order. A new question stays in the editor until **Сохранить урок**.

Cover image is JPG or PNG, up to 10 MB.

Deleting a course that already has assignments is refused. HR archives it by leaving it draft after unpublish, or the builder may add `archived` with the same employee visibility as draft. Assignments of a draft stay, and employees cannot open them until the course is published again.

Publishing also requires at least one required lesson. A course with no required lesson cannot be published, cannot be assigned, and cannot complete itself or issue a certificate.

HR may edit a published course. Progress and the completed flag are recomputed from the current required lessons, current pass scores, and saved views and attempts. An already issued certificate stays, even if a later edit leaves that employee below the new completion rule. The progress page shows the recomputed percent.

## Assignment and students

The students list is active employees of the company. Filters: all employees, without assignments, assigned to one published course, division, and name search. Select-all applies to the filtered rows.

The assignment drawer shows courses already assigned to that employee and the published courses. Confirm stays off until at least one new course is checked. One employee and one course have one assignment. Assigning the same pair again does not create a second row and does not send a second notice.

Assignment creates an in-app notification for each linked login of that employee: title names the course, href opens `/learning/my-courses/[id]`. Telegram goes only when that login has a Telegram link. The notification entity is `learning`, in a new preference category **Обучение**. If the employee turned that category off, the in-app row and the Telegram message are both skipped, and the assignment itself still stands.

HR may remove an assignment. The progress rows stay in the database and disappear from the employee cabinet. An already issued certificate stays. Assigning that same course to the same employee again reactivates the same assignment, restores the saved progress in the cabinet, and sends one new notice.

An employee account with no linked employee record cannot study. The page says the employee record was not found.

## Study and completion

The employee opens an assigned published course, sees modules and lessons, and opens a lesson. Opening the lesson records that the lesson was viewed. A lesson with no test questions is complete when it has been viewed. A lesson with test questions is complete when it has been viewed and the best submitted attempt is at or above the pass score. Attempts may be repeated. The best score counts. A question score is the question points when the chosen option is correct, otherwise zero. The lesson score percent is earned points divided by total points. A lesson with no questions has no test score.

Course progress percent is completed required lessons divided by required lessons. Optional lessons appear in the course and do not change the percent. A course is completed only when every required lesson is complete. The stored completed flag and the progress percent use this same rule. The second platform example where a course was marked complete at 25% progress must not happen here.

Average score of a course for one employee is the average of best test percents on lessons that have questions. If the course has no questions, the average score is empty and the certificate score line is hidden for that issue.

Last activity is the latest view or attempt time.

HR progress for one course shows assigned count, completed count, completion percent, and average score. Per employee it shows lessons viewed, tests passed, progress percent, score, and last activity. A division breakdown uses `Employee.divisionId`. An employee with no division sits in «Без подразделения».

## Certificates

One settings row per company, matching the second platform fields: title, subtitle, intro, text between the name and the course, organization, left signature, right signature, optional top-right note, show average score, score label, show certificate number, number prefix, colors, logo upload or logo URL, and a preview.

Saving settings does not issue certificates. **Тестовый PDF** renders the current settings with sample name and course and does not allocate a number.

A certificate is issued once, when the employee’s course first becomes completed. The number is prefix plus the next company sequence. Re-completion does not issue a second certificate. The employee can open and download the PDF from **Мои сертификаты**. HR can download the same issued PDF from the certificate page for that employee and course. The PDF contains the saved settings plus the employee name, course title, issue date, and, when the setting is on, the average score at issue time. Later score changes do not rewrite an issued certificate.

## Training schedule

This schedule is not a work schedule. A session has month, week number 1–5, weekday, date, time, location or team, required topic, and audience text. Default audience text is «Торговые представители».

HR uses three tabs: editor, Excel import, months. Import accepts `.xlsx` and `.xls`. A row missing the topic is rejected and the import report names the row. Import adds sessions. It does not delete sessions already stored for those months. A month created by a new session or by import stays hidden until HR shows it. Months can be shown or hidden. Employees see sessions only for months marked shown. A session is visible to an employee when the audience is empty or equals that employee’s position name. HR sees every month, including hidden ones.

## Files

Learning objects use keys `learn/{tenantId}/…`. The second path segment is the company id. Upload streams to MinIO in chunks and does not hold a 2 GB file in process memory. If MinIO is not ready, the upload is refused with a clear error. There is no data-URL fallback for learning files.

Read access:

- platform admin, tenant admin, and HR may read learning files of their company;
- a manager may read files of a course that is assigned to at least one employee in the manager’s scope, plus certificate logos;
- an employee may read files of a published course assigned to them, their own issued certificate, and the company logo used on that certificate.

The existing face and mark file rules stay as they are.

## API shape

New Nest module, tenant-scoped. HR writes under `/api/learning/...`. Employee study under `/api/me/learning/...`, resolved through the existing employee lookup. Manager progress reads use the same scope helper as other employee lists. Every write checks the role on the server.

## Calls made in this design

These were not stated by the user. They are written here so the build does not guess.

- A published course stays editable. Progress is recomputed. An issued certificate is not withdrawn.
- Re-assigning a removed course restores saved progress and sends one new notice.
- Publish requires at least one required lesson.
- Schedule import adds rows and does not replace a month. A new month starts hidden.

## Course pages

Approved 2026-12-12. The Worklyn shell stays. The course list is cards: cover, status, lesson count, publish control, and Уроки. The course page shows modules, lesson rows with content chips, and course analytics. A lesson opens on its own page with tabs Основное, Порядок блоков, Видео, Презентация, Материалы, Тест. Completion rules, progress math, and the ban on writing to the second platform stay. The second platform’s black buttons are not copied.

## Builder calls

Left to the builder, as long as the behavior above holds:

- exact Prisma model and column names, following existing `tenantId` and map conventions;
- chunk upload protocol, provided a failed chunk can be retried and the file is not fully buffered;
- PDF writer library;
- Excel column names, provided the session fields above import and a bad row is reported;
- page layout inside the current Worklyn shell, list, and drawer patterns.

## Verification

- Typecheck, the learning tests, and the nav registry check.
- A required lesson with a failed test leaves the course incomplete.
- A course with every required lesson viewed and every required test passed is complete, and progress is 100%.
- An employee cannot open a draft or an unassigned course.
- A manager cannot change a course and cannot see an employee outside the scope.
- Assignment notifies a linked login once.
- Upload above the limit is refused. Upload while storage is down is refused.
- Certificate PDF issues once after completion.
- No request in verification writes to the second platform.
