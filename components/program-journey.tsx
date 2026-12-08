import { useState, type FormEvent } from 'react';
import type { MemberState } from '../lib/member-data';
import { buildProgram, nextProgramStart, previousWeekSummary, type WeeklyReview } from '../lib/onboarding';
import { formatDay, shiftDay } from '../lib/plan';
import { GlassButton, GlassSurface } from './glass';
import { WeekPreview } from './member-onboarding';

export function ProgramReview({ member, today, revision, onConfirm }: {
  member: MemberState; today: string; revision: number;
  onConfirm: (start: string, review: WeeklyReview, revision: number) => Promise<boolean>;
}) {
  const [preview, setPreview] = useState<{ start: string; revision: number; review: WeeklyReview; plan: ReturnType<typeof buildProgram> }>();
  const [saving, setSaving] = useState(false);
  const start = nextProgramStart(member, today);
  const summary = previousWeekSummary(member, start, shiftDay(today, 1));
  const tired = summary.checkIns.filter(item => item === 'tired').length;

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!member.profile) return;
    const form = new FormData(event.currentTarget);
    const review: WeeklyReview = {
      worked: String(form.get('worked') ?? '').trim(), challenge: String(form.get('challenge') ?? '').trim(),
      upcoming: String(form.get('upcoming') ?? '').trim(), focus: form.get('focus') as WeeklyReview['focus'],
    };
    setPreview({ start, revision, review, plan: buildProgram(member, member.profile, start, review, today) });
  }

  async function confirm() {
    if (!preview || preview.revision !== revision || saving) return;
    setSaving(true);
    try {
      if (await onConfirm(preview.start, preview.review, preview.revision)) setPreview(undefined);
    } finally { setSaving(false); }
  }

  return <GlassSurface className="detail-card" aria-labelledby="week-review-title">
    <h2 id="week-review-title">Chuẩn bị tuần mới</h2>
    {summary.total > 0 && <p>Gần đây bạn đã hoàn thành {summary.completed}/{summary.total} hoạt động có ghi nhận.</p>}
    {tired > 0 && <p>{tired} lần bạn ghi nhận cần nghỉ.</p>}
    {summary.notes.length > 0 && <details className="program-review"><summary>Ghi nhận gần đây</summary>
      <ul>{summary.notes.map((note, index) => <li key={index}>{note}</li>)}</ul>
    </details>}
    {!preview ? <form className="settings-form onboarding-form" onSubmit={review}>
      <label>Điều gì đã phù hợp?<input name="worked" maxLength={220} /></label>
      <label>Điều gì cần điều chỉnh?<input name="challenge" maxLength={220} /></label>
      <label>Công việc hoặc sinh hoạt sắp thay đổi thế nào?<input name="upcoming" maxLength={220} /></label>
      <label>Nhịp tuần tới<select name="focus" defaultValue={tired >= 2 ? 'rest' : tired === 1 ? 'lighter' : 'keep'}>
        <option value="keep">Giữ nhịp hiện tại</option>
        <option value="lighter">Giảm nhẹ vận động</option>
        <option value="rest">Ưu tiên nghỉ và phục hồi</option>
      </select></label>
      <p><a href="#bat-dau">Cập nhật khung làm việc, giờ ăn và giờ ngủ trong hồ sơ</a></p>
      <GlassButton type="submit">Xem đề xuất từ {formatDay(start)}</GlassButton>
    </form> : <>
      <p>{preview.plan.overview.focus}</p>
      <p>{preview.plan.overview.insight}</p>
      <WeekPreview candidate={preview.plan} />
      {preview.revision !== revision && <p role="status">Lịch đã thay đổi. Hãy tạo lại đề xuất để kiểm tra.</p>}
      <div className="entry-actions">
        <GlassButton disabled={saving} onClick={() => setPreview(undefined)}>Sửa phản hồi</GlassButton>
        <GlassButton className="button-bright" disabled={saving || preview.revision !== revision} onClick={() => void confirm()}>{saving ? 'Đang lưu…' : 'Xác nhận tuần'}</GlassButton>
      </div>
    </>}
  </GlassSurface>;
}

export function CoachPreparation({ draft, onSave }: { draft?: string; onSave: (note: string) => Promise<boolean> }) {
  const [coachStatus, setCoachStatus] = useState('');
  return <GlassSurface className="detail-card" aria-labelledby="coach-preparation-title">
    <h2 id="coach-preparation-title">Đồng hành</h2>
    <form className="settings-form onboarding-form" onSubmit={async event => {
      event.preventDefault();
      const note = String(new FormData(event.currentTarget).get('coachDraft') ?? '').trim();
      setCoachStatus('');
      if (await onSave(note)) setCoachStatus('Đã lưu bản chuẩn bị riêng.');
    }}>
      <label>Ghi chú riêng để chuẩn bị buổi gặp<textarea name="coachDraft" rows={3} maxLength={220} defaultValue={draft} /></label>
      <GlassButton type="submit">Lưu ghi chú</GlassButton>
      {coachStatus && <p role="status">{coachStatus}</p>}
    </form>
  </GlassSurface>;
}
