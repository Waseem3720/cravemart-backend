// Branded HTML and plain-text templates for CraveMart emails.

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildPasswordResetOtpEmail({ recipientName, code, expiresInMinutes = 5, isTest = false }) {
  const safeName = escapeHtml((recipientName || '').trim() || 'there');
  const safeCode = escapeHtml(String(code || ''));
  const mins = Math.max(1, Number(expiresInMinutes) || 5);
  const subject = isTest ? 'CraveMart Password Reset Code (Test Email)' : 'CraveMart Password Reset Code';
  const greeting = recipientName && String(recipientName).trim()
    ? `Hi ${String(recipientName).trim()},`
    : 'Hi there,';

  const text = [
    greeting,
    '',
    isTest
      ? 'This is a test email confirming your CraveMart SMTP configuration is working.'
      : 'We received a request to reset your CraveMart account password.',
    '',
    `Your 6-digit password reset code is: ${code}`,
    '',
    `This code will expire in ${mins} minutes and can only be used once.`,
    '',
    'Security notice: Never share this code with anyone. CraveMart staff will never ask you for your reset code.',
    'If you did not request a password reset, you can safely ignore this email.',
    '',
    '— CraveMart Platform Team',
  ].join('\n');

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>${escapeHtml(subject)}</title>
  </head>
  <body style="margin:0;padding:0;background:#F7F9F4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#26352D;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background:#FFFFFF;border:1px solid #DDE6D7;border-radius:20px;overflow:hidden;box-shadow:0 8px 28px rgba(23,107,69,0.08);">
            <tr>
              <td style="background:#176B45;padding:24px 28px;">
                <div style="font-size:20px;font-weight:800;letter-spacing:-0.02em;color:#FFFFFF;">
                  Crave<span style="color:#A8D94F;">Mart</span>
                </div>
                <div style="margin-top:4px;font-size:12px;color:#D8EBD9;">
                  Fresh &bull; Premium &bull; Trustworthy
                </div>
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                <h1 style="margin:0 0 12px;font-size:20px;font-weight:800;color:#26352D;">
                  ${isTest ? 'SMTP Test &amp; Reset Code Preview' : 'Password Reset Code'}
                </h1>
                <p style="margin:0 0 14px;font-size:14px;line-height:1.55;color:#26352D;">
                  Hi ${safeName},
                </p>
                <p style="margin:0 0 22px;font-size:14px;line-height:1.55;color:#44564C;">
                  ${isTest
                    ? 'This test email confirms your CraveMart email integration is properly configured. Below is a sample password reset code:'
                    : 'We received a request to reset your CraveMart account password. Enter the verification code below to set a new password:'}
                </p>
                <div style="margin:0 0 22px;padding:18px;background:#F0F6EC;border:1.5px dashed #176B45;border-radius:14px;text-align:center;">
                  <div style="font-size:11px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;color:#176B45;margin-bottom:6px;">
                    Your 6-Digit Reset Code
                  </div>
                  <div style="font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:32px;font-weight:800;letter-spacing:0.25em;color:#176B45;">
                    ${safeCode}
                  </div>
                </div>
                <p style="margin:0 0 16px;font-size:13px;line-height:1.5;color:#44564C;">
                  This code expires in <strong>${mins} minutes</strong> and can only be used once.
                </p>
                <div style="padding:12px 14px;border-radius:10px;background:#FFF7E8;border:1px solid #F2A93B;font-size:12px;line-height:1.5;color:#6E4B0D;">
                  <strong>Security warning:</strong> Never share this code with anyone. CraveMart will never ask you for your password reset code. If you did not request this, you can safely ignore this email.
                </div>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 28px;border-top:1px solid #E7EEE2;background:#F7F9F4;font-size:11px;color:#5D6E64;">
                &copy; ${new Date().getUTCFullYear()} CraveMart Platform &middot; Automated security message
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, text, html };
}

module.exports = { buildPasswordResetOtpEmail, escapeHtml };
