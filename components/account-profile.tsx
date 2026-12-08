'use client';

import { LogOut } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { angles, bodySummary, bodyWeek, genderLabels, genders, trainingPlaceLabels, trainingPlaces, workNatureLabels, workNatures, type BodyProfile } from '../lib/body';
import { changeEmail } from '../lib/body-client';
import type { LifeProfile } from '../lib/life-data';
import type { MemberState } from '../lib/member-data';
import { logoutMember, memberCommand, refreshAccount } from '../lib/member-store';
import { profileFieldLabels, type ProfileFields } from '../lib/member-support';
import { blankProfile } from '../lib/onboarding';
import { GlassButton, GlassSurface } from './glass';
import { usePhotoTimeline } from './body-progress';
import { PhotoSlot, PhotoTips } from './photo-slot';
import styles from './body.module.css';

type Choice = readonly (readonly [string, string])[];
const activity: Choice = [['low', 'Ít vận động'], ['moderate', 'Vừa phải'], ['high', 'Thường xuyên']];
const experience: Choice = [['starting', 'Mới bắt đầu'], ['regular', 'Đã tập đều'], ['experienced', 'Có kinh nghiệm']];
const equipment: Choice = [['none', 'Không dùng dụng cụ'], ['home-weights', 'Tạ tại nhà'], ['gym', 'Thiết bị phòng tập']];

