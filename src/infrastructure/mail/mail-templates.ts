export type MailKind =
  | 'verify'
  | 'reset'
  | 'admin-invite'
  | 'approved'
  | 'rejected'
  | 'blocked'
  | 'admin-privileged-verified';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface TokenMailParams {
  to: string;
  fullName: string;
  token: string;
  appOrigin: string;
}

/** Срок действия ссылки подтверждения email — совпадает с VERIFY_TOKEN_TTL_MS. */
export const VERIFY_LINK_TTL_HOURS = 24;
/** Срок действия ссылки сброса пароля — совпадает с RESET_TOKEN_TTL_MS. */
export const RESET_LINK_TTL_MINUTES = 30;

const APP_NAME = 'Четверочка';

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function buildTokenLink(appOrigin: string, path: string, token: string): string {
  return `${appOrigin}${path}#token=${encodeURIComponent(token)}`;
}

function textParagraphs(paragraphs: readonly string[]): string {
  return paragraphs.join('\n\n');
}

function htmlParagraphs(paragraphs: readonly string[]): string {
  return paragraphs.map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`).join('');
}

function htmlLinkParagraph(link: string, label: string): string {
  return `<p><a href="${escapeHtml(link)}">${escapeHtml(label)}</a></p>`;
}

export function buildVerificationMail(params: TokenMailParams): MailMessage {
  const link = buildTokenLink(params.appOrigin, '/verify', params.token);
  const greeting = `Здравствуйте, ${params.fullName}!`;
  const intro = `Подтвердите адрес электронной почты в приложении «${APP_NAME}». Ссылка действует ${VERIFY_LINK_TTL_HOURS} часа.`;
  const footnote = 'Если вы не регистрировались, просто проигнорируйте это письмо.';
  const label = 'Подтвердить адрес почты';
  return {
    to: params.to,
    subject: `Подтверждение адреса электронной почты — ${APP_NAME}`,
    text: textParagraphs([greeting, intro, link, footnote]),
    html: `${htmlParagraphs([greeting, intro])}${htmlLinkParagraph(link, label)}${htmlParagraphs([footnote])}`,
  };
}

export function buildPasswordResetMail(params: TokenMailParams): MailMessage {
  const link = buildTokenLink(params.appOrigin, '/reset-password', params.token);
  const greeting = `Здравствуйте, ${params.fullName}!`;
  const intro = `Вы запросили сброс пароля в приложении «${APP_NAME}». Ссылка действует ${RESET_LINK_TTL_MINUTES} минут.`;
  const footnote = 'Если вы не запрашивали сброс пароля, просто проигнорируйте это письмо.';
  const label = 'Задать новый пароль';
  return {
    to: params.to,
    subject: `Сброс пароля — ${APP_NAME}`,
    text: textParagraphs([greeting, intro, link, footnote]),
    html: `${htmlParagraphs([greeting, intro])}${htmlLinkParagraph(link, label)}${htmlParagraphs([footnote])}`,
  };
}

export function buildAdminInviteMail(params: TokenMailParams): MailMessage {
  const link = buildTokenLink(params.appOrigin, '/reset-password', params.token);
  const greeting = `Здравствуйте, ${params.fullName}!`;
  const intro = `Вас пригласили стать администратором приложения «${APP_NAME}». Установите пароль по ссылке. Ссылка действует ${RESET_LINK_TTL_MINUTES} минут.`;
  const footnote = 'Если вы не ожидали приглашение, сообщите об этом действующему администратору.';
  const label = 'Установить пароль';
  return {
    to: params.to,
    subject: `Приглашение администратора — ${APP_NAME}`,
    text: textParagraphs([greeting, intro, link, footnote]),
    html: `${htmlParagraphs([greeting, intro])}${htmlLinkParagraph(link, label)}${htmlParagraphs([footnote])}`,
  };
}

export function buildRegistrationApprovedMail(params: {
  to: string;
  fullName: string;
}): MailMessage {
  const greeting = `Здравствуйте, ${params.fullName}!`;
  const body = `Администратор одобрил вашу регистрацию в приложении «${APP_NAME}». Теперь вы можете войти.`;
  return {
    to: params.to,
    subject: `Регистрация одобрена — ${APP_NAME}`,
    text: textParagraphs([greeting, body]),
    html: htmlParagraphs([greeting, body]),
  };
}

export function buildRegistrationRejectedMail(params: {
  to: string;
  fullName: string;
  reason: string;
}): MailMessage {
  const greeting = `Здравствуйте, ${params.fullName}!`;
  const body = `К сожалению, администратор отклонил вашу регистрацию в приложении «${APP_NAME}».`;
  const reason = `Причина: ${params.reason}`;
  return {
    to: params.to,
    subject: `Регистрация отклонена — ${APP_NAME}`,
    text: textParagraphs([greeting, body, reason]),
    html: htmlParagraphs([greeting, body, reason]),
  };
}

export function buildAccountBlockedMail(params: {
  to: string;
  fullName: string;
  reason: string;
}): MailMessage {
  const greeting = `Здравствуйте, ${params.fullName}!`;
  const body = `Доступ к вашей учётной записи в приложении «${APP_NAME}» заблокирован администратором.`;
  const reason = `Причина: ${params.reason}`;
  return {
    to: params.to,
    subject: `Доступ к учётной записи заблокирован — ${APP_NAME}`,
    text: textParagraphs([greeting, body, reason]),
    html: htmlParagraphs([greeting, body, reason]),
  };
}

export function buildAdminPrivilegedVerifiedMail(params: {
  to: string;
  adminFullName: string;
  applicantFullName: string;
  applicantEmail: string;
  applicantRole: string;
}): MailMessage {
  const greeting = `Здравствуйте, ${params.adminFullName}!`;
  const body = `Пользователь ${params.applicantFullName} (${params.applicantEmail}) подтвердил адрес электронной почты. Роль: ${params.applicantRole}. Регистрация ожидает одобрения администратора.`;
  return {
    to: params.to,
    subject: `Подтверждена почта привилегированной роли — ${APP_NAME}`,
    text: textParagraphs([greeting, body]),
    html: htmlParagraphs([greeting, body]),
  };
}
