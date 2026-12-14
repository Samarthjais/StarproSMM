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

export async function sendMail(
  db: DbClient,
  opts: SendMailOptions
): Promise<{ sent: boolean; reason?: string }> {
  const s = await getSettingsMap(db);
  const host = s.smtp_host?.trim();
  const user = s.smtp_user?.trim();
  const pass = decryptSecret(s.smtp_pass_enc || '');
  const port = Number(s.smtp_port || 587);
  const from = s.smtp_from?.trim() || user || 'no-reply@starprosmm.local';

  if (!host || !user || !pass) {
    return { sent: false, reason: 'SMTP is not configured in Settings.' };
  }

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass },
  });

  await transporter.sendMail({
    from: `"${s.site_name || 'StarproSMM'}" <${from}>`,
    to: opts.to,
    subject: opts.subject,
    html: opts.html,
    text: opts.text,
  });

  return { sent: true };
}
