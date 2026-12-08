import Image from 'next/image';
import { useState, type FormEvent } from 'react';
import type { MemberAccount } from '../lib/member-data';
import { logoutMember, navigateMember, refreshAccount } from '../lib/member-store';
import { GlassButton, GlassSurface } from './glass';

export function MemberEntry({ account, resetToken }: { account: MemberAccount | null | undefined; resetToken?: string }) {
  const [register, setRegister] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [resetDone, setResetDone] = useState(false);
  const [notice, setNotice] = useState('');
  const resetting = resetToken !== undefined && !resetDone;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const fields = event ? Object.fromEntries(new FormData(event.currentTarget)) : {};
    const action = !event ? 'logout' : resetting ? 'reset-password' : forgot ? 'forgot-password' : register ? 'register' : 'login';
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (action === 'logout') { await logoutMember(); return; }
      if (resetting && fields.password !== fields.confirm) {
        setError('Hai mật khẩu chưa giống nhau.');
        return;
      }
      const { confirm: _confirm, ...input } = fields;
      void _confirm;
      const response = await fetch('/api/session', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({ action, ...input, token: resetting ? resetToken : undefined }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        setError(result.error ?? 'Không thể hoàn tất. Bạn có thể thử lại.');
        return;
      }
      if (action === 'forgot-password') {
        setNotice('Nếu email có tài khoản, bạn sẽ nhận được liên kết đặt lại mật khẩu.');
        return;
      }
      if (action === 'reset-password') {
        setResetDone(true);
        await refreshAccount(true);
        window.history.replaceState(null, '', '#tai-khoan');
        setNotice('Đã đổi mật khẩu. Bạn có thể đăng nhập lại.');
        return;
      }
      const next = await refreshAccount(true);
      if (!next) { setError('Chưa tải được phiên. Hãy thử đăng nhập lại.'); return; }
      navigateMember(next && !Object.keys(next.state.weeks ?? {}).length ? 'bat-dau' : 'hom-nay');
    } catch {
      setError('Chưa kết nối được với máy chủ. Hãy thử lại.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="entry-center">
      <GlassSurface className="detail-card entry-card" aria-labelledby="entry-title">
        <Image className="brand-mark entry-logo" src="/bfit-brand.svg" width={66} height={51} alt="BFit Member" unoptimized />
        <h1 id="entry-title">{resetting ? 'Đặt lại mật khẩu' : forgot ? 'Quên mật khẩu' : account ? 'Tài khoản thành viên' : register ? 'Tạo tài khoản' : 'Đăng nhập'}</h1>
        {resetting ? <>
          <form className="settings-form entry-form" onSubmit={submit}>
            <label>Mật khẩu mới<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required /></label>
            <label>Nhập lại mật khẩu mới<input name="confirm" type="password" autoComplete="new-password" minLength={12} maxLength={128} required /></label>
            <GlassButton className="button-bright" type="submit" disabled={busy}>{busy ? 'Đang lưu…' : 'Đổi mật khẩu'}</GlassButton>
          </form>
          <a href="#tai-khoan">Về đăng nhập</a>
        </> : account === undefined ? <p role="status">Đang kiểm tra phiên của bạn…</p> : account ? (
          <>
            <p>{account.email}</p>
            <div className="entry-actions">
              <a className="glass-button" href={Object.keys(account.state.weeks ?? {}).length ? '#hom-nay' : '#bat-dau'}>Tiếp tục</a>
              <GlassButton onClick={() => void submit()} disabled={busy}>{busy ? 'Đang đăng xuất…' : 'Đăng xuất'}</GlassButton>
            </div>
          </>
        ) : (
          <>
            <form className="settings-form entry-form" onSubmit={submit} key={`${register}:${forgot}`}>
              {register && <label>Tên hiển thị<input name="name" autoComplete="name" maxLength={40} required /></label>}
              {register || forgot
                ? <label>Email<input name="email" type="email" autoComplete="email" maxLength={254} required /></label>
                : <label>Tên đăng nhập hoặc email<input name="email" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={254} required /></label>}
              {!forgot && <label>Mật khẩu<input name="password" type="password" autoComplete={register ? 'new-password' : 'current-password'} minLength={register ? 12 : 1} maxLength={128} required />
                {register && <small>Ít nhất 12 ký tự.</small>}
              </label>}
              <GlassButton className="button-bright" type="submit" disabled={busy}>{busy ? 'Đang xử lý…' : forgot ? 'Gửi liên kết đặt lại' : register ? 'Tạo tài khoản' : 'Đăng nhập'}</GlassButton>
            </form>
            <div className="entry-actions">
              <GlassButton disabled={busy} onClick={() => { setRegister(!register && !forgot); setForgot(false); setError(''); setNotice(''); }}>{forgot ? 'Về đăng nhập' : register ? 'Đã có tài khoản' : 'Tạo tài khoản mới'}</GlassButton>
              {!forgot && !register && <button className="entry-text-action" type="button" disabled={busy} onClick={() => { setForgot(true); setError(''); setNotice(''); }}>Quên mật khẩu?</button>}
            </div>
          </>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
      </GlassSurface>
    </div>
  );
}
