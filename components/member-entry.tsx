import Image from 'next/image';
import { useState, type FormEvent } from 'react';
import type { MemberAccount } from '../lib/member-data';
import { navigateMember, refreshAccount } from '../lib/member-store';
import { GlassButton, GlassSurface } from './glass';

export function MemberEntry({ account }: { account: MemberAccount | null | undefined }) {
  const [register, setRegister] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const fields = event ? Object.fromEntries(new FormData(event.currentTarget)) : {};
    const action = event ? register ? 'register' : 'login' : 'logout';
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...fields }) });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        setError(result.error ?? 'Không thể hoàn tất. Bạn có thể thử lại.');
        return;
      }
      const next = await refreshAccount(true);
      if (action !== 'logout' && !next) { setError('Chưa tải được phiên. Hãy thử đăng nhập lại.'); return; }
      navigateMember(next && !next.state.profile ? 'bat-dau' : 'hom-nay');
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
        <h1 id="entry-title">{account ? 'Tài khoản thành viên' : register ? 'Tạo tài khoản' : 'Đăng nhập'}</h1>
        {account === undefined ? <p role="status">Đang kiểm tra phiên của bạn…</p> : account ? (
          <>
            <p>{account.email}</p>
            <div className="entry-actions">
              <a className="glass-button" href={account.state.profile ? '#hom-nay' : '#bat-dau'}>Tiếp tục</a>
              <GlassButton onClick={() => void submit()} disabled={busy}>{busy ? 'Đang đăng xuất…' : 'Đăng xuất'}</GlassButton>
            </div>
          </>
        ) : (
          <>
            <form className="settings-form entry-form" onSubmit={submit} key={String(register)}>
              {register && <label>Tên hiển thị<input name="name" autoComplete="name" maxLength={40} required /></label>}
              <label>Email<input name="email" type="email" autoComplete="email" maxLength={254} required /></label>
              <label>Mật khẩu<input name="password" type="password" autoComplete={register ? 'new-password' : 'current-password'} minLength={register ? 12 : 1} maxLength={128} required />
                {register && <small>Ít nhất 12 ký tự.</small>}
              </label>
              <GlassButton className="button-bright" type="submit" disabled={busy}>{busy ? 'Đang xử lý…' : register ? 'Tạo tài khoản' : 'Đăng nhập'}</GlassButton>
            </form>
            <div className="entry-actions">
              <GlassButton disabled={busy} onClick={() => { setRegister(!register); setError(''); }}>{register ? 'Đã có tài khoản' : 'Tạo tài khoản mới'}</GlassButton>
              <a href="#hom-nay">Dùng lịch mẫu</a>
            </div>
          </>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
      </GlassSurface>
    </div>
  );
}
