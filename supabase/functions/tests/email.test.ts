import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderEmail, roleLabels } from "../_shared/email-templates.ts";
import { brand } from "../_shared/brand.ts";

Deno.test("witness invite in Russian contains link and escapes names", () => {
  const m = renderEmail("witness_invite", "ru", {
    witness_name: "<b>Ali</b>",
    applicant_name: "Aigerim",
    record_title: "Most push-ups",
    link: "https://gbr.example/witness/abc",
    expires: "2026-10-18",
  });
  assertStringIncludes(m.subject, "GBR");
  assertStringIncludes(m.html, "https://gbr.example/witness/abc");
  assertStringIncludes(m.html, "&lt;b&gt;Ali&lt;/b&gt;");
  assert(!m.html.includes("<b>Ali</b>"));
  assertStringIncludes(m.text, "https://gbr.example/witness/abc");
  assertStringIncludes(m.subject, "подтвердите");
});

Deno.test("unknown locale falls back to English", () => {
  const m = renderEmail("status_changed", "kk", { record_title: "X", status: "under_review", application_number: "APP-2026-000001" });
  assertStringIncludes(m.subject, "status");
  assertStringIncludes(m.text, "Under review");
});

Deno.test("payment received in English", () => {
  const m = renderEmail("payment_received", "en", { record_title: "X", amount: "150.00 USD", application_number: "" });
  assertEquals(m.subject, "GBR: payment received");
  assertStringIncludes(m.text, "150.00 USD");
});

Deno.test("only the link value is anchored, not applicant-controlled URLs", () => {
  const m = renderEmail("witness_invite", "en", {
    witness_name: "W",
    applicant_name: "A",
    record_title: "https://evil.example",
    link: "https://gbr.example/witness/abc",
    expires: "2026-10-18",
  });
  assertStringIncludes(m.html, '<a href="https://gbr.example/witness/abc">');
  assertStringIncludes(m.html, "https://evil.example");
  assert(!m.html.includes('href="https://evil.example'));
  assert(!/<a[^>]*>[^<]*evil\.example/.test(m.html));
});

Deno.test("case e-mails link to the application when case_url is given", () => {
  const m = renderEmail("message_received", "en", { record_title: "X", case_url: "https://gbr.example/a/abc" });
  assertStringIncludes(m.text, "https://gbr.example/a/abc");
  assertStringIncludes(m.html, '<a href="https://gbr.example/a/abc">');
});

Deno.test("no case_url, no link line", () => {
  const m = renderEmail("status_changed", "ru", { record_title: "X", status: "approved", application_number: "" });
  assertEquals(m.text.split("\n\n").length, 1);
  assert(!m.html.includes("<a "));
});

Deno.test("staff e-mails name the application in both languages", () => {
  const data = { application_number: "APP-2026-000101", record_title: "Most push-ups" };
  const en = renderEmail("case_assigned", "en", data);
  assertEquals(en.subject, "GBR: a case is assigned to you");
  assertStringIncludes(en.text, "APP-2026-000101 “Most push-ups”");
  const ru = renderEmail("committee_review", "ru", data);
  assertEquals(ru.subject, "GBR: дело ждёт голоса комиссии");
  assertStringIncludes(ru.text, "APP-2026-000101 «Most push-ups»");
});

Deno.test("staff_invite: Russian text with role labels and the link as an anchor", () => {
  const mail = renderEmail("staff_invite", "ru", {
    inviter_name: "Айгерим",
    roles: roleLabels(["super_admin"], "ru"),
    link: "https://portal.example/welcome?token_hash=abc&type=invite",
  });
  assertEquals(mail.subject, "GBR: приглашение в панель администратора");
  assertStringIncludes(mail.text, "Айгерим пригласил(а) вас в панель администратора Global Best of Records: супер-администратор.");
  assertStringIncludes(mail.html, '<a href="https://portal.example/welcome?token_hash=abc&amp;type=invite">');
});

Deno.test("staff_roles_granted: English, no invite wording", () => {
  const mail = renderEmail("staff_roles_granted", "en", {
    inviter_name: "Admin", roles: roleLabels(["super_admin"], "en"), link: "https://portal.example",
  });
  assertEquals(mail.subject, "GBR: your access to the Admin Panel");
  assertStringIncludes(mail.text, "Admin gave you access to the Global Best of Records Admin Panel as: super admin.");
  assert(!mail.text.includes("password"));
});

