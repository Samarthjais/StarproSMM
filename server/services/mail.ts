import nodemailer from 'nodemailer';
import type { DbClient } from '../db/adapter.js';
import { getSettingsMap } from './settings.js';
import { decryptSecret } from '../utils/crypto.js';

export interface SendMailOptions {
  to: string;
  subject: string;
  html: string;
  text?: string;
}

export function sanitizeHeaderText(raw: string, maxLen = 200): string {
  return raw
    .replace(/[\r\n\0<>"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function isCleanEmailAddress(raw: string): boolean {
  if (!raw || /[\r\n\0\s<>]/.test(raw)) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw);
}

export async function sendMail(
  db: DbClient,
  opts: SendMailOptions
): Promise<{ sent: boolean; reason?: string }> {
  const s = await getSettingsMap(db);
  const host = s.smtp_host?.trim();
  const user = s.smtp_user?.trim();
  const pass = decryptSecret(s.smtp_pass_enc || '');
  const port = Number(s.smtp_port || 587);
  const fromEmail = sanitizeHeaderText(s.smtp_from?.trim() || user || 'no-reply@starprosmm.local', 180).replace(
    /\s+/g,
    ''
  );
  const toEmail = opts.to.trim();

  if (!host || !user || !pass) {
    return { sent: false, reason: 'SMTP is not configured in Settings.' };
  }
  if (!isCleanEmailAddress(toEmail)) {
    return { sent: false, reason: 'Invalid recipient email address.' };
  }
  if (!isCleanEmailAddress(fromEmail)) {
    return { sent: false, reason: 'Invalid sender SMTP email configuration.' };
  }

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass },
    disableFileAccess: true,
    disableUrlAccess: true,
  });

  const siteLabel = sanitizeHeaderText(s.site_name || 'StarproSMM', 80) || 'StarproSMM';
  const subject = sanitizeHeaderText(opts.subject, 200) || 'Notification';

  await transporter.sendMail({
    from: `"${siteLabel}" <${fromEmail}>`,
    to: toEmail,
    subject,
    html: opts.html,
    text: opts.text,
  });

  return { sent: true };
}
