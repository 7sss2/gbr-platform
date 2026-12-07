# Выкладка iOS: TestFlight и App Store

План: сначала TestFlight на staging, отправка в App Store — после запуска продакшна в KZ
(`docs/superpowers/plans/2026-11-04-gbr-kz-production.md`).

Пароли Apple ID, карты и ключи вводит только владелец аккаунта. Claude их не вводит и не хранит.

## 0. Что уже есть

- Bundle ID `org.globalbestrecords.app`, EAS-проект `@globalbestrecords/gbr`.
- `mobile/eas.json`: профиль `testflight` — магазинная сборка (как `production`), но с переменными
  окружения EAS `preview` (staging). Номер сборки ведёт EAS (`appVersionSource: remote`, `autoIncrement`).
- `mobile/app.json`: `usesNonExemptEncryption: false` — приложение использует только HTTPS,
  поэтому Apple не спрашивает про экспортное шифрование при каждой сборке.
- Камеры в приложении нет (QR-сканер убран), разрешение на камеру не запрашивается.
- Удаление аккаунта: Профиль → «Удалить мой аккаунт» (требование Apple 5.1.1(v)).
- Вход только по e-mail и паролю, поэтому Sign in with Apple не нужен (правило 4.8).
- Оплаты в приложении нет.

## 1. Apple Developer

1. Включите двухфакторную аутентификацию на Apple ID.
2. Запишитесь через приложение Apple Developer на iPhone (Account → Enroll Now) или на
   developer.apple.com/programs/enroll. Тип — **Individual**, имя латиницей точно как в паспорте.
3. Оплатите $99 и дождитесь письма о подтверждении (обычно 1–2 дня).

## 2. Переменные окружения EAS (staging)

Значения те же, что в `mobile/.env.local` для staging (`docs/staging.md`, раздел 5). Ключ `anon` публичный
(он и так попадает в приложение), но в репозиторий его не кладём.

Сначала посмотрите, что уже задано:

```bash
cd mobile && npx eas-cli@latest env:list --environment preview
```

Недостающие добавьте (команда спросит значение):

```bash
npx eas-cli@latest env:create --environment preview --name EXPO_PUBLIC_SUPABASE_URL --visibility plaintext
```
```bash
npx eas-cli@latest env:create --environment preview --name EXPO_PUBLIC_SUPABASE_ANON_KEY --visibility plaintext
```
```bash
npx eas-cli@latest env:create --environment preview --name EXPO_PUBLIC_LINK_BASE --visibility plaintext
```
```bash
npx eas-cli@latest env:create --environment preview --name EXPO_PUBLIC_PORTAL_URL --visibility plaintext
```

- `EXPO_PUBLIC_SUPABASE_URL` = `https://<ref>.supabase.co`
- `EXPO_PUBLIC_LINK_BASE` и `EXPO_PUBLIC_PORTAL_URL` = адрес портала staging без `/` в конце
  (например `https://gbr-staging.pages.dev`). Без `EXPO_PUBLIC_PORTAL_URL` ссылка на политику
  конфиденциальности в приложении ведёт на заглушку `portal.gbr.example`.

## 3. Сборка и отправка в TestFlight

```bash
cd mobile && npx eas-cli@latest build --platform ios --profile testflight
```

EAS попросит войти в Apple ID (входите сами) и предложит создать сертификат, профиль и ключ для
push-уведомлений — на всё отвечайте «да». Сборка идёт в облаке EAS, около 15–25 минут.

```bash
npx eas-cli@latest submit --platform ios --profile testflight --latest
```

При первой отправке EAS создаст приложение в App Store Connect. Если имя «GBR» занято, задайте в
App Store Connect другое (например «GBR — Records of Asia & Africa»); имя на экране iPhone останется «GBR».
Через 10–30 минут после отправки сборка появится в App Store Connect → TestFlight.

## 4. TestFlight

- **Внутренние тестировщики** (до 100 человек с доступом к App Store Connect): App Store Connect →
  Users and Access → пригласить → TestFlight → Internal Testing. Ревью Apple не нужно.
- **Внешние тестировщики** (до 10 000, по ссылке): нужна короткая проверка Apple (обычно меньше суток)
  и заполненные «Test Information» (e-mail для обратной связи, описание, тестовый аккаунт).