Deno.test("withdrawal e-mail in Russian names the amount and the reason", () => {
  const m = renderEmail("application_withdrawn", "ru", {
    record_title: "Most push-ups", application_number: "APP-2026-000010", amount: "150.00 USD", reason: "Двойная оплата",
  });
  assertEquals(m.subject, "GBR: заявка отозвана, оплата возвращена");
  assertStringIncludes(m.text, "150.00 USD");
  assertStringIncludes(m.text, "Двойная оплата");
});

Deno.test("refund problems reach staff with a link to the payment", () => {
  const failed = renderEmail("refund_failed", "en", {
    application_number: "APP-2026-000011", reason: "expired_or_canceled_card", payment_url: "https://portal.example/admin/payments?open=p1", record_title: "",
  });
  assertEquals(failed.subject, "GBR: a refund failed");
  assertStringIncludes(failed.html, 'href="https://portal.example/admin/payments?open=p1"');
  const late = renderEmail("refund_after_decision", "en", {
    application_number: "APP-2026-000012", payment_url: "https://portal.example/admin/payments?open=p2", record_title: "",
  });
  assertEquals(late.subject, "GBR: a payment was refunded after the decision");
  assertStringIncludes(late.text, "APP-2026-000012");
});

Deno.test("refund e-mails without a payment link have no link line", () => {
  for (const type of ["refund_failed", "refund_after_decision"] as const) {
    for (const lang of ["en", "ru"]) {
      const m = renderEmail(type, lang, { application_number: "APP-2026-000013", reason: "declined", record_title: "" });
      assert(!m.text.includes("Open the payment") && !m.text.includes("Открыть платёж"), `${type}/${lang}`);
    }
  }
});

Deno.test("refund_failed names the Stripe reason in words, unknown codes stay as they are", () => {
  const en = renderEmail("refund_failed", "en", { application_number: "APP-1", reason: "expired_or_canceled_card", record_title: "" });
  assertStringIncludes(en.text, "the card has expired or was cancelled");
  assert(!en.text.includes("expired_or_canceled_card"));
  const ru = renderEmail("refund_failed", "ru", { application_number: "APP-1", reason: "expired_or_canceled_card", record_title: "" });
  assertStringIncludes(ru.text, "карта просрочена или закрыта");
  const odd = renderEmail("refund_failed", "en", { application_number: "APP-1", reason: "brand_new_code", record_title: "" });
  assertStringIncludes(odd.text, "brand_new_code");
});

Deno.test("refund_after_decision in Russian", () => {
  const m = renderEmail("refund_after_decision", "ru", {
    application_number: "APP-2026-000014", payment_url: "https://portal.example/admin/payments?open=p3", record_title: "",
  });
  assertEquals(m.subject, "GBR: оплату вернули после решения");
  assertStringIncludes(m.text, "Открыть платёж: https://portal.example/admin/payments?open=p3");
});

Deno.test("the withdrawal reason is escaped in HTML", () => {
  const m = renderEmail("application_withdrawn", "en", {
    record_title: "X", application_number: "APP-1", amount: "150.00 USD", reason: "<b>dup</b>",
  });
  assertStringIncludes(m.html, "&lt;b&gt;dup&lt;/b&gt;");
  assert(!m.html.includes("<b>dup</b>"));
});

Deno.test("record_updated names both certificate numbers in both languages", () => {
  const data = { record_title: "", application_number: "", record_id: "GBR-WR-2026-KZ-000001", certificate_number: "GBR-C-2026-0000002", previous_certificate_number: "GBR-C-2026-0000001" };
  const en = renderEmail("record_updated", "en", data);
  assertEquals(en.subject, "GBR: your record certificate was reissued");
  assertStringIncludes(en.text, "new certificate No. GBR-C-2026-0000002");
  assertStringIncludes(en.text, "Certificate No. GBR-C-2026-0000001 is no longer valid");
  const ru = renderEmail("record_updated", "ru", data);
  assertEquals(ru.subject, "GBR: сертификат рекорда перевыпущен");
  assertStringIncludes(ru.text, "GBR-C-2026-0000002");
});

