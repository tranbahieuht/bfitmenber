import { ArrowLeft, ArrowRight, Check, Sparkle } from 'lucide-react';
import Image from 'next/image';
import { useState, type FormEvent } from 'react';
import type { MemberAccount, MemberProfile } from '../lib/member-data';
import { navigateMember, refreshAccount } from '../lib/member-store';
import { blankProfile, starterPlan } from '../lib/onboarding';
import { clock, formatDuration, minutesOf, type DayPlan } from '../lib/plan';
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

const steps = [
  { prompt: 'Bạn muốn dành thời gian cho điều gì nhiều hơn?', detail: 'Mục tiêu và nhịp sinh hoạt giúp mình đặt ưu tiên cho kế hoạch.', fields: [
    ['goal', 'Mục tiêu của bạn'], ['routine', 'Nhịp sinh hoạt tuần gần đây'],
  ] },
  { prompt: 'Một ngày làm việc của bạn thường bắt đầu và kết thúc lúc nào?', detail: 'Mình sẽ chừa thời gian cho công việc, bữa ăn và nghỉ ngơi.', fields: [
    ['workStart', 'Bắt đầu làm việc', 'time'], ['workEnd', 'Kết thúc làm việc', 'time'], ['fixed', 'Lịch cố định của bạn'],
  ] },
  { prompt: 'Bạn muốn vận động và nghỉ ngơi theo nhịp nào?', detail: 'Giờ nghỉ bạn chia sẻ sẽ được bảo vệ khi BANA đề xuất dời lịch.', fields: [
    ['movement', 'Vận động bạn thấy phù hợp'], ['meals', 'Thói quen ăn uống'], ['sleepStart', 'Giờ đi ngủ', 'time'], ['sleepEnd', 'Giờ thức dậy', 'time'],
  ] },
  { prompt: 'Có giới hạn nào bạn muốn mình tôn trọng?', detail: 'Chỉ chia sẻ những gì bạn muốn dùng để sắp xếp lịch.', fields: [
    ['limits', 'Giới hạn hoặc ưu tiên của bạn'],
  ] },
] as const;

export function MemberOnboarding({ name, existing, onConfirm }: { name: string; existing?: MemberProfile; onConfirm: (profile: MemberProfile, plan: DayPlan) => Promise<boolean> }) {
  const [step, setStep] = useState(0);
  const [profile, setProfile] = useState(existing ?? blankProfile);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');
  const current = steps[step];
  const candidate = current ? undefined : starterPlan(profile);

  function continueStep(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = Object.fromEntries(new FormData(event.currentTarget));
    const next = { ...profile, ...input };
    if (current === steps[1] && (Boolean(next.workStart) !== Boolean(next.workEnd) || next.workStart && minutesOf(next.workStart)! >= minutesOf(next.workEnd)!)) {
      setIssue('Hãy nhập cả hai giờ làm việc, với giờ kết thúc sau giờ bắt đầu, hoặc bỏ qua phần này.');
      return;
    }
    if (current === steps[2] && (Boolean(next.sleepStart) !== Boolean(next.sleepEnd) || next.sleepStart && next.sleepStart === next.sleepEnd)) {
      setIssue('Hãy nhập cả giờ đi ngủ và giờ thức dậy khác nhau, hoặc bỏ qua phần này.');
      return;
    }
    setIssue('');
    setProfile(next);
    setStep(step + 1);
  }

  async function save() {
    if (!candidate) return;
    setBusy(true);
    if (await onConfirm(profile, candidate)) navigateMember('hom-nay');
    else setIssue('Chưa lưu được kế hoạch. Bạn có thể thử lại.');
    setBusy(false);
  }

  return (
    <div className="entry-center">
      <GlassSurface className="detail-card entry-card onboarding-card" aria-labelledby="onboarding-title">
        <div className="detail-icon"><Sparkle size={20} aria-hidden="true" /></div>
        <h1 id="onboarding-title">{candidate ? 'Xem lại kế hoạch đầu tiên' : `Làm quen với BANA, ${name}`}</h1>
        {current ? (
          <>
            <progress value={step + 1} max={steps.length} aria-label={`Bước ${step + 1} / ${steps.length}`} />
            <div className="onboarding-prompt"><h2>{current.prompt}</h2><p>{current.detail}</p></div>
            <form className="settings-form onboarding-form" onSubmit={continueStep} key={step}>
              {current.fields.map(([field, label, type]) => (
                <label key={field}>{label}<input name={field} type={type || 'text'} maxLength={220} defaultValue={profile[field]} /></label>
              ))}
              <div className="entry-actions">
                {step > 0 && <GlassButton onClick={() => { setIssue(''); setStep(step - 1); }}><ArrowLeft size={15} />Quay lại</GlassButton>}
                <GlassButton onClick={() => { setIssue(''); setStep(step + 1); }}>Bỏ qua</GlassButton>
                <GlassButton type="submit" className="button-bright">Tiếp tục<ArrowRight size={15} /></GlassButton>
              </div>
            </form>
          </>
        ) : (
          <>
            <p>{existing ? 'Hồ sơ đã có kế hoạch. Bạn có thể lưu lại các ưu tiên vừa chỉnh.' : 'Duyệt lịch đề xuất hôm nay trước khi áp dụng.'}</p>
            {!existing && <ul className="starter-list">{candidate?.activities.map(item => <li key={item.id}><time>{clock(item.start)}</time><strong>{item.title}</strong><small>{formatDuration(item.duration)}</small></li>)}</ul>}
            <div className="entry-actions">
              <GlassButton disabled={busy} onClick={() => { setIssue(''); setStep(steps.length - 1); }}><ArrowLeft size={15} />Chỉnh thông tin</GlassButton>
              <GlassButton className="button-bright" disabled={busy} onClick={() => void save()}><Check size={16} />{busy ? 'Đang lưu…' : existing ? 'Lưu ưu tiên' : 'Áp dụng kế hoạch'}</GlassButton>
            </div>
          </>
        )}
        {issue && <p className="form-error" role="alert">{issue}</p>}
      </GlassSurface>
    </div>
  );
}
