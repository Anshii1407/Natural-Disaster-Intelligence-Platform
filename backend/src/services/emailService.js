import nodemailer from 'nodemailer';

/**
 * Checks whether required SMTP environment variables are configured.
 */
export function getSmtpConfig() {
  const host = (process.env.SMTP_HOST || '').trim();
  const port = parseInt(process.env.SMTP_PORT || '587', 10);
  const secureEnv = String(process.env.SMTP_SECURE || '').trim().toLowerCase();
  const secure = secureEnv === 'true' || port === 465;
  const user = (process.env.SMTP_USER || '').trim();
  const pass = (process.env.SMTP_PASS || '').trim();
  const from = (process.env.SMTP_FROM || user || '').trim();

  const configured = Boolean(host && Number.isFinite(port) && port > 0 && user && pass && from);

  return {
    configured,
    host,
    port,
    secure,
    user,
    pass,
    from,
  };
}

export function isEmailDeliveryConfigured() {
  return getSmtpConfig().configured;
}

/**
 * Sends a password-reset email when SMTP is configured.
 * If SMTP is not configured, logs a clear configuration warning without
 * exposing reset tokens in production logs or API responses.
 */
export async function sendPasswordResetEmail({
  to,
  recipientName = 'User',
  resetUrl,
  expiresMinutes = 20,
}) {
  const smtp = getSmtpConfig();

  if (!smtp.configured) {
    console.warn(
      '[Auth Email] SMTP delivery is NOT configured (missing SMTP_HOST, SMTP_USER, or SMTP_PASS). Password reset email was not sent.'
    );
    return {
      sent: false,
      configured: false,
      reason: 'SMTP_NOT_CONFIGURED',
    };
  }

  const transporter = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    auth: {
      user: smtp.user,
      pass: smtp.pass,
    },
  });

  const safeName = String(recipientName || 'User').replace(/[<>]/g, '');
  const subject = 'Natural Disaster Intelligence Platform — Password Reset Request';
  const textBody = [
    `Hello ${safeName},`,
    '',
    'We received a request to reset the password for your Natural Disaster Intelligence Platform account.',
    `Open the link below within ${expiresMinutes} minutes to set a new password:`,
    '',
    resetUrl,
    '',
    'This link can only be used once. If you did not request a password reset, you can safely ignore this email.',
  ].join('\n');

  const htmlBody = `
    <div style="font-family: Arial, sans-serif; line-height: 1.5; color: #1e293b; max-width: 560px;">
      <h2 style="color: #0f172a;">Password Reset Request</h2>
      <p>Hello ${safeName},</p>
      <p>We received a request to reset your Natural Disaster Intelligence Platform account password.</p>
      <p>Click the link below within <strong>${expiresMinutes} minutes</strong> to choose a new password (valid for single use only):</p>
      <p style="margin: 20px 0;">
        <a href="${resetUrl}" style="background: #2563eb; color: #ffffff; padding: 10px 18px; border-radius: 6px; text-decoration: none; font-weight: bold;">
          Reset Password
        </a>
      </p>
      <p style="font-size: 12px; color: #475569;">If the button does not work, copy and paste this link into your browser:<br />${resetUrl}</p>
      <p style="font-size: 12px; color: #64748b;">If you did not request this reset, no further action is needed.</p>
    </div>
  `.trim();

  await transporter.sendMail({
    from: smtp.from,
    to,
    subject,
    text: textBody,
    html: htmlBody,
  });

  return {
    sent: true,
    configured: true,
  };
}
