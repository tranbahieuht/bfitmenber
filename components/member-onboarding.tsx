import { ArrowLeft, ArrowRight, Check, Plus, X } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { foodLabels, foodRestrictions, type FoodRestriction, type LifeProfile } from '../lib/life-data';
import type { MemberProfile, MemberState } from '../lib/member-data';
import { navigateMember } from '../lib/member-store';
import { blankProfile, buildProgram, fixedSlots, nextProgramStart, profileIssue } from '../lib/onboarding';
import { clock, formatDay, formatDuration } from '../lib/plan';
import { GlassButton, GlassSurface } from './glass';

const questions = [
  'Mục tiêu và lịch cố định',
  'Ăn, ngủ và vận động',
];

const weekdays = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

function FixedActivities({ value }: { value: string }) {
  const [items, setItems] = useState(() => (fixedSlots(value) ?? []).map(item => ({
    id: item.id, title: item.title, from: clock(item.start), to: clock(item.start + item.duration),
  })));
  return <>
    {items.map((item, index) => <fieldset className="fixed-activity" key={item.id}>
      <legend>Lịch cố định hằng ngày {index + 1}</legend>
      <div className="fixed-title">
        <label>Tên lịch cố định<input name="fixed.title" maxLength={80} required defaultValue={item.title} placeholder="Đón con" /></label>
        <GlassButton aria-label={`Xóa lịch cố định ${index + 1}`} onClick={() => setItems(items.filter(slot => slot.id !== item.id))}><X size={18}/></GlassButton>
      </div>
      <div className="program-fields">
        <label>Bắt đầu<span className="sr-only"> lịch cố định</span><input name="fixed.from" type="time" required defaultValue={item.from} /></label>
        <label>Kết thúc<span className="sr-only"> lịch cố định</span><input name="fixed.to" type="time" required defaultValue={item.to} /></label>
      </div>
    </fieldset>)}
    <GlassButton onClick={() => setItems([...items, { id: crypto.randomUUID(), title: '', from: '', to: '' }])}>
      <Plus size={16} aria-hidden="true" /> Thêm lịch cố định
    </GlassButton>
  </>;
}

export function WeekPreview({ candidate }: { candidate: ReturnType<typeof buildProgram> }) {
  return (
    <div className="week-preview">
      {candidate.warnings.length > 0 && <ul className="program-warnings">{candidate.warnings.map(message => <li key={message}>{message}</li>)}</ul>}
      {Object.entries(candidate.days).map(([day, plan], index) => (
        <details key={day} open={index === 0 ? true : undefined}>
          <summary><span>{formatDay(day)}</span><small>{plan.activities.length || plan.habits.length ? `${plan.activities.length + plan.habits.length} hoạt động` : 'Nghỉ / chưa có lịch'}</small></summary>
          {plan.activities.length > 0 && <ul className="starter-list">{plan.activities.map(item => <li key={item.id}>
            <time>{clock(item.start)}</time><strong>{item.title}</strong><small>{formatDuration(item.duration)}</small>
          </li>)}</ul>}
          {plan.habits.length > 0 && <ul className="starter-list">{plan.habits.map(item => <li key={item.id}>
            <small>Linh hoạt</small><strong>{item.title}</strong>
          </li>)}</ul>}
        </details>
      ))}
    </div>
  );
}