Deno.test("record_cancelled gives the reason, escaped in HTML", () => {
  const en = renderEmail("record_cancelled", "en", { record_title: "", application_number: "", record_id: "GBR-WR-2026-KZ-000001", reason: "<b>fraud</b>" });
  assertEquals(en.subject, "GBR: your record was cancelled");
  assertStringIncludes(en.text, "Record GBR-WR-2026-KZ-000001 was cancelled. Reason: <b>fraud</b>.");
  assertStringIncludes(en.html, "&lt;b&gt;fraud&lt;/b&gt;");
  assertEquals(renderEmail("record_cancelled", "ru", { record_id: "X", reason: "y" }).subject, "GBR: рекорд аннулирован");
});

const SAMPLE_TITLE = "Largest Pancake Tower of Jane Doe";
// payment_received is not listed: payment happens on a draft, before submit assigns the number (RULING I3)
const APPLICANT_TYPES = ["status_changed", "message_received", "evidence_due", "application_withdrawn"] as const;

Deno.test("applicant e-mails carry the application number and never the record title", () => {
  for (const lang of ["en", "ru"]) {
    for (const type of APPLICANT_TYPES) {
      const m = renderEmail(type, lang, {
        record_title: SAMPLE_TITLE, application_number: "APP-2026-000777", status: "approved",
        amount: "150.00 USD", due_date: "2026-11-01 10:00 UTC", reason: "dup", case_url: "https://gbr.example/a/abc",
      });
      for (const part of [m.text, m.html]) {
        assertStringIncludes(part, "APP-2026-000777", `${type}/${lang}`);
        assert(!part.includes("Pancake") && !part.includes("Jane"), `${type}/${lang} leaks the title`);
      }
      assertStringIncludes(m.text, "https://gbr.example/a/abc");
      assert(!m.subject.includes("Pancake"), `${type}/${lang} subject`);
    }
  }
});

Deno.test("applicant e-mails use the agreed copy", () => {
  const d = { application_number: "N1", status: "approved", amount: "5 USD", due_date: "D" };
  assertEquals(renderEmail("payment_received", "en", d).text, "We received 5 USD for your application. Thank you.");
  assertEquals(renderEmail("payment_received", "ru", d).text, "Мы получили оплату 5 USD по вашей заявке. Спасибо.");
  assertEquals(renderEmail("message_received", "ru", d).text, "GBR написал вам по заявке N1. Чтобы прочитать сообщение, откройте приложение.");
  assertEquals(renderEmail("application_withdrawn", "en", { ...d, reason: "r" }).text.split("\n\n")[0], "We refunded 5 USD for the application N1. The application is withdrawn.");
});

Deno.test("payment_received has no number (the draft has none yet) and never the record title", () => {
  for (const lang of ["en", "ru"]) {
    const m = renderEmail("payment_received", lang, { record_title: SAMPLE_TITLE, application_number: "", amount: "150.00 USD" });
    for (const part of [m.text, m.html]) {
      assertStringIncludes(part, "150.00 USD");
      assert(!part.includes("Pancake") && !part.includes(" ."), `${lang}: ${part}`);
    }
  }
});

Deno.test("witness invite keeps the title and applicant name", () => {
  const m = renderEmail("witness_invite", "en", {
    witness_name: "W", applicant_name: "Jane Doe", record_title: SAMPLE_TITLE, link: "https://gbr.example/w", expires: "x",
  });
  assertStringIncludes(m.text, SAMPLE_TITLE);
  assertStringIncludes(m.text, "Jane Doe");
});

Deno.test("header carries the red logo image with the brand name as alt text, no slogan", () => {
  const m = renderEmail("payment_received", "en", { record_title: "X", amount: "1 USD", application_number: "" });
  assertStringIncludes(m.html, `<img src="${brand.emailLogoUrl}" alt="Global Best of Records"`);
  assertStringIncludes(m.html, brand.fonts.family);
  assert(!m.html.includes("EVERY RECORD"));
  assert(!m.html.toLowerCase().includes(brand.colors.danger.toLowerCase()));
  assert(!m.html.includes("#C8102E"));
});

