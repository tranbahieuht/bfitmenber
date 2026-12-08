'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { GlassButton } from '../glass';
import { adminCall } from './admin-client';
import styles from './admin.module.css';

export function AdminLogin() {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [needsCode, setNeedsCode] = useState(false);
  const codeInput = useRef<HTMLInputElement>(null);
  useEffect(() => { if (needsCode) codeInput.current?.focus(); }, [needsCode]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    const code = form.get('code');
    const result = await adminCall('/api/admin/session', 'POST', { action: 'login', email: String(form.get('email') ?? '').trim(),
      password: String(form.get('password') ?? ''), code: typeof code === 'string' ? code.replace(/\s/g, '') : undefined });
    setBusy(false);
    if (result.status === 428) setNeedsCode(true);
    else if (result.error) setError(result.error);
    else window.location.assign(new URL('/admin', window.location.origin));
  }
  return <main className={styles.login}>
    <div className="site-backdrop" aria-hidden="true" />
    <form className={`glass-surface ${styles.loginCard} ${styles.form}`} onSubmit={submit}>
      <div><p className={styles.muted}>BFit Admin</p><h1>Đăng nhập quản trị</h1></div>
      <label>Tên đăng nhập hoặc email<input name="email" required autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={254} onChange={() => setNeedsCode(false)} /></label>
      <label>Mật khẩu<input name="password" type="password" required autoComplete="current-password" maxLength={128} onChange={() => setNeedsCode(false)} /></label>
      {needsCode && <label>Mã xác thực 6 số<input ref={codeInput} name="code" inputMode="numeric" pattern="\d{6}" required autoComplete="one-time-code" maxLength={6} /></label>}
      {error && <p className={styles.error} role="alert">{error}</p>}
      <GlassButton type="submit" className="button-bright" disabled={busy}>{busy ? 'Đang xác minh…' : 'Đăng nhập'}</GlassButton>
      <p className={styles.muted}>Khu vực dành cho đội ngũ BFit. Mọi truy cập đều được ghi nhật ký.</p>
    </form>
  </main>;
}