export function MemberOnboarding({ member, today, revision, onConfirm }: {
  member: MemberState; today: string; revision: number;
  onConfirm: (profile: MemberProfile, start?: string, revision?: number, lifeProfile?: LifeProfile) => Promise<boolean>;
}) {
  const [step, setStep] = useState(0);
  const [profile, setProfile] = useState<MemberProfile>({ ...blankProfile, ...member.profile });
  const [lifeProfile, setLifeProfile] = useState<LifeProfile>(member.life?.profile ?? {});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [previewRevision, setPreviewRevision] = useState(revision);
  const title = useRef<HTMLHeadingElement>(null);
  const existing = Boolean(Object.keys(member.weeks ?? {}).length);
  const start = nextProgramStart(member, today);
  const preview = step === questions.length;
  const candidate = preview && !existing && today
    ? buildProgram({ ...member, life: { ...member.life, profile: lifeProfile } }, profile, start, undefined, today)
    : undefined;

  function changeStep(value: number) {
    setError('');
    setStep(value);
    requestAnimationFrame(() => {
      title.current?.focus({ preventScroll: true });
      title.current?.scrollIntoView({ block: 'start' });
    });
  }

  function move(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const fields = Object.fromEntries([...data].filter(([key]) => key !== 'weekday' && !key.includes('.')));
    const next = { ...profile, ...fields };
    if (step === 0) {
      next.workDays = data.getAll('weekday').map(Number);
      const from = data.getAll('fixed.from');
      const to = data.getAll('fixed.to');
      next.fixed = data.getAll('fixed.title').map((title, i) => `${from[i]}–${to[i]} ${String(title).trim()}`).join('\n');
      if (next.fixed.length > 220) { setError('Danh sách lịch cố định quá dài. Hãy rút gọn tên hoặc giảm số mục.'); return; }
      if (!fixedSlots(next.fixed)) { setError('Mỗi lịch cố định cần có tên, giờ kết thúc sau giờ bắt đầu và không trùng nhau.'); return; }
    } else {
      next.hydrationMl = fields.hydrationMl ? Number(fields.hydrationMl) : undefined;
      next.movementDays = Number(fields.movementDays);
      next.shareAiContext = data.has('shareAiContext');
    }
    // Sleep is editable on the second page, including conflicts with the new fixed times.
    const issue = profileIssue(step === 0 ? { ...next, sleepStart: '', sleepEnd: '' } : next, Number(data.get('life.age')) || lifeProfile.age);
    if (issue) { setError(issue); return; }
    setProfile(next);
    if (step === 1) {
      const number = (key: string) => {
        const value = data.get(`life.${key}`);
        return value ? Number(value) : undefined;
      };
      setLifeProfile({
        ...lifeProfile,
        age: number('age'), heightCm: number('heightCm'), weightKg: number('weightKg'),
        exerciseMinutes: number('exerciseMinutes'), commuteMinutes: number('commuteMinutes'),
        experience: (data.get('life.experience') || undefined) as LifeProfile['experience'],
        equipment: (data.get('life.equipment') || undefined) as LifeProfile['equipment'],
        relaxation: (data.get('life.relaxation') || undefined) as LifeProfile['relaxation'],
        movementPreference: (data.get('life.movementPreference') || undefined) as LifeProfile['movementPreference'],
        otherFoodLimits: String(data.get('life.otherFoodLimits') ?? '').trim() || undefined,
        allergies: data.getAll('life.allergies') as FoodRestriction[],
      });
    }
    setPreviewRevision(revision);
    changeStep(step + 1);
  }

  async function confirm() {
    setBusy(true);
    setError('');
    if (await onConfirm(profile, candidate ? start : undefined, previewRevision, lifeProfile)) navigateMember('hom-nay');
    else setError('Chưa lưu được. Hãy kiểm tra thông báo và duyệt lại kế hoạch.');
    setBusy(false);
  }

  return (
    <div className="entry-center">
      <GlassSurface className="detail-card entry-card onboarding-card" aria-labelledby="onboarding-title">
        <span className="onboarding-stage">BFit · Bước {step + 1} / 3</span>
        <h1 id="onboarding-title" ref={title} tabIndex={-1}>{preview ? existing ? 'Xem lại hồ sơ' : 'Duyệt tuần đầu' : questions[step]}</h1>
        {!preview && <p>{step === 0 ? 'Chọn giờ quen thuộc hoặc tự chỉnh bên dưới. Lịch thay đổi mỗi ngày có thể để trống.' : 'Chỉ chọn những giờ phù hợp. Bạn có thể bổ sung sau trong Hồ sơ.'}</p>}
        <form className="settings-form onboarding-form" onSubmit={move} hidden={preview}>
            <fieldset className="onboarding-step" hidden={step !== 0} disabled={step !== 0}>
              <label>Ưu tiên của bạn<select name="goalFocus" defaultValue={profile.goalFocus}>
                <option value="balance">Cân bằng nhịp sống</option><option value="move">Vận động đều hơn</option><option value="recover">Dành thời gian phục hồi</option>
              </select></label>
              <label>Mục tiêu cụ thể (tùy chọn)<input name="goal" maxLength={220} defaultValue={profile.goal} /></label>
              <div className="onboarding-presets" role="group" aria-label="Chọn giờ làm cố định">
                {['08:00', '09:00'].map(from => <GlassButton key={from}
                  aria-pressed={profile.rhythm === 'fixed' && profile.workStart === from && profile.workEnd === '17:00'}
                  onClick={() => setProfile({ ...profile, rhythm: 'fixed', workStart: from, workEnd: '17:00' })}>
                  {from} – 17:00
                </GlassButton>)}
              </div>
              <label>Nhịp làm việc<select name="rhythm" value={profile.rhythm} onChange={event => setProfile({ ...profile, rhythm: event.target.value as MemberProfile['rhythm'] })}>
                <option value="variable">Thay đổi theo ngày</option><option value="fixed">Theo khung cố định</option>
              </select></label>
              <div className="program-fields">
                <label>Bắt đầu làm việc<input name="workStart" type="time" value={profile.workStart} onChange={event => setProfile({ ...profile, workStart: event.target.value })} /></label>
                <label>Kết thúc làm việc<input name="workEnd" type="time" value={profile.workEnd} onChange={event => setProfile({ ...profile, workEnd: event.target.value })} /></label>
              </div>
              <fieldset className="program-weekdays"><legend>Ngày làm việc thường gặp</legend>
                {[1, 2, 3, 4, 5, 6, 0].map(day => <label key={day}><input type="checkbox" name="weekday" value={day} defaultChecked={profile.workDays?.includes(day)} />{weekdays[day]}</label>)}
              </fieldset>
              <FixedActivities value={profile.fixed} />
            </fieldset>
            <fieldset className="onboarding-step" hidden={step !== 1} disabled={step !== 1}>
              <div className="onboarding-presets" role="group" aria-label="Chọn giờ ngủ">
                {[['22:00', '06:00'], ['23:00', '07:00']].map(([from, to]) => <GlassButton key={from}
                  aria-pressed={profile.sleepStart === from && profile.sleepEnd === to}
                  onClick={() => setProfile({ ...profile, sleepStart: from, sleepEnd: to })}>{from} – {to}</GlassButton>)}
              </div>
              <div className="program-fields">
                <label>Giờ đi ngủ<input name="sleepStart" type="time" value={profile.sleepStart} onChange={event => setProfile({ ...profile, sleepStart: event.target.value })} /></label>
                <label>Giờ thức dậy<input name="sleepEnd" type="time" value={profile.sleepEnd} onChange={event => setProfile({ ...profile, sleepEnd: event.target.value })} /></label>
              </div>
              <div className="onboarding-presets" role="group" aria-label="Chọn giờ ăn">
                <GlassButton aria-pressed={profile.breakfast === '07:00' && profile.lunch === '12:00' && profile.dinner === '19:00'}
                  onClick={() => setProfile({ ...profile, breakfast: '07:00', lunch: '12:00', dinner: '19:00' })}>07:00 · 12:00 · 19:00</GlassButton>
              </div>
              <div className="program-fields meal-fields">
                <label>Bữa sáng<input name="breakfast" type="time" value={profile.breakfast ?? ''} onChange={event => setProfile({ ...profile, breakfast: event.target.value })} /></label>
                <label>Bữa trưa<input name="lunch" type="time" value={profile.lunch ?? ''} onChange={event => setProfile({ ...profile, lunch: event.target.value })} /></label>
                <label>Bữa tối<input name="dinner" type="time" value={profile.dinner ?? ''} onChange={event => setProfile({ ...profile, dinner: event.target.value })} /></label>
              </div>
              <label>Sở thích hoặc giới hạn ăn uống (tùy chọn)<input name="meals" maxLength={220} defaultValue={profile.meals} /></label>
              <div className="program-fields">
                <label>Hoạt động ưu tiên<select name="movementStyle" defaultValue={profile.movementStyle}>
                  <option value="walk">Đi bộ</option><option value="mobility">Vận động khớp</option><option value="strength-basic">Vận động với ghế</option>
                  <option value="bodyweight">Trọng lượng cơ thể</option><option value="dumbbells">Tạ nhẹ tại nhà</option>
                  <option value="gym-basic">Phòng gym</option><option value="cardio-easy">Tim mạch nhẹ</option><option value="stretch">Giãn cơ</option>
                  <option value="active-recovery">Phục hồi chủ động</option><option value="rest">Tạm nghỉ</option>
                </select></label>
                <label>Số buổi bạn muốn mỗi tuần<select name="movementDays" defaultValue={profile.movementDays}>
                  {[0, 1, 2, 3, 4, 5].map(value => <option key={value} value={value}>{value}</option>)}
                </select></label>
              </div>
              <label>Điều kiện hiện có<select name="equipment" defaultValue={profile.equipment}>
                <option value="none">Không dùng dụng cụ</option><option value="chair">Có ghế chắc chắn</option>
              </select></label>
              <label>Khó khăn hoặc giới hạn muốn BANA lưu ý (tùy chọn)<input name="limits" maxLength={220} defaultValue={profile.limits} /></label>
              <details className="week-preview">
                <summary>Thông tin cá nhân hóa thêm</summary>
                <label htmlFor="hydrationMl"><span id="hydration-label">Mục tiêu uống nước mỗi ngày (ml, tùy chọn)</span>
                  <input id="hydrationMl" name="hydrationMl" type="number" min={1} max={10000} step={1} inputMode="numeric"
                    placeholder="Ví dụ: 1500" defaultValue={profile.hydrationMl} aria-labelledby="hydration-label" aria-describedby="hydration-help" />
                  <small id="hydration-help">Nhập số mililít (ml). Ví dụ, nếu mục tiêu là 1,5 lít thì nhập 1500.</small>
                </label>
                <div className="program-fields">
                  <label>Tuổi<input name="life.age" type="number" min={13} max={120} defaultValue={lifeProfile.age} /></label>
                  <label>Chiều cao (cm)<input name="life.heightCm" type="number" min={100} max={250} step="0.1" defaultValue={lifeProfile.heightCm} /></label>
                  <label>Cân nặng (kg)<input name="life.weightKg" type="number" min={25} max={350} step="0.1" defaultValue={lifeProfile.weightKg} /></label>
                  <label>Phút di chuyển một chiều<input name="life.commuteMinutes" type="number" min={0} max={360} defaultValue={lifeProfile.commuteMinutes} /></label>
                  <label>Phút có thể tập mỗi buổi<input name="life.exerciseMinutes" type="number" min={3} max={90} defaultValue={lifeProfile.exerciseMinutes} /></label>
                  <label>Kinh nghiệm tập<select name="life.experience" defaultValue={lifeProfile.experience ?? ''}>
                    <option value="">Chưa chọn</option><option value="starting">Mới bắt đầu</option><option value="regular">Tập đều</option><option value="experienced">Có kinh nghiệm</option>
                  </select></label>
                  <label>Dụng cụ tập<select name="life.equipment" defaultValue={lifeProfile.equipment ?? ''}>
                    <option value="">Chưa chọn</option><option value="none">Không dụng cụ</option><option value="home-weights">Tạ tại nhà</option><option value="gym">Phòng tập</option>
                  </select></label>
                  <label>Giờ thuận tiện để tập<select name="life.movementPreference" defaultValue={lifeProfile.movementPreference ?? ''}>
                    <option value="">Chưa chọn</option><option value="morning">Buổi sáng</option><option value="afternoon">Buổi chiều</option><option value="evening">Buổi tối</option><option value="any">Linh hoạt</option>
                  </select></label>
                  <label>Cách nghỉ bạn thích<select name="life.relaxation" defaultValue={lifeProfile.relaxation ?? ''}>
                    <option value="">Chưa chọn</option><option value="walk">Đi dạo</option><option value="music">Nghe nhạc</option><option value="journal">Viết vài dòng</option><option value="breath">Thở chậm</option><option value="social">Kết nối với người thân</option><option value="screen-break">Rời màn hình</option>
                  </select></label>
                  <label>Thực phẩm cần tránh<input name="life.otherFoodLimits" maxLength={220} defaultValue={lifeProfile.otherFoodLimits} /></label>
                </div>
                <fieldset className="program-weekdays"><legend>Dị ứng thực phẩm</legend>
                  {foodRestrictions.map(food => <label key={food}>
                    <input name="life.allergies" type="checkbox" value={food} defaultChecked={lifeProfile.allergies?.includes(food)} />
                    {foodLabels[food]}
                  </label>)}
                </fieldset>
              </details>
              <label className="program-consent"><input type="checkbox" name="shareAiContext" defaultChecked={profile.shareAiContext} />
                Cho phép dịch vụ AI bên ngoài đọc tin nhắn, hội thoại gần đây và một phần lịch. BANA vẫn xếp lịch nếu bạn để trống.
              </label>
            </fieldset>
            <div className="entry-actions">
              {step > 0 && <GlassButton onClick={() => changeStep(step - 1)}><ArrowLeft size={15} />Quay lại</GlassButton>}
              <GlassButton type="submit" className="button-bright">{step === 0 ? 'Tiếp tục' : existing ? 'Xem lại hồ sơ' : 'Xem trước tuần đầu'}<ArrowRight size={15} /></GlassButton>
            </div>
        </form>
        {preview && <>
          <p>Mục tiêu · {profile.goal || candidate?.overview.focus || 'Theo ưu tiên của bạn'}</p>
          {candidate ? <WeekPreview candidate={candidate} /> : <p>Ưu tiên mới sẽ được dùng khi lập kế hoạch tuần tiếp theo.</p>}
          <div className="entry-actions">
            <GlassButton disabled={busy} onClick={() => changeStep(questions.length - 1)}><ArrowLeft size={15} />Chỉnh thông tin</GlassButton>
            {candidate && revision !== previewRevision
              ? <GlassButton onClick={() => { setError(''); setPreviewRevision(revision); }}>Duyệt dữ liệu mới nhất</GlassButton>
              : <GlassButton className="button-bright" disabled={busy || !today} onClick={() => void confirm()}><Check size={16} />{busy ? 'Đang lưu…' : candidate ? 'Xác nhận kế hoạch tuần' : 'Lưu hồ sơ'}</GlassButton>}
          </div>
        </>}
        {error && <p className="form-error" role="alert">{error}</p>}
      </GlassSurface>
    </div>
  );
}
