export function resetMailConfig() {
  const { BFIT_RESET_MAIL_KEY: key, BFIT_RESET_MAIL_FROM: from, BFIT_APP_ORIGIN: origin } = process.env;
  if (!key || !from || !origin) return undefined;
  const endpoint = process.env.BFIT_RESET_MAIL_TEST_URL;
  try {
    const app = new URL(origin);
    const test = endpoint ? new URL(endpoint) : undefined;
    if (test && (test.protocol !== 'http:' || test.hostname !== '127.0.0.1' || app.origin !== `http://localhost:${app.port}`)) return undefined;
    if (app.protocol !== 'https:' && (!test || app.protocol !== 'http:' || app.hostname !== 'localhost')) return undefined;
    return { key, from, app: app.origin, endpoint: test?.href ?? 'https://api.resend.com/emails' };
  } catch {
    return undefined;
  }
}

export function resetLink(app: string, token: string) {
  const url = new URL(app);
  url.hash = `dat-lai-mat-khau?ma=${token}`;
  return url.href;
}

export async function sendResetMail(config: NonNullable<ReturnType<typeof resetMailConfig>>, email: string, token: string, kind: 'reset' | 'invite' = 'reset') {
  const url = new URL(resetLink(config.app, token));
  try {
    const delivered = await fetch(config.endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: `Bearer ${config.key}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        from: config.from, to: [email], subject: kind === 'invite' ? 'Kích hoạt tài khoản BFit Member' : 'Đặt lại mật khẩu BFit Member',
        text: kind === 'invite'
          ? `BFit đã tạo tài khoản BFit Member cho bạn. Mở liên kết trong 7 ngày để đặt mật khẩu và kích hoạt:\n${url.href}\n\nNếu bạn không mong đợi thư này, hãy bỏ qua.`
          : `Mở liên kết đặt lại mật khẩu trong 30 phút:\n${url.href}\n\nNếu bạn không yêu cầu, hãy bỏ qua thư này.`,
      }),
    });
    if (!delivered.ok) console.error('BFit password reset email was rejected by the delivery provider.');
    return delivered.ok;
  } catch {
    console.error('BFit password reset email could not be delivered.');
    return false;
  }
}
