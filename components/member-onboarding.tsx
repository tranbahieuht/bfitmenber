import { ArrowLeft, ArrowRight, Check, Sparkle } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { MemberProfile, MemberState } from '../lib/member-data';
import { navigateMember } from '../lib/member-store';
import { blankProfile, buildProgram, nextProgramStart, profileIssue } from '../lib/onboarding';
import { clock, formatDay, formatDuration } from '../lib/plan';
import { GlassButton, GlassSurface } from './glass';

const questions = [
  'Bạn muốn thay đổi điều gì trong tuần tới?',
  'Công việc và các lịch cố định tuần vừa rồi thế nào?',
  'Bạn thường ăn và nghỉ vào giờ nào?',
  'Bạn muốn vận động theo cách nào?',
];

const weekdays = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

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
  onConfirm: (profile: MemberProfile, start?: string, revision?: number) => Promise<boolean>;
}) {
  const [step, setStep] = useState(0);
  const [profile, setProfile] = useState<MemberProfile>({ ...blankProfile, ...member.profile });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [previewRevision, setPreviewRevision] = useState(revision);
  const existing = Boolean(Object.keys(member.weeks ?? {}).length);
  const start = nextProgramStart(member, today);
  const preview = step === questions.length;
  const candidate = preview && !existing && today ? buildProgram(member, profile, start, undefined, today) : undefined;

  function move(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const fields = Object.fromEntries([...data].filter(([key]) => key !== 'weekday'));
    const next = { ...profile, ...fields };
    if (step === 1) next.workDays = data.getAll('weekday').map(Number);
    if (step === 2) next.hydrationMl = fields.hydrationMl ? Number(fields.hydrationMl) : undefined;
    if (step === 3) {
      next.movementDays = Number(fields.movementDays);
      next.shareAiContext = data.has('shareAiContext');
    }
    if (step >= 1) {
      const issue = profileIssue(next);
      if (issue) { setError(issue); return; }
    }
    setProfile(next);
    setError('');
    setPreviewRevision(revision);
    setStep(step + 1);
  }

  async function confirm() {
    setBusy(true);
    setError('');
    if (await onConfirm(profile, candidate ? start : undefined, previewRevision)) navigateMember(candidate ? 'suc-khoe' : 'hom-nay');
    else setError('Chưa lưu được. Hãy kiểm tra thông báo và duyệt lại kế hoạch.');
    setBusy(false);
  }

  return (
    <div className="entry-center">
      <GlassSurface className="detail-card entry-card onboarding-card" aria-labelledby="onboarding-title">
        <div className="detail-icon"><Sparkle size={20} aria-hidden="true" /></div>
        <h1 id="onboarding-title">{preview ? existing ? 'Xem lại hồ sơ' : 'Duyệt tuần đầu' : `Làm quen với BANA, ${member.name}`}</h1>
        {!preview ? <>
          <progress value={step + 1} max={questions.length} aria-label={`Bước ${step + 1} trên ${questions.length}`} />
          <div className="onboarding-prompt"><h2>{questions[step]}</h2></div>
          <form className="settings-form onboarding-form" onSubmit={move} key={step}>
            {step === 0 && <>
              <label>Ưu tiên của bạn<select name="goalFocus" defaultValue={profile.goalFocus}>
                <option value="balance">Cân bằng nhịp sống</option><option value="move">Vận động đều hơn</option><option value="recover">Dành thời gian phục hồi</option>
              </select></label>
              <label>Mục tiêu cụ thể (tùy chọn)<input name="goal" maxLength={220} defaultValue={profile.goal} /></label>
            </>}
            {step === 1 && <>
              <label>Nhịp làm việc<select name="rhythm" defaultValue={profile.rhythm}>
                <option value="variable">Thay đổi theo ngày</option><option value="fixed">Theo khung cố định</option>
              </select></label>
              <div className="program-fields">
                <label>Bắt đầu làm việc<input name="workStart" type="time" defaultValue={profile.workStart} /></label>
                <label>Kết thúc làm việc<input name="workEnd" type="time" defaultValue={profile.workEnd} /></label>
              </div>
              <fieldset className="program-weekdays"><legend>Ngày làm việc thường gặp</legend>
                {[1, 2, 3, 4, 5, 6, 0].map(day => <label key={day}><input type="checkbox" name="weekday" value={day} defaultChecked={profile.workDays?.includes(day)} />{weekdays[day]}</label>)}
              </fieldset>
              <label>Lịch cố định hằng ngày (tùy chọn)
                <textarea name="fixed" rows={2} maxLength={220} placeholder="16:00–17:00 Đón con" defaultValue={profile.fixed} />
                <small>Mỗi dòng một lịch theo mẫu trên.</small>
              </label>
            </>}
            {step === 2 && <>
              <div className="program-fields">
                <label>Giờ đi ngủ<input name="sleepStart" type="time" defaultValue={profile.sleepStart} /></label>
                <label>Giờ thức dậy<input name="sleepEnd" type="time" defaultValue={profile.sleepEnd} /></label>
              </div>
              <div className="program-fields meal-fields">
                <label>Bữa sáng<input name="breakfast" type="time" defaultValue={profile.breakfast} /></label>
                <label>Bữa trưa<input name="lunch" type="time" defaultValue={profile.lunch} /></label>
                <label>Bữa tối<input name="dinner" type="time" defaultValue={profile.dinner} /></label>
              </div>
              <label>Sở thích hoặc giới hạn ăn uống (tùy chọn)<input name="meals" maxLength={220} defaultValue={profile.meals} /></label>
              <label>Mục tiêu nước mỗi ngày (ml, tùy chọn)<input name="hydrationMl" type="number" min={1} max={10000} defaultValue={profile.hydrationMl} /></label>
            </>}
            {step === 3 && <>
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
              <label className="program-consent"><input type="checkbox" name="shareAiContext" defaultChecked={profile.shareAiContext} />
                Cho phép gửi tin nhắn, ngữ cảnh gần đây và dữ liệu lịch tối thiểu cho dịch vụ AI khi được kết nối.
              </label>
            </>}
            <div className="entry-actions">
              {step > 0 && <GlassButton onClick={() => { setError(''); setStep(step - 1); }}><ArrowLeft size={15} />Quay lại</GlassButton>}
              <GlassButton type="submit" className="button-bright">Tiếp tục<ArrowRight size={15} /></GlassButton>
            </div>
          </form>
        </> : <>
          {profile.goal && <p>Mục tiêu · {profile.goal}</p>}
          {candidate ? <WeekPreview candidate={candidate} /> : <p>Ưu tiên mới sẽ được dùng khi lập kế hoạch tuần tiếp theo.</p>}
          <div className="entry-actions">
            <GlassButton disabled={busy} onClick={() => { setError(''); setStep(questions.length - 1); }}><ArrowLeft size={15} />Chỉnh thông tin</GlassButton>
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