Что проверить на iPhone: регистрация и подтверждение почты, вход, сброс пароля, поиск рекорда,
страница рекорда с фото, подача заявки, «Мои заявки», push-уведомление при смене статуса заявки,
смена языка (ru/en/fr), удаление аккаунта, ссылка на политику конфиденциальности.

## 5. Перед отправкой в App Store

Делается после запуска продакшна в KZ:

1. Задать переменные окружения EAS `production` (как в шаге 2, но с адресами продакшна).
2. Собрать: `npx eas-cli@latest build --platform ios --profile production`, отправить:
   `npx eas-cli@latest submit --platform ios --profile production --latest`.
3. Заполнить карточку в App Store Connect (раздел 6), выбрать сборку, отправить на ревью.

## 6. Карточка App Store

**Категория:** основная — Reference (Справочники), дополнительная — Lifestyle.
**Возрастной рейтинг:** анкета Apple, на все вопросы «нет» → 4+.
**Цена:** бесплатно. **Страны:** все или по списку 102 стран проекта.
**Политика конфиденциальности (URL):** `<портал>/privacy`.
**Поддержка (URL):** страница контактов на публичном сайте.

### Тексты (ru)

- **Название:** GBR — рекорды Азии и Африки
- **Подзаголовок (до 30 символов):** Проверка и подача рекордов
- **Ключевые слова (до 100 символов):** рекорд,рекорды,книга рекордов,сертификат,проверка,достижение,Азия,Африка,GBR
- **Описание:**

  Global Best of Records — книга рекордов Азии и Африки.

  • Проверьте рекорд по Record ID, номеру сертификата или имени и убедитесь, что сертификат настоящий.
  • Смотрите свежие рекорды из 102 стран с фото и описанием.
  • Установили рекорд? Подайте заявку за пару минут: имя, контакты и описание достижения.
    Эксперты изучат её и свяжутся с вами.
  • Следите за статусом своих заявок и получайте уведомления.

  Приложение на русском, английском и французском языках.

### Тексты (en)

- **Name:** GBR — Records of Asia & Africa
- **Subtitle:** Verify and submit records
- **Keywords:** record,records,book of records,certificate,verify,achievement,Asia,Africa,GBR
- **Description:**

  Global Best of Records is the book of records for Asia and Africa.

  • Verify a record by its Record ID, certificate number or holder's name.
  • Browse the latest records from 102 countries, with photos and descriptions.
  • Set a record? Submit it in a couple of minutes: your name, contacts and what you achieved.
    Our experts review it and get back to you.
  • Follow the status of your requests and get notified when it changes.

  Available in English, Russian and French.

### App Privacy (анкета «Конфиденциальность приложения»)

Данные **связаны с пользователем**, для слежки (tracking) **не используются**. Цель у всех — App Functionality.

| Тип данных Apple | Что именно |
|---|---|
| Contact Info → Name | имя и фамилия в профиле и заявке |
| Contact Info → Email Address | вход, заявки, письма |
| Contact Info → Phone Number | профиль и заявка |
| User Content → Other User Content | описание рекорда в заявке |
| Identifiers → User ID | ID аккаунта |
| Identifiers → Device ID | push-токен для уведомлений |

Возраст из заявки отдельного типа у Apple не имеет — относится к Other User Content.
Аналитики и рекламы нет.

### Заметки для ревьюера (App Review Information)

Перед отправкой создайте на продакшне тестовый аккаунт для Apple (не личный), подтвердите почту
и подайте с него одну заявку, чтобы в «Мои заявки» было что показать. Логин и пароль впишите в поля
Sign-in Information в App Store Connect, не в репозиторий.

Текст заметок:

> GBR is a registry of world records for Asia and Africa. Anyone can search records and verify
> certificates without an account. Signed-in users can submit a request for their own record
> (name, contacts and a text description); the request is private and is reviewed by our experts
> outside the app. Users do not publish any content in the app: every public record is entered by
> staff after verification. There are no in-app purchases; any fees for record registration are
> arranged directly with the applicant as a real-world service. The account can be deleted in
> Profile → Delete account. The "Work" tab is visible only to staff accounts.

### Скриншоты

Нужен один набор: iPhone 6.9" (1320 × 2868 или 1290 × 2796), 3–10 штук. Предлагаемые экраны:
главная со свежими рекордами, поиск и результат проверки, страница рекорда с фото, форма заявки,
«Мои заявки». Снимаются в симуляторе iPhone 17 Pro Max на сборке с данными продакшна.
