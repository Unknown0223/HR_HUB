# Face Recognition Best-of-All — тўлиқ режа

> **For agentic workers:** REQUIRED SUB-SKILL: Use `subagent-driven-development` (ёки `executing-plans`) task-by-task. Қадамлар checkbox (`- [ ]`) билан.

**Goal:** HR Hub face тизимини бозор талабига мос қилиш: Amazon/Azure каби содда API, ArcFace даражасида аниқлик, FaceTec даражасида анти-спуф (open PAD билан on-prem), маълумот ўз серверда, кейин алоҳида кутубхона сифатида қайта ишлатиш.

**Architecture:** Ҳозирги пайплайн сақланади (фото → детект → embedding → cosine → punch). DB’да embedding йўқ — фақат `FaceProfile` фотоси; модел алмашса қайта enroll шарт эмас, фақат модел + threshold + телефон reference refresh. Hikvision sync алоҳида канал — ўзгармайди. Янги қават: анти-спуф (PAD) мобилда ва API’da. Кейин `packages/face-match` ажратилади.

**Tech Stack:** NestJS `FaceMatchService`, ONNX (YuNet + ArcFace/buffalo), Flutter `FaceVerifier` + liveness, open PAD (MiniFASNet/Silent-Face услубидаги ONNX), `packages/*` workspace, Prisma `FaceProfile` (фото-only).

**Spec:** Шу суҳбатдаги қарор — best-of-all: ArcFace аниқлик + кучли liveness + on-prem + Verify API + пакет; cloud Amazon/Azure’га тўлиқ ўтиш йўқ; Onfido/iProov KYC йўқ.

**Қабул қилинган қарорлар (танловлар ёпиқ):**
- Cloud Rekognition/Azure Face — **мас** (lock-in/нарх/маълумот).
- Recognition апгрейд — **ArcFace оиласи ONNX** (InsightFace buffalo/webface услуби); commercial license gate режада алоҳида вазифа.
- Liveness — **FaceTec сотиб олмаймиз**; open-source PAD модел + мавжуд head-turn livenessни бирлаштирамиз (FaceTec даражасига яқинлаштириш, on-prem).
- Пакет — аввал API ичида соф интерфейс, кейин `packages/face-match`; Dart твин тестлар билан синхрон.

---

## Ҳозирги ҳолат (қисқа)

```mermaid
flowchart LR
  Mobile[Mobile_or_Kiosk] --> Live[HeadTurn_Liveness]
  Live --> Pre[OnDevice_SFace_Precheck]
  Pre --> API[POST_punch]
  API --> Match[YuNet_plus_SFace]
  Match --> Punch[Save_mark_plus_faceMatch]
  HR[HR_photo] --> Profile[FaceProfile_photo]
  Profile --> Match
  Profile --> Terminal[Hikvision_OfficeLink]
```

Асосий файллар:
- [`apps/api/src/face/face-match.service.ts`](apps/api/src/face/face-match.service.ts) — YuNet + SFace, `FACE_MATCH_THRESHOLD` (default 0.45)
- [`apps/api/src/attendance/attendance.service.ts`](apps/api/src/attendance/attendance.service.ts) — `checkMobileFace` / punch
- [`apps/mobile/lib/features/attendance/face_verifier.dart`](apps/mobile/lib/features/attendance/face_verifier.dart) + liveness
- [`packages/shared`](packages/shared) — face пакети ҳали йўқ

---

## Нимани кимдан оламиз (оддий жадвал)

- **Amazon/Azure:** содда `verify` жавоби (`status`, `score`, `threshold`, `liveness`) — UI/API шакли
- **ArcFace:** ким эканини аниқ топиш
- **FaceTec ғояси:** фото/видео/маскага қарши PAD — лекин **ўз серверда**, open модел
- **Ўзимиздан:** Hikvision sync, FaceProfile, punch оқими — сақланади
- **Олинмайди:** тўлиқ cloud Face API, Onfido KYC

---

## Параллел треклар (мураккаб, лекин аниқ)