function Select({ name, label, options, value }: { name: string; label: string; options: Choice; value?: string }) {
  return <label>{label}<select name={name} defaultValue={value ?? ''}>
    <option value="">Chưa chọn</option>{options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
  </select></label>;
}

const number = (form: FormData, key: string) => {
  const raw = String(form.get(key) ?? '').replace(',', '.').trim();
  return raw ? Math.round(Number(raw) * 10) / 10 : undefined;
};
const text = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

export function AccountProfile({ member, email, today }: { member: MemberState; email: string; today: string }) {
  const life = member.life?.profile ?? {};
  const body = member.body?.profile ?? {};
  const profile = member.profile ?? blankProfile;
  const summary = bodySummary(member, today);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ text: string; failed?: boolean }>();
  const [emailStatus, setEmailStatus] = useState<{ text: string; failed?: boolean }>();
  const timeline = usePhotoTimeline();
  const week = bodyWeek();
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const numbers = { heightCm: number(form, 'heightCm'), weightKg: number(form, 'weightKg'), startingKg: number(form, 'startingKg'), targetKg: number(form, 'targetKg') };
    if (numbers.heightCm !== undefined && (numbers.heightCm < 100 || numbers.heightCm > 250)) return setStatus({ text: 'Chiều cao từ 100 đến 250 cm.', failed: true });
    for (const key of ['weightKg', 'startingKg', 'targetKg'] as const) {
      const value = numbers[key];
      if (value !== undefined && (!Number.isFinite(value) || value < 25 || value > 350)) return setStatus({ text: 'Cân nặng từ 25 đến 350 kg.', failed: true });
    }
    const pick = <T extends object>(values: T) => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined && value !== '')) as Partial<T>;
    const lifeProfile: LifeProfile = { ...life, ...pick({
      heightCm: numbers.heightCm, weightKg: numbers.weightKg, occupation: text(form, 'occupation'), movementLimits: text(form, 'movementLimits'),
      activity: text(form, 'activity') as LifeProfile['activity'], experience: text(form, 'experience') as LifeProfile['experience'],
      equipment: text(form, 'equipment') as LifeProfile['equipment'],
    }) };
    for (const key of ['occupation', 'movementLimits', 'activity', 'experience', 'equipment', 'heightCm'] as const) {
      if (!form.get(key)) delete lifeProfile[key];
    }
    const nextBody: BodyProfile = pick({
      birthDate: text(form, 'birthDate'), gender: text(form, 'gender') as BodyProfile['gender'], targetKg: numbers.targetKg, startingKg: numbers.startingKg ?? body.startingKg,
      trainingPlace: text(form, 'trainingPlace') as BodyProfile['trainingPlace'], equipmentNotes: text(form, 'equipmentNotes'),
      workNature: text(form, 'workNature') as BodyProfile['workNature'], sharePhotos: form.has('sharePhotos'),
    });
    const nextProfile = { ...blankProfile, ...profile, goal: text(form, 'goal'), routine: text(form, 'routine'),
      workStart: text(form, 'workStart'), workEnd: text(form, 'workEnd'), sleepStart: text(form, 'sleepStart'), sleepEnd: text(form, 'sleepEnd') };
    setBusy(true);
    setStatus(undefined);
    const saved = await memberCommand({ action: 'profile', name: text(form, 'name'), profile: nextProfile, lifeProfile, body: nextBody });
    setBusy(false);
    if (saved) setDirty(false);
    setStatus(saved ? { text: 'Đã lưu hồ sơ. BANA sẽ dùng thông tin mới khi lập kế hoạch.' } : { text: 'Chưa lưu được. Kiểm tra các trường và thử lại.', failed: true });
  }

  async function saveEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = event.currentTarget;
    const form = new FormData(target);
    const issue = await changeEmail(text(form, 'email').toLowerCase(), String(form.get('password') ?? ''));
    if (!issue) { target.reset(); void refreshAccount(); }
    setEmailStatus(issue ? { text: issue, failed: true } : { text: 'Đã cập nhật email đăng nhập.' });
  }

  const current = (angle: typeof angles[number]) => timeline.photos?.find(photo => photo.week === week && photo.angle === angle);
  return <div className={styles.account}>
    <header className={styles.accountHeader}>
      <div><p className={styles.kicker}>Tài khoản</p><h2>{member.name || 'Hồ sơ của bạn'}</h2><p>{email}</p></div>
      <GlassButton onClick={() => void logoutMember()}><LogOut size={15} aria-hidden="true" />Đăng xuất</GlassButton>
    </header>
    <form className={styles.profileForm} onSubmit={save} onInput={() => setDirty(true)} key={`${member.name}:${JSON.stringify([life, body, profile])}`}>
      <GlassSurface className={styles.card} aria-labelledby="personal-title">
        <h3 id="personal-title">Thông tin cá nhân</h3>
        <div className={styles.fields}>
          <label>Họ và tên<input name="name" required maxLength={40} defaultValue={member.name} autoComplete="name" /></label>
          <label>Ngày sinh<input name="birthDate" type="date" max={today} defaultValue={body.birthDate} /></label>
          <Select name="gender" label="Giới tính (không bắt buộc)" options={genders.map(key => [key, genderLabels[key]] as const)} value={body.gender} />
          <label>Nghề nghiệp<input name="occupation" maxLength={220} defaultValue={life.occupation} /></label>
          <Select name="workNature" label="Đặc điểm công việc" options={workNatures.map(key => [key, workNatureLabels[key]] as const)} value={body.workNature} />
          <label>Giờ bắt đầu làm<input name="workStart" type="time" defaultValue={profile.workStart} /></label>
          <label>Giờ kết thúc làm<input name="workEnd" type="time" defaultValue={profile.workEnd} /></label>
          <Select name="activity" label="Vận động hằng ngày" options={activity} value={life.activity} />
          <label>Giờ ngủ<input name="sleepStart" type="time" defaultValue={profile.sleepStart} /></label>
          <label>Giờ thức dậy<input name="sleepEnd" type="time" defaultValue={profile.sleepEnd} /></label>
          <label className={styles.wide}>Thói quen sinh hoạt<input name="routine" maxLength={220} defaultValue={profile.routine} /></label>
          <label className={styles.wide}>Mục tiêu cá nhân<input name="goal" maxLength={220} defaultValue={profile.goal} /></label>
        </div>
      </GlassSurface>

      <GlassSurface className={styles.card} aria-labelledby="body-title">
        <header><h3 id="body-title">Body Profile</h3>
          {summary.bmi !== undefined && <p className={styles.bmi}>BMI <strong>{summary.bmi.toLocaleString('vi-VN')}</strong><small>Chỉ số tham khảo cho người trưởng thành</small></p>}</header>
        <div className={styles.fields}>
          <label>Chiều cao (cm)<input name="heightCm" inputMode="decimal" defaultValue={life.heightCm ?? ''} /></label>
          <label>Cân nặng hiện tại (kg)<input name="weightKg" inputMode="decimal" defaultValue={life.weightKg ?? ''} /></label>
          <label>Cân nặng ban đầu (kg)<input name="startingKg" inputMode="decimal" defaultValue={body.startingKg ?? ''} /></label>
          <label>Cân nặng mục tiêu (nếu có)<input name="targetKg" inputMode="decimal" defaultValue={body.targetKg ?? ''} /></label>
          <Select name="experience" label="Kinh nghiệm tập luyện" options={experience} value={life.experience} />
          <Select name="trainingPlace" label="Điều kiện tập luyện" options={trainingPlaces.map(key => [key, trainingPlaceLabels[key]] as const)} value={body.trainingPlace} />
          <Select name="equipment" label="Thiết bị hiện có" options={equipment} value={life.equipment} />
          <label>Thiết bị khác<input name="equipmentNotes" maxLength={220} defaultValue={body.equipmentNotes} placeholder="Ví dụ: dây kháng lực, thảm" /></label>
          <label className={styles.wide}>Giới hạn vận động, chấn thương hoặc lưu ý sức khỏe<textarea name="movementLimits" rows={2} maxLength={220} defaultValue={life.movementLimits} /></label>
        </div>
        <p className={styles.hint}>Khi có giới hạn vận động, BANA tạm giữ buổi tập mới để bạn hoặc người phụ trách xác nhận.</p>
      </GlassSurface>

      <GlassSurface className={styles.card} aria-labelledby="photo-title">
        <h3 id="photo-title">Hình ảnh thể chất · tuần này</h3>
        <div className={styles.slots}>{angles.map(angle => <PhotoSlot key={angle} angle={angle} url={current(angle)?.url}
          onUpload={file => timeline.upload(angle, file)} onDelete={current(angle) ? () => timeline.remove(current(angle)!.id) : undefined} />)}</div>
        {timeline.error && <p className="form-error" role="alert">{timeline.error}</p>}
        <PhotoTips />
        <label className={styles.consent}><input type="checkbox" name="sharePhotos" defaultChecked={body.sharePhotos} />
          <span>Cho phép người phụ trách được phân công xem ảnh body để hỗ trợ chương trình. Bạn có thể tắt bất cứ lúc nào. Ảnh không được dùng để huấn luyện AI.</span></label>
      </GlassSurface>

      <div className={styles.saveBar}>
        {dirty && <span>Có thay đổi chưa lưu</span>}
        {status && <p role={status.failed ? 'alert' : 'status'} className={status.failed ? 'form-error' : styles.saved}>{status.text}</p>}
        <GlassButton type="submit" className="button-bright" disabled={busy}>{busy ? 'Đang lưu…' : 'Lưu hồ sơ'}</GlassButton>
      </div>
    </form>

    <CareSharing member={member} />
    <GlassSurface className={styles.card} aria-labelledby="email-title">
      <h3 id="email-title">Email đăng nhập</h3>
      <form className={styles.inline} onSubmit={saveEmail}>
        <label>Email mới<input name="email" type="email" required maxLength={254} autoComplete="email" placeholder={email} /></label>
        <label>Mật khẩu hiện tại<input name="password" type="password" required maxLength={128} autoComplete="current-password" /></label>
        <GlassButton type="submit">Đổi email</GlassButton>
      </form>
      {emailStatus && <p role={emailStatus.failed ? 'alert' : 'status'} className={emailStatus.failed ? 'form-error' : styles.saved}>{emailStatus.text}</p>}
    </GlassSurface>
  </div>;
}

