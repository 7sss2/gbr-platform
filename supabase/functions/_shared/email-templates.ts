import { brand } from "./brand.ts";

export type EmailType =
  | "witness_invite"
  | "status_changed"
  | "payment_received"
  | "message_received"
  | "evidence_due"
  | "case_assigned"
  | "committee_review"
  | "staff_invite"
  | "staff_roles_granted"
  | "application_withdrawn"
  | "refund_failed"
  | "refund_after_decision"
  | "record_updated"
  | "record_cancelled"
  | "request_new"
  | "request_received"
  | "request_status_changed"
  | "request_inbox";
type Lang = "en" | "ru" | "fr";

function toLang(locale: string): Lang {
  return locale === "ru" || locale === "fr" ? locale : "en";
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

const STATUS: Record<Lang, Record<string, string>> = {
  en: {
    draft: "Draft",
    submitted: "Submitted",
    pre_check: "Automatic check",
    under_review: "Under review",
    additional_evidence: "Additional evidence requested",
    committee_review: "Committee review",
    approved: "Approved",
    rejected: "Rejected",
    appeal: "Appeal",
    certified: "Certified — certificate issued",
    withdrawn: "Withdrawn — payment refunded",
  },
  ru: {
    draft: "Черновик",
    submitted: "Подана",
    pre_check: "Автоматическая проверка",
    under_review: "На рассмотрении",
    additional_evidence: "Запрошены дополнительные доказательства",
    committee_review: "Рассмотрение комиссией",
    approved: "Одобрена",
    rejected: "Отклонена",
    appeal: "Апелляция",
    certified: "Рекорд зарегистрирован, сертификат выпущен",
    withdrawn: "Отозвана, оплата возвращена",
  },
  fr: {
    draft: "Brouillon",
    submitted: "Déposée",
    pre_check: "Vérification automatique",
    under_review: "En cours d'examen",
    additional_evidence: "Preuves supplémentaires demandées",
    committee_review: "Examen par la commission",
    approved: "Approuvée",
    rejected: "Refusée",
    appeal: "Appel",
    certified: "Record enregistré, certificat délivré",
    withdrawn: "Retirée, paiement remboursé",
  },
};

// Record request statuses (not application statuses). "Accepted" never says the request is a registered record.
const REQUEST_STATUS: Record<Lang, Record<string, string>> = {
  en: {
    unseen: "Not viewed yet",
    in_review: "Under review",
    accepted: "Accepted — we will contact you",
    rejected: "Declined",
  },
  ru: {
    unseen: "Не просмотрена",
    in_review: "На рассмотрении",
    accepted: "Принято — мы свяжемся с вами",
    rejected: "Отказано",
  },
  fr: {
    unseen: "Pas encore consultée",
    in_review: "En cours d'examen",
    accepted: "Acceptée — nous vous contacterons",
    rejected: "Refusée",
  },
};

const ROLE: Record<Lang, Record<string, string>> = {
  en: { super_admin: "super admin" },
  ru: { super_admin: "супер-администратор" },
  fr: { super_admin: "super-administrateur" },
};

export function roleLabels(roles: string[], locale: string): string {
  const lang = toLang(locale);
  return roles.map((r) => ROLE[lang][r] ?? r).join(", ");
}

const TEMPLATES: Record<Lang, Record<EmailType, { subject: string; lines: string[] }>> = {
  en: {
    witness_invite: {
      subject: "GBR: please confirm you witnessed a record attempt",
      lines: [
        "Hello {witness_name},",
        "{applicant_name} named you as a witness of the record attempt “{record_title}”.",
        "Please confirm what you saw: {link}",
        "The link is personal and valid until {expires}.",
      ],
    },
    status_changed: {
      subject: "GBR: application status changed",
      lines: ["Your application {application_number} has a new status: {status_label}."],
    },
    payment_received: {
      subject: "GBR: payment received",
      // no number: payment happens on a draft, the number is assigned at submit
      lines: ["We received {amount} for your application. Thank you."],
    },
    // the message text stays in the app: it can be long and may contain personal details
    message_received: {
      subject: "GBR: new message about your application",
      lines: ["GBR wrote to you about the application {application_number}. To read it, open the app."],
    },
    evidence_due: {
      subject: "GBR: evidence is due soon",
      lines: ["The expert is waiting for additional evidence for the application {application_number} by {due_date}. Add it in the app or write to GBR if you need more time."],
    },
    case_assigned: {
      subject: "GBR: a case is assigned to you",
      lines: ["Application {application_number} “{record_title}” is assigned to you for expert review."],
    },
    committee_review: {
      subject: "GBR: a case awaits the committee's vote",
      lines: ["Application {application_number} “{record_title}” has been referred to the committee. Please review it and vote."],
    },
    staff_invite: {
      subject: "GBR: invitation to the Admin Panel",
      lines: [
        "Hello,",
        "{inviter_name} invited you to the Global Best of Records Admin Panel as: {roles}.",
        "Set your password and sign in: {link}",
        "The link works once and is valid for 24 hours. If it has expired, ask the administrator to send a new one.",
      ],
    },
    staff_roles_granted: {
      subject: "GBR: your access to the Admin Panel",
      lines: ["{inviter_name} gave you access to the Global Best of Records Admin Panel as: {roles}.", "Sign in: {link}"],
    },
    application_withdrawn: {
      subject: "GBR: application withdrawn, payment refunded",
      lines: [
        "We refunded {amount} for the application {application_number}. The application is withdrawn.",
        "Reason: {reason}",
        "The money usually reaches your card in 5–10 business days. To apply again, start a new application in the app.",
      ],
    },
    refund_failed: {
      subject: "GBR: a refund failed",
      lines: ["Stripe could not complete the refund for application {application_number}: {reason_label}."],
    },
    refund_after_decision: {
      subject: "GBR: a payment was refunded after the decision",
      lines: [
        "The payment for application {application_number} was refunded in Stripe after GBR decided on it. The application kept its status.",
      ],
    },
    record_updated: {
      subject: "GBR: your record certificate was reissued",
      lines: [
        "The data of record {record_id} was corrected and a new certificate No. {certificate_number} was issued. Certificate No. {previous_certificate_number} is no longer valid.",
        "You can download the new certificate in the app.",
      ],
    },
    record_cancelled: {
      subject: "GBR: your record was cancelled",
      lines: ["Record {record_id} was cancelled. Reason: {reason}.", "Its certificate is no longer valid."],
    },
    request_new: {
      subject: "GBR: new record request",
      lines: ["A new record request is waiting to be looked at."],
    },
    request_received: {
      subject: "GBR: we received your request",
      lines: ["We received your record request. We will let you know when GBR has looked at it."],
    },
    request_status_changed: {
      subject: "GBR: your request status changed",
      lines: ["The status of your record request is now: {status_label}."],
    },
    request_inbox: {
      subject: "GBR: new record request from {first_name} {last_name}",
      lines: [
        "New record request.",
        "First name: {first_name}",
        "Last name: {last_name}",
        "Age: {age}",
        "Phone: {phone}",
        "E-mail: {email}",
        "Parent or guardian: {guardian}",
        "Description: {description}",
      ],
    },
  },
  ru: {
    witness_invite: {
      subject: "GBR: подтвердите, что вы были свидетелем попытки рекорда",
      lines: [
        "Здравствуйте, {witness_name}!",
        "{applicant_name} указал(а) вас свидетелем попытки рекорда «{record_title}».",
        "Подтвердите, пожалуйста, что вы видели: {link}",
        "Ссылка персональная и действует до {expires}.",
      ],
    },
    status_changed: {
      subject: "GBR: статус заявки изменён",
      lines: ["У вашей заявки {application_number} новый статус: {status_label}."],
    },
    payment_received: {
      subject: "GBR: оплата получена",
      lines: ["Мы получили оплату {amount} по вашей заявке. Спасибо."],
    },
    message_received: {
      subject: "GBR: новое сообщение по заявке",
      lines: ["GBR написал вам по заявке {application_number}. Чтобы прочитать сообщение, откройте приложение."],
    },
    evidence_due: {
      subject: "GBR: скоро срок ответа по заявке",
      lines: ["Эксперт ждёт дополнительные доказательства по заявке {application_number} до {due_date}. Добавьте их в приложении или напишите GBR, если нужно больше времени."],
    },
    case_assigned: {
      subject: "GBR: вам назначено дело",
      lines: ["Заявка {application_number} «{record_title}» назначена вам на экспертизу."],
    },
    committee_review: {
      subject: "GBR: дело ждёт голоса комиссии",
      lines: ["Заявка {application_number} «{record_title}» передана на рассмотрение комиссии. Ознакомьтесь с ней и проголосуйте."],
    },
    staff_invite: {
      subject: "GBR: приглашение в панель администратора",
      lines: [
        "Здравствуйте!",
        "{inviter_name} пригласил(а) вас в панель администратора Global Best of Records: {roles}.",
        "Задайте пароль и войдите: {link}",
        "Ссылка одноразовая и действует 24 часа. Если она устарела, попросите администратора отправить новую.",
      ],
    },
    staff_roles_granted: {
      subject: "GBR: доступ к панели администратора",
      lines: ["{inviter_name} открыл(а) вам доступ к панели администратора Global Best of Records: {roles}.", "Войти: {link}"],
    },
    application_withdrawn: {
      subject: "GBR: заявка отозвана, оплата возвращена",
      lines: [
        "Мы вернули {amount} за заявку {application_number}. Заявка отозвана.",
        "Причина: {reason}",
        "Обычно деньги приходят на карту за 5–10 рабочих дней. Чтобы подать снова, создайте новую заявку в приложении.",
      ],
    },
    refund_failed: {
      subject: "GBR: возврат не прошёл",
      lines: ["Stripe не смог провести возврат по заявке {application_number}: {reason_label}."],
    },
    refund_after_decision: {
      subject: "GBR: оплату вернули после решения",
      lines: [
        "Оплату по заявке {application_number} вернули в Stripe уже после решения GBR. Статус заявки не изменился.",
      ],
    },
    record_updated: {
      subject: "GBR: сертификат рекорда перевыпущен",
      lines: [
        "Данные рекорда {record_id} исправлены, выпущен новый сертификат № {certificate_number}. Сертификат № {previous_certificate_number} больше не действует.",
        "Новый сертификат можно скачать в приложении.",
      ],
    },
    record_cancelled: {
      subject: "GBR: рекорд аннулирован",
      lines: ["Рекорд {record_id} аннулирован. Причина: {reason}.", "Его сертификат больше не действует."],
    },
    request_new: {
      subject: "GBR: новая заявка на рекорд",
      lines: ["Новая заявка на рекорд ждёт рассмотрения."],
    },
    request_received: {
      subject: "GBR: мы получили вашу заявку",
      lines: ["Мы получили вашу заявку на рекорд. Мы сообщим вам, когда GBR её рассмотрит."],
    },
    request_status_changed: {
      subject: "GBR: статус вашей заявки изменился",
      lines: ["Статус вашей заявки на рекорд: {status_label}."],
    },
    request_inbox: {
      subject: "GBR: новая заявка на рекорд от {first_name} {last_name}",
      lines: [
        "Новая заявка на рекорд.",
        "Имя: {first_name}",
        "Фамилия: {last_name}",
        "Возраст: {age}",
        "Телефон: {phone}",
        "E-mail: {email}",
        "Родитель или представитель: {guardian}",
        "Описание: {description}",
      ],
    },
  },
  fr: {
    witness_invite: {
      subject: "GBR : confirmez que vous avez été témoin d'une tentative de record",
      lines: [
        "Bonjour {witness_name},",
        "{applicant_name} vous a désigné(e) comme témoin de la tentative de record « {record_title} ».",
        "Merci de confirmer ce que vous avez vu : {link}",
        "Ce lien est personnel et valable jusqu'au {expires}.",
      ],
    },
    status_changed: {
      subject: "GBR : le statut de la demande a changé",
      lines: ["Votre demande {application_number} a un nouveau statut : {status_label}."],
    },
    payment_received: {
      subject: "GBR : paiement reçu",
      lines: ["Nous avons reçu {amount} pour votre demande. Merci."],
    },
    message_received: {
      subject: "GBR : nouveau message concernant votre demande",
      lines: ["GBR vous a écrit au sujet de la demande {application_number}. Pour le lire, ouvrez l'application."],
    },
    evidence_due: {
      subject: "GBR : l'échéance pour les preuves approche",
      lines: ["L'expert attend des preuves supplémentaires pour la demande {application_number} avant le {due_date}. Ajoutez-les dans l'application ou écrivez à GBR si vous avez besoin de plus de temps."],
    },
    case_assigned: {
      subject: "GBR : un dossier vous est attribué",
      lines: ["La demande {application_number} « {record_title} » vous est attribuée pour expertise."],
    },
    committee_review: {
      subject: "GBR : un dossier attend le vote de la commission",
      lines: ["La demande {application_number} « {record_title} » a été transmise à la commission. Merci de l'examiner et de voter."],
    },
    staff_invite: {
      subject: "GBR : invitation au panneau d'administration",
      lines: [
        "Bonjour,",
        "{inviter_name} vous a invité(e) au panneau d'administration de Global Best of Records en tant que : {roles}.",
        "Définissez votre mot de passe et connectez-vous : {link}",
        "Ce lien ne fonctionne qu'une fois et reste valable 24 heures. S'il a expiré, demandez-en un nouveau à l'administrateur.",
      ],
    },
    staff_roles_granted: {
      subject: "GBR : votre accès au panneau d'administration",
      lines: ["{inviter_name} vous a donné accès au panneau d'administration de Global Best of Records en tant que : {roles}.", "Se connecter : {link}"],
    },
    application_withdrawn: {
      subject: "GBR : demande retirée, paiement remboursé",
      lines: [
        "Nous avons remboursé {amount} pour la demande {application_number}. La demande est retirée.",
        "Motif : {reason}",
        "L'argent arrive généralement sur votre carte sous 5 à 10 jours ouvrés. Pour déposer à nouveau, créez une nouvelle demande dans l'application.",
      ],
    },
    refund_failed: {
      subject: "GBR : un remboursement a échoué",
      lines: ["Stripe n'a pas pu effectuer le remboursement de la demande {application_number} : {reason_label}."],
    },
    refund_after_decision: {
      subject: "GBR : un paiement a été remboursé après la décision",
      lines: [
        "Le paiement de la demande {application_number} a été remboursé dans Stripe après la décision de GBR. La demande a conservé son statut.",
      ],
    },
    record_updated: {
      subject: "GBR : le certificat de votre record a été réémis",
      lines: [
        "Les données du record {record_id} ont été corrigées et un nouveau certificat n° {certificate_number} a été délivré. Le certificat n° {previous_certificate_number} n'est plus valable.",
        "Vous pouvez télécharger le nouveau certificat dans l'application.",
      ],
    },
    record_cancelled: {
      subject: "GBR : votre record a été annulé",
      lines: ["Le record {record_id} a été annulé. Motif : {reason}.", "Son certificat n'est plus valable."],
    },
    request_new: {
      subject: "GBR : nouvelle demande de record",
      lines: ["Une nouvelle demande de record attend d'être examinée."],
    },
    request_received: {
      subject: "GBR : nous avons reçu votre demande",
      lines: ["Nous avons reçu votre demande de record. Nous vous préviendrons lorsque GBR l'aura examinée."],
    },
    request_status_changed: {
      subject: "GBR : le statut de votre demande a changé",
      lines: ["Le statut de votre demande de record est désormais : {status_label}."],
    },
    request_inbox: {
      subject: "GBR : nouvelle demande de record de {first_name} {last_name}",
      lines: [
        "Nouvelle demande de record.",
        "Prénom : {first_name}",
        "Nom : {last_name}",
        "Âge : {age}",
        "Téléphone : {phone}",
        "E-mail : {email}",
        "Parent ou représentant légal : {guardian}",
        "Description : {description}",
      ],
    },
  },
};

// Appended to case e-mails when the caller passes case_url (APP_LINK_BASE is set).
const CASE_LINE: Record<Lang, string> = {
  en: "Open the application: {case_url}",
  ru: "Открыть заявку: {case_url}",
  fr: "Ouvrir la demande : {case_url}",
};

// Appended to the staff inbox e-mail when the caller passes request_url (PORTAL_URL is set).
const REQUEST_LINE: Record<Lang, string> = {
  en: "Open the request: {request_url}",
  ru: "Открыть заявку: {request_url}",
  fr: "Ouvrir la demande : {request_url}",
};

// Appended to refund e-mails for staff when the caller passes payment_url (PORTAL_URL is set).
const PAYMENT_LINE: Record<Lang, string> = {
  en: "Open the payment: {payment_url}",
  ru: "Открыть платёж: {payment_url}",
  fr: "Ouvrir le paiement : {payment_url}",
};

// Stripe refund failure_reason codes; an unknown code is shown as it is.
const REFUND_FAILURE: Record<Lang, Record<string, string>> = {
  en: {
    lost_or_stolen_card: "the card was reported lost or stolen",
    expired_or_canceled_card: "the card has expired or was cancelled",
    charge_for_pending_refund_disputed: "the payment is disputed",
    insufficient_funds: "the GBR Stripe balance is too low",
    declined: "the card issuer declined the refund",
    merchant_request: "the refund was cancelled in Stripe",
    unknown: "Stripe gave no reason",
  },
  ru: {
    lost_or_stolen_card: "карта заявлена как утерянная или украденная",
    expired_or_canceled_card: "карта просрочена или закрыта",
    charge_for_pending_refund_disputed: "по платежу открыт спор",
    insufficient_funds: "на балансе GBR в Stripe не хватает средств",
    declined: "банк карты отклонил возврат",
    merchant_request: "возврат отменён в Stripe",
    unknown: "Stripe не указал причину",
  },
  fr: {
    lost_or_stolen_card: "la carte a été déclarée perdue ou volée",
    expired_or_canceled_card: "la carte a expiré ou a été annulée",
    charge_for_pending_refund_disputed: "le paiement est contesté",
    insufficient_funds: "le solde Stripe de GBR est insuffisant",
    declined: "la banque de la carte a refusé le remboursement",
    merchant_request: "le remboursement a été annulé dans Stripe",
    unknown: "Stripe n'a pas indiqué de motif",
  },
};

// Only these values become anchors; applicant-controlled values stay escaped plain text.
const URL_KEYS = ["link", "case_url", "payment_url", "request_url"];

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fill(line: string, data: Record<string, string>, escape: boolean): string {
  return line.replace(/\{(\w+)\}/g, (_, k: string) => {
    const v = data[k] ?? "";
    return escape ? escapeHtml(v) : v;
  });
}

export function renderEmail(type: EmailType, locale: string, data: Record<string, string>): RenderedEmail {
  const lang = toLang(locale);
  const reason = data.reason ?? "";
  const values: Record<string, string> = {
    ...data,
    status_label: (type === "request_status_changed" ? REQUEST_STATUS : STATUS)[lang][data.status ?? ""] ?? data.status ?? "",
    reason_label: REFUND_FAILURE[lang][reason] ?? reason,
  };
  const t = TEMPLATES[lang][type];
  const lines = [
    ...t.lines,
    ...(values.case_url ? [CASE_LINE[lang]] : []),
    ...(values.payment_url ? [PAYMENT_LINE[lang]] : []),
    ...(values.request_url ? [REQUEST_LINE[lang]] : []),
  ];
  const text = lines.map((l) => fill(l, values, false)).join("\n\n");
  const anchor = (url: string) => url ? `<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>` : "";
  const body = lines.map((l) => {
    const anchored: Record<string, string> = { ...values };
    for (const k of URL_KEYS) anchored[k] = `\u0000${k}\u0000`;
    const html = fill(l, anchored, true);
    return `<p>${html.replace(/\u0000(\w+)\u0000/g, (_, k: string) => anchor(values[k] ?? ""))}</p>`;
  }).join("");
  const html =
    `<div style="font-family:${brand.fonts.family},Arial,sans-serif;color:${brand.colors.ink};max-width:560px">` +
    `<p style="margin:0 0 16px"><img src="${brand.emailLogoUrl}" alt="${brand.name}" width="64" height="64" style="display:block;border:0;border-radius:6px"></p>${body}</div>`;
  return { subject: fill(t.subject, values, false), html, text };
}