```mermaid
flowchart TB
  subgraph parallel1 [Sprint_1_parallel]
    A1[TrackA_ArcFace_API]
    A2[TrackB_PAD_spike]
    A3[TrackC_Verify_API_shape]
  end
  subgraph parallel2 [Sprint_2_parallel]
    B1[TrackA_Mobile_ArcFace]
    B2[TrackB_PAD_mobile_plus_API]
    B3[TrackC_Package_extract]
  end
  subgraph parallel3 [Sprint_3]
    C1[Threshold_calibration]
    C2[Audit_HR_UI]
    C3[Docs_plus_license]
  end
  parallel1 --> parallel2 --> parallel3
```

| Трек | Мақсад | Бошқа трекка боғлиқлиги |
|------|--------|-------------------------|
| **A — Аниқлик** | SFace → ArcFace ONNX | Threshold қайта ўлчаш |
| **B — Liveness/PAD** | Open PAD + мавжуд қадамлар | Punch’га `liveness.padScore` |
| **C — Маҳсулот** | Verify API шакли + `packages/face-match` | A барқарор бўлгач extract |
| **D — Терминал** | Ўзгартирилмайди | Фақат регрессия smoke |

---

## Файллар харитаси (келажак)

| Файл / пакет | Вазифа |
|--------------|--------|
| `apps/api/assets/models/*arcface*.onnx` (+ YuNet) | Янги recognition модел |
| `apps/api/src/face/face-match.service.ts` | Модел юклаш, embed, compare |
| `apps/api/src/face/face-geometry.ts` | Align/template (ArcFace 112×112) |
| `apps/api/src/face/pad.service.ts` (янги) | Анти-спуф ONNX |
| `apps/mobile/assets/models/*` | int8 ArcFace + PAD |
| `apps/mobile/.../face_verifier.dart` | Янги модел + threshold |
| `apps/mobile/.../liveness*.dart` | PAD + head-turn |
| `packages/face-match/` (янги, 2-спринт) | Соф TypeScript: embed/compare/types |
| Тестлар | geometry + kiosk + янги match/pad unit |

---

## Global Constraints

- Маълумот/биометрия **cloudга юборилмайди** (on-prem/self-host).
- DB’га embedding ёзилмайди (ҳозирги каби фото-only) — биринчи версияда.
- Punch контракти бузилмасин: `faceMatch.status` қийматлари сақланади; янги майдонлар фақат қўшилади.
- `FACE_MATCH_THRESHOLD` env орқали; модел алмашганда default қайта калибрланади.
- InsightFace/pretrained **commercial license** тасдиқланмагунча production’га чиқарилмайди (gate).
- TDD: аввал тест, кейин код; хар задача охирида commit.
- Hikvision/office-link face syncга тегилмайди.

## Review Focus

- Эски телефонда кешланган SFace reference + янги ArcFace аралашмасин.
- API fp32 ва mobile int8 бир хил score шкаласидами.
- PAD false-reject (ёруғлик паст) ва false-accept (экран фото).
- Kiosk 1:N ambiguous margin янги шкалада.
- License/attribution файлларда кўринадими.

---

## Босқич 0 — Тайёргарлик (1–2 кун)

### Task 0: License + модел танлови
- [ ] InsightFace/buffalo (ёки Apache/MIT коммерцияга очиқ ArcFace ONNX) лицензиясини ёзма равишда қайд қилиш
- [ ] PAD учун MiniFASNet / Silent-Face услубидаги ONNX танлаш (license + size)
- [ ] Қисқа spike: 20–50 ички selfie vs avatar жуфтликда SFace vs ArcFace score таққоси
- [ ] Commit: `docs` ёки `apps/api/assets/models/README` — қайси модел, қайси license

**Тест/қабул:** жадвал: модель номи, dim (масалан 512), license, тахминий threshold диапазони.

---

## Босқич 1 — Параллел: ArcFace API + Verify шакли + PAD spike

### Task 1A: ArcFace’ни API’га улаш (TDD)
- [ ] RED: `face-match` тест — янги модел embed ўлчами / cosine диапазони (fixture расмлар)
- [ ] GREEN: `FaceMatchService`да SFace ўрнига ArcFace ONNX; YuNet детект қолади
- [ ] `model` тегини жавобда янгилаш (`sface-2021dec` → танланган модел номи) — [`attendance.service.ts`](apps/api/src/attendance/attendance.service.ts) ~5908
- [ ] Default threshold’ни spike асосида янгилаш; `FACE_MATCH_THRESHOLD` сақланади
- [ ] Typecheck + ягона тест файл
- [ ] Commit: `feat(face): swap recognition to ArcFace ONNX`

