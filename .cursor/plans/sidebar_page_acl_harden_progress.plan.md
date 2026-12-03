# Sidebar page ACL harden — continuity plan

**Branch:** `feature/sidebar-reports-access`  
**Updated:** 2026-12-03  
**Resume command:** `/implement navbatdagisi` (harden next full `NAV_SECTIONS` section)

## How to resume on another machine

```bash
git fetch origin
git checkout feature/sidebar-reports-access
git pull
```

Then: `/implement navbatdagisi` — next section is **`reports` / «Отчёты»**.

## Harden bar (do not change)

For each page in a section:

1. Pure `*-access.ts` + `*-access.spec.ts` (page grant read; managers read / HR mutate unless product differs)
2. API: SettingsService `getMyAccess` grants + controller / `PAGE_HARDENED` guards
3. Web UI: `canWrite` on mutate actions (`role-access` where needed)
4. Smoke script(s) + root `package.json` scripts + section `*-deep-verify` when useful
5. Register unit specs in `apps/api/package.json` `test`
6. Verify: `npm test -w @hr-hub/api`, api+web `tsc --noEmit`, page + deep smokes
7. Commit on this branch (push when asked)

Source of truth for nav order: `apps/web/src/lib/nav-registry.ts` → `NAV_SECTIONS`.

## Done (pushed through payments)

| # | Section id | Label | Commit (tip of section) | Notes |
|---|------------|-------|-------------------------|-------|
| 1–10 | `employees` (+ early catalog) | Сотрудники / early pages | through ~`b6e03a9` / related | persons, gph, relatives, candidates, vacancies, etc. |
| 11–20 | `hr-docs` | Кадровые документы | `d9b9a10` | docs, transfers, name/wage changes, requests, absences, clearance, incidents |
| 21–27 | `org` | Оргструктура | `e8ec25d` | divisions, positions, grades, tariffs, career |
| 28–35 | `attendance` | Посещаемость | `73d101a` | journal, marks, problems, locations, tracking |
| 36–41 | `schedules` | Графики работы | `2c8f37f` | work-schedules, calendars, rosters, shifts |
| 42–47 | `requests` | Заявки | `406b295` | absence/schedule/roster/overtime/location/trips |
| 48–56 | `payroll` | Зарплата | `93f7e33` | periods, advances, timesheets, accruals, policies |
| 57–64 | `payments` | Начисления и выплаты | *(this commit)* | one-time/bonus/sales accruals, gph-services, settlements, payment-orders, loans, travel-expenses |

Also on branch (not ACL harden): `794965a` Face Recognition best-of-all plan.

**Latest ACL tip:** payments #57–#64 (Начисления и выплаты).

## Next (not started)

| Order | Section id | Label | Pages to harden |
|-------|------------|-------|-----------------|
| **NEXT** | **`reports`** | **Отчёты** | `/reports` + category tabs |
| | `analytics` | Аналитика | division-stats, year-summary, dismissal, personnel-changes |
| | `access` | Доступы | access overview, employees, users, roles, mobile, audit |
| | `maintenance` | Устройства и интеграции | devices, device-control/link, artix/iiko/billz, stub integrations |
| | `communications` | Коммуникации | news, broadcasts, feedback, … |
| | (remaining) | справочники / settings / home / assistant | finish whatever remains in `NAV_SECTIONS` after the above |

Page numbering after payments continues at **#65+** inside `reports`.

## Useful smoke scripts (pattern)

- Section pages: `npm run smoke:pages-NN-…`
- Deep: `smoke:pages-hr-docs-deep`, `smoke:pages-org-deep`, `smoke:pages-attendance-deep`, `smoke:pages-schedules-deep`, `smoke:pages-requests-deep`, `smoke:pages-payroll-deep`, `smoke:pages-payments-deep`
- API tests: `npm test -w @hr-hub/api`
- Local servers: API `:3002`, web `:3001` (`npm run dev` — nest watch may die with process-not-found; restart carefully)

## Prod readiness (honest)

- **Demo/ACL solid** for hardened #1–#64 (page grant + mutate smokes + units).
- **Not full prod:** remaining NAV sections; staging; multi-role browser E2E; nested form UX gaps; duplicated role Sets.
- Live page/deep smokes for payments need API up on `:3002` with demo users.

## Do not commit with ACL work

Local dirty often present and **unrelated**: office-link binaries/icons, seasons assets, mobile, `.env.vps.example`, prisma/ai unrelated edits, `.agents`/`.cursor` skill copies. Leave them out of ACL commits unless explicitly requested.