Deno.test("request e-mails render in ru and en", () => {
  const received = { ru: renderEmail("request_received", "ru", {}), en: renderEmail("request_received", "en", {}) };
  assertStringIncludes(received.ru.subject, "GBR");
  assertStringIncludes(received.ru.text, "заявку");
  assert(!received.ru.text.includes("запрос"), "RU copy says «заявка», as the app does");
  assertStringIncludes(received.en.text, "request");
  const changed = {
    ru: renderEmail("request_status_changed", "ru", { status: "in_review" }),
    en: renderEmail("request_status_changed", "en", { status: "in_review" }),
  };
  assertStringIncludes(changed.ru.text, "На рассмотрении");
  assertStringIncludes(changed.en.text, "Under review");
  const inbox = renderEmail("request_inbox", "ru", {
    first_name: "Айбек", last_name: "Нурлан", age: "30", phone: "+7 701", email: "a@b.kz",
    description: "<i>Описание</i>", request_url: "https://portal.example/requests/1",
  });
  assertStringIncludes(inbox.subject, "Айбек Нурлан");
  assertStringIncludes(inbox.text, "https://portal.example/requests/1");
  assertStringIncludes(inbox.html, "&lt;i&gt;");
  assert(!renderEmail("request_inbox", "ru", { first_name: "A", last_name: "B" }).text.includes("http"));
});

Deno.test("an accepted request says we will contact the applicant, never that it is registered", () => {
  for (const locale of ["ru", "en"]) {
    const m = renderEmail("request_status_changed", locale, { status: "accepted" });
    assertStringIncludes(m.text, locale === "ru" ? "мы свяжемся с вами" : "we will contact you");
    assert(!m.text.includes("зарегистрирован"));
    assert(!m.text.toLowerCase().includes("registered"));
  }
  assertStringIncludes(renderEmail("request_status_changed", "ru", { status: "unseen" }).text, "Не просмотрена");
  assertStringIncludes(renderEmail("request_status_changed", "en", { status: "rejected" }).text, "Declined");
});

Deno.test("French e-mails come in French, with labels and link lines in French too", () => {
  const status = renderEmail("status_changed", "fr", { application_number: "N1", status: "approved" });
  assertEquals(status.subject, "GBR : le statut de la demande a changé");
  assertStringIncludes(status.text, "Approuvée");
  assertStringIncludes(
    renderEmail("request_status_changed", "fr", { status: "accepted" }).text,
    "nous vous contacterons",
  );
  assertStringIncludes(
    renderEmail("refund_failed", "fr", { application_number: "N1", reason: "declined" }).text,
    "la banque de la carte a refusé le remboursement",
  );
  assertStringIncludes(
    renderEmail("status_changed", "fr", { status: "approved", case_url: "https://a.example/c" }).text,
    "Ouvrir la demande : https://a.example/c",
  );
  assertEquals(roleLabels(["super_admin"], "fr"), "super-administrateur");
});

Deno.test("every e-mail keeps the same placeholders in every language", () => {
  const types = [
    "witness_invite", "status_changed", "payment_received", "message_received", "evidence_due", "case_assigned",
    "committee_review", "staff_invite", "staff_roles_granted", "application_withdrawn", "refund_failed",
    "refund_after_decision", "record_updated", "record_cancelled", "request_new", "request_received",
    "request_status_changed", "request_inbox",
  ] as const;
  const keys = ["witness_name", "applicant_name", "record_title", "link", "expires", "application_number", "amount",
    "due_date", "inviter_name", "roles", "reason", "record_id", "certificate_number", "previous_certificate_number",
    "first_name", "last_name", "age", "phone", "email", "guardian", "description"];
  const data = Object.fromEntries(keys.map((k) => [k, `<<${k}>>`]));
  const used = (lang: string, type: typeof types[number]) => {
    const m = renderEmail(type, lang, data);
    return keys.filter((k) => `${m.subject}\n${m.text}`.includes(`<<${k}>>`));
  };
  for (const type of types) {
    assertEquals(used("fr", type), used("en", type), type);
    assertEquals(used("fr", type), used("ru", type), type);
  }
});

Deno.test("a language without e-mails falls back to English", () => {
  assertEquals(renderEmail("request_new", "kk", {}).subject, "GBR: new record request");
});
