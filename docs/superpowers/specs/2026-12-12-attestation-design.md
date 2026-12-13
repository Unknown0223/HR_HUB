# Аттестация — design

Date: 2026-12-12

## Intent

Worklyn needs a working attestation section. Page structure follows the second platform’s Аттестация section: exams, assignment, and results. Records from that platform are not copied. Worklyn owns exams, attempts, monthly scores, and review.

## Goals

- HR creates monthly and quarterly exams with blocks and six question types.
- HR assigns an active exam to employees, with an optional deadline. The assignment page lists current assignments with status and lets HR remove an assignment.
- An employee takes only their own assignment, answers save during the attempt, a timer finishes the attempt, and a failed attempt can be retaken.
- Text and video answers wait for HR review. The result appears after review.
- Results show a monthly score grid and finished test answers. A manager reads only employees inside their access scope.
- Monthly scores accept a template, Excel import, report export, and a year clear. The grid does not take a hand-entered month score. A month with no imported score is filled from the average of finished monthly tests in that month and marked as a test score. An imported score stays. The quarter column shows the latest finished quarterly test in the selected quarter.

## Non-goals

- AI-тренажёр stays out.
- Виды образования stays a dictionary.
- No copy of second-platform exams, questions, scores, or assignments.
- The second platform stays read-only.
- Mobile routes stay unchanged.
- Work schedules stay unrelated.

## Rules

- Pass when the scored percent is at or above the exam pass score.
- Monthly average ignores empty months and skipped months.
- A new year starts with empty months.
- Exam write, assignment, import, year clear, and review stay with platform admin, tenant admin, and HR.
- Attestation files use keys `attest/{tenantId}/…`.
- A video answer is a video file up to 200 MB. One answer may hold up to 3 videos.

## Pages

- HR: `/attestation/exams`, `/attestation/exams/[id]`, `/attestation/exams/[id]/questions/new`, `/attestation/exams/[id]/questions/[questionId]`, `/attestation/assign`, `/attestation/results`
- Employee and manager: `/attestation/my`, `/attestation/my/[assignmentId]`
- Manager also reads `/attestation/results`
