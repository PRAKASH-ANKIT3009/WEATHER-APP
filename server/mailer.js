import nodemailer from 'nodemailer';

function mailConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_PORT && process.env.SMTP_USER && process.env.SMTP_PASS && process.env.MAIL_FROM);
}

export async function sendPasswordResetEmail({ to, resetUrl }) {
  if (!mailConfigured()) {
    if (process.env.NODE_ENV !== 'production') console.info(`[password-reset] Configure SMTP to email this local reset link: ${resetUrl}`);
    throw new Error('Password-reset email is not configured.');
  }
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT),
    secure: String(process.env.SMTP_SECURE || '').toLowerCase() === 'true',
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
  });
  await transport.sendMail({
    from: process.env.MAIL_FROM,
    to,
    subject: 'Reset your Mausam Saathi password',
    text: `We received a password reset request for your Mausam Saathi account. Open this link within 20 minutes to set a new password:\n\n${resetUrl}\n\nIf you did not request this, you can ignore this email.`,
    html: `<p>We received a password reset request for your <strong>Mausam Saathi</strong> account.</p><p><a href="${resetUrl}">Set a new password</a></p><p>This link expires in 20 minutes. If you did not request it, you can safely ignore this email.</p>`
  });
}
