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

Then: `/implement navbatdagisi` — next is **home / assistant** (remaining NAV).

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

## Done

| # | Section id | Label | Commit (tip of section) | Notes |
|---|------------|-------|-------------------------|-------|
| 1–10 | `employees` (+ early catalog) | Сотрудники / early pages | through ~`b6e03a9` / related | persons, gph, relatives, candidates, vacancies, etc. |
| 11–20 | `hr-docs` | Кадровые документы | `d9b9a10` | docs, transfers, name/wage changes, requests, absences, clearance, incidents |
| 21–27 | `org` | Оргструктура | `e8ec25d` | divisions, positions, grades, tariffs, career |
| 28–35 | `attendance` | Посещаемость | `73d101a` | journal, marks, problems, locations, tracking |
| 36–41 | `schedules` | Графики работы | `2c8f37f` | work-schedules, calendars, rosters, shifts |
| 42–47 | `requests` | Заявки | `406b295` | absence/schedule/roster/overtime/location/trips |
| 48–56 | `payroll` | Зарплата | `93f7e33` | periods, advances, timesheets, accruals, policies |
| 57–64 | `payments` | Начисления и выплаты | `7abcfda` (+ `c873407` smoke fix) | one-time/bonus/sales, gph-services, settlements, orders, loans, travel |
| 65–70 | `reports` | Отчёты | `1f90c6d` | hub + category tabs; `/api/reports/*` quick page-grant ACL |
| 71–75 | `analytics` | Аналитика | `2de5de9` | division-stats, year-summary, dismissal, personnel-changes/moves |
| 76–82 | `access` | Доступы | `3d7acfd` | overview, employees, users, roles, role-access, mobile, audit |
| 83–93 | `maintenance` | Устройства и интеграции | `901abc4` | devices, device-control, link, artix/iiko/billz(+sales), stubs |
| 94–101 | `communications` | Коммуникации | `e579036` | news, broadcasts, feedback, join-requests, telegram, punch-video, smtp, google-form |
| 102+ | `dictionaries` | Справочники | `c757cd7` | catalog dict pages + settings dict mutate by code; hire-exceptions; absence/time/dismissal types |
| 125+ | `settings` | Настройки | *(this commit)* | system/quickstart/org/payroll/account/person-docs/photos; catalog builders; settings dict mutate (banks/coa/…) |

Also on branch (not ACL harden): `794965a` Face Recognition best-of-all plan.

**Latest ACL tip:** settings #125+.

## Next (not started)

| Order | Section id | Label | Pages to harden |
|-------|------------|-------|-----------------|
| **NEXT** | home / assistant | Дашборд / AI | remaining NAV outside sidebar sections (if any) + `/dashboard`, `/ai-assistant` |

## Useful smoke scripts (pattern)

- Section pages: `npm run smoke:pages-NN-…`
- Deep: `…-payments-deep`, `…-reports-deep`, `…-analytics-deep`, `…-access-deep`, `…-maintenance-deep`, `…-communications-deep`, `…-dictionaries-deep`, `…-settings-deep`
- API tests: `npm test -w @hr-hub/api`
- Local servers: API `:3002`, web `:3001`

## Prod readiness (honest)

- **Demo/ACL solid** for hardened #1–#125+ (through settings) when verified live.
- **Not full prod:** home / assistant remaining; staging; multi-role browser E2E; other `/api/catalog/analytics/*` report endpoints still role-only outside nav sections.

## Do not commit with ACL work

Local dirty often present and **unrelated**: office-link binaries/icons, seasons assets, mobile, `.env.vps.example`, prisma/ai unrelated edits, `.agents`/`.cursor` skill copies. Leave them out of ACL commits unless explicitly requested.