function CareSharing({ member }: { member: MemberState }) {
  const [pending, setPending] = useState(false);
  const [sharing, setSharing] = useState<boolean>();
  const support = member.support;
  const proposal = support?.profileChange;
  useEffect(() => { void refreshAccount(); }, []);
  async function submit(payload: object) {
    setPending(true);
    try { await memberCommand(payload); }
    finally { setPending(false); }
  }
  return <GlassSurface className={styles.card} aria-labelledby="care-sharing">
    <h3 id="care-sharing">Chia sẻ với đội ngũ chăm sóc</h3>
    <label className={styles.consent}><input type="checkbox" checked={sharing ?? Boolean(support?.shareCare)} disabled={pending}
      onChange={async event => {
        const share = event.target.checked;
        setSharing(share);
        try { await submit({ action: 'support.consent', share }); }
        finally { setSharing(undefined); }
      }} />
      <span>Cho phép đội ngũ phụ trách xem hồ sơ sức khỏe, lịch trình, tiến trình và hỗ trợ chỉnh chương trình. Tắt quyền này sẽ dừng chế độ quản lý của người phụ trách. Quyền xem ảnh được quản lý riêng.</span>
    </label>
    {proposal && <div>
      <h4>Đề xuất cập nhật hồ sơ</h4>
      <p>{proposal.reason}</p>
      <ul>{(Object.keys(proposal.fields) as (keyof ProfileFields)[]).map(key => <li key={key}>
        {profileFieldLabels[key]} · {proposal.before[key] || 'Chưa cập nhật'} → {proposal.fields[key] || 'Xóa nội dung'}
      </li>)}</ul>
      <div className={styles.inline}>
        <GlassButton disabled={pending} onClick={() => submit({ action: 'support.decide', id: proposal.id, accept: true })}>Xác nhận cập nhật</GlassButton>
        <GlassButton disabled={pending} onClick={() => submit({ action: 'support.decide', id: proposal.id, accept: false })}>Từ chối</GlassButton>
      </div>
    </div>}
    {Boolean(support?.notes?.length) && <details open>
      <summary>Hướng dẫn từ BFit</summary>
      {support?.notes?.map(note => <article key={note.id}><small>{new Date(note.at).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}</small><p>{note.text}</p></article>)}
    </details>}
  </GlassSurface>;
}
