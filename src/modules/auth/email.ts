/**
 * Нормализация email для хранения и поиска: обрезка пробелов по краям и нижний регистр.
 * Пароли этой функцией обрабатывать нельзя — пробелы в пароле значимы.
 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