### Task 1B: PAD spike (параллел, алоҳида агент)
- [ ] RED: pad unit — real face crop vs screen-photo crop (ёки синтетик fixture)
- [ ] GREEN: `PadService.score(crop) → { live: boolean, score }`
- [ ] Ҳали punch’га уланмайди — фақат сервис + тест
- [ ] Commit: `feat(face): add on-prem PAD spike service`

### Task 1C: Verify API шаклини барқарорлаштириш (параллел)
- [ ] `GET/POST face` жавобларини Amazon/Azure услубида бир хил қилиш: `{ status, score, threshold, model, liveness? }`
- [ ] Web marks UI аллақачон `faceMatch` кўрсатади — янги майдонлар орқага мос
- [ ] Commit: `feat(face): normalize verify response shape`

**Босқич 1 қабул:** API selfie↔avatar ArcFace билан ишлайди; PAD алоҳида тестдан ўтади; punch регрессияси (smoke) ўтади.

---

## Босқич 2 — Параллел: Mobile ArcFace + PAD улаш + пакет

### Task 2A: Mobile ArcFace
- [ ] int8 (ёки мобилга мос) ArcFace asset
- [ ] `face_verifier.dart` модел йўли + threshold margin
- [ ] Логин/reference refresh — эски SFace кешни инвалид қилиш
- [ ] Commit: `feat(mobile): ArcFace on-device precheck`

### Task 2B: Liveness = head-turn + PAD
- [ ] Камера оқимида PAD score; `liveness.passed` энди иккала шарт
- [ ] API `checkMobileFace` / `savePhonePunch` raw’га `padScore` қўшиш
- [ ] Мismatch/no_face логикаси ўзгармасин; pad fail → алоҳида статус ёки 403 хабар
- [ ] Commit: `feat(face): require PAD plus motion liveness`

### Task 2C: `packages/face-match` ажратиш
- [ ] Workspace пакет: types + pure compare helpers; API `FaceMatchService` шу пакетни ишлатсин (ONNX сессия API қотиши мумкин)
- [ ] Геометриянинг умумий қисмини пакетга кўчириш; Dart твин учун parity тест рўйхати
- [ ] Commit: `feat(face): extract packages/face-match`

**Босқич 2 қабул:** мобил punch PAD+ArcFace билан; API ва телефон бир хил модел оиласи.

---

## Босқич 3 — Калибрлаш, HR кўриниш, ҳужжат

### Task 3A: Threshold ва kiosk margin
- [ ] Реал танланмада FAR/FRR ўлчаш; default ва `KIOSK_AMBIGUOUS_MARGIN` янгилаш
- [ ] Тестларда янги сонлар

### Task 3B: HR/marks UX
- [ ] [`marks/[id]/page.tsx`](apps/web/src/app/(app)/attendance/marks/[id]/page.tsx) — model номи, pad натижаси тушунарли матн

### Task 3C: Операцион ҳужжат
- [ ] Модел янгилаш чеклисти: deploy API → deploy mobile → threshold → телефон reference refresh
- [ ] License NOTICE

**Босқич 3 қабул:** демо сценарийлар (тўғри ходим, бошқа ходим, экран фото, ёруғлик паст) ёзма натижа билан.

---

## Бажариш тартиби (агентларга)

1. Task 0 → кейин **1A ∥ 1B ∥ 1C** (уч параллел агент)
2. 1A тайёр бўлгач **2A ∥ 2B**; 1A барқарор бўлгач **2C**
3. Task 3 охирида
4. Ҳар задача: TDD → typecheck → code-review → commit
5. Охирида тўлиқ `apps/api` test + мобил geometry тест

---

## Оддий тилда натижа

| Бозорда нима сотилади | Бизда нима бўлади |
|------------------------|-------------------|
| “Тўғри одамни топади” | ArcFace |
| “Фото билан алдаб бўлмайди” | PAD + ҳаракат |
| “Маълумот четга кетмайди” | On-prem |
| “Осон уланади” | Бир хил verify жавоб |
| “Бошқа лойиҳага ҳам” | `packages/face-match` |

**Қилинмайди бу режада:** Amazon/Azure’га миграция, FaceTec хариди, Onfido KYC, embedding’ни DB’га ёзиш, Hikvision логикасини қайта ёзиш.
