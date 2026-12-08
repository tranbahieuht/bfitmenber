import { BriefcaseBusiness, ChevronDown, RotateCcw, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ChangeRecord } from '../lib/member-data';
import type { ActivityFeedback } from '../lib/life-data';
import { activityKind, canEditActivity, clock, minutesOf, validDay, type Activity, type ActivityDraft, type Habit } from '../lib/plan';
import { usesWorkBlock, type WorkBlock } from '../lib/work-block';
import { GlassButton, GlassSurface } from './glass';
import { TaskList } from './member-details';
import { NextActivity } from './next-activity';
import styles from './member-calendar.module.css';

interface CalendarProps {
  day: string;
  today: string;
  activities: Activity[];
  habits: Habit[];
  availability: [number, number][];
  changed: readonly string[];
  hasUndo: boolean;
  history: ChangeRecord[];
  minute: number;
  editId?: string | null;
  feedback?: Record<string, ActivityFeedback>;
  onFeedback?: (id: string, status: ActivityFeedback['status']) => Promise<void>;
  onDay: (day: string) => void;
  onToggle: (id: string) => void;
  onUndo: () => void;
  onSave: (draft: ActivityDraft, activity: Activity) => Promise<string | undefined>;
  onSaveWork: (work: WorkBlock) => Promise<string | undefined>;
  onRemove: (id: string) => void;
  onLock: (id: string) => void;
  onSkip: (id: string) => void;
}

function ScheduleEditor({ activity, allowAdjustment, onSave, onSaveWork, onClose }: Pick<CalendarProps, 'onSave' | 'onSaveWork'> & {
  activity?: Activity; allowAdjustment: boolean; onClose: () => void;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const titleField = useRef<HTMLInputElement>(null);
  const optimize = !activity || allowAdjustment && usesWorkBlock(activity);

  useEffect(() => {
    if (!activity) return;
    titleField.current?.focus({ preventScroll: true });
    titleField.current?.scrollIntoView({ block: 'nearest' });
  }, [activity]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const values = new FormData(event.currentTarget);
    const title = String(values.get('title') ?? '').trim();
    const start = minutesOf(String(values.get('start') ?? ''));
    const end = minutesOf(String(values.get('end') ?? ''));
    if (!title || start === undefined || end === undefined || start >= end) {
      setError('Nhập tên và chọn giờ kết thúc sau giờ bắt đầu.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const issue = activity && !optimize
        ? await onSave({ title, start, end, kind: activityKind(activity), flexible: Boolean(activity.window) }, activity)
        : await onSaveWork({ title, start, end, edit: activity && {
          id: activity.id, title: activity.title, start: activity.start, duration: activity.duration,
        } });
      if (issue) setError(issue);
      else if (activity) onClose();
      else {
        form.current?.reset();
        titleField.current?.focus();
      }
    } finally {
      setBusy(false);
    }
  }

  return <GlassSurface className={styles.entry} aria-labelledby="schedule-editor-title">
    <h2 id="schedule-editor-title"><BriefcaseBusiness size={19} aria-hidden="true" />
      {activity ? optimize ? 'Sửa công việc' : 'Sửa hoạt động' : 'Thêm công việc'}
    </h2>
    <form ref={form} className={styles.form} onSubmit={submit}>
      <label className={styles.titleField}>{activity && !optimize ? 'Tên hoạt động' : 'Công việc'}
        <input ref={titleField} name="title" maxLength={80} placeholder={activity ? undefined : 'Họp nhóm'} required defaultValue={activity?.title} />
      </label>
      <label>Từ giờ<input name="start" type="time" required defaultValue={activity ? clock(activity.start) : undefined} /></label>
      <label>Đến giờ<input name="end" type="time" required defaultValue={activity ? clock(activity.start + activity.duration) : undefined} /></label>
      <div className={styles.formActions}>
        {activity && <GlassButton onClick={onClose} disabled={busy}>Hủy</GlassButton>}
        <GlassButton className="button-bright" type="submit" disabled={busy}>
          {optimize && <Sparkles size={15} aria-hidden="true" />}
          {busy ? 'Đang lưu…' : optimize ? 'Lưu và xếp lịch' : 'Lưu thay đổi'}
        </GlassButton>
      </div>
      {error && <p className={styles.error} role="alert">{error}</p>}
    </form>
  </GlassSurface>;
}

export function MemberCalendar({ day, today, activities, habits, availability, changed, minute, history, hasUndo, editId, feedback, onFeedback, onDay, onToggle, onUndo,
  onSave, onSaveWork, onRemove, onLock, onSkip }: CalendarProps) {
  const [editor, setEditor] = useState(() => activities.find(activity => activity.id === editId && canEditActivity(activity)));
  const moved = history.filter(record => !record.undone).flatMap(record => record.proposal.changes.flatMap(change =>
    change.before && change.before.start !== change.after.start && activities.some(item => item.id === change.after.id && item.start === change.after.start)
      ? [change.after.id] : []));

  return <div className={styles.page}>
    <header className={styles.heading}>
      <h1 className="page-title">Lịch trình</h1>
      <div className={styles.dateControls}>
        {day !== today && <GlassButton onClick={() => onDay(today)}>Hôm nay</GlassButton>}
        <label><span className="sr-only">Ngày trong lịch trình</span>
          <input type="date" value={day} onChange={event => { if (validDay(event.target.value)) onDay(event.target.value); }} />
        </label>
      </div>
    </header>
    {(day >= today || editor) && <ScheduleEditor key={editor?.id ?? 'new'} activity={editor} allowAdjustment={day >= today}
      onSave={onSave} onSaveWork={onSaveWork} onClose={() => setEditor(undefined)} />}
    <div className={styles.agenda}>
      <NextActivity full day={day} today={today} minute={minute} activities={activities} changed={changed} moved={moved}
        onToggle={onToggle} onRemove={onRemove} onEdit={setEditor} onLock={onLock} onSkip={onSkip} feedback={feedback} onFeedback={onFeedback} />
    </div>
    <div className={styles.actions}>
      <a className="glass-button" href={`#bana?ngay=${day}`}><Sparkles size={15} aria-hidden="true" /> Hỏi BANA</a>
      {hasUndo && day >= today && <GlassButton onClick={onUndo}><RotateCcw size={15} aria-hidden="true" /> Hoàn tác lần xếp lịch gần nhất</GlassButton>}
    </div>
    {(habits.length > 0 || history.length > 0 || availability.length > 0) && <details className={`glass-surface ${styles.details}`}>
      <summary>Chi tiết trong ngày<ChevronDown size={16} aria-hidden="true" /></summary>
      <div className={styles.detailContent}>
        {availability.length > 0 && <p>Giờ trống · {availability.map(([from, to]) => `${clock(from)} – ${to === 1440 ? '24:00' : clock(to)}`).join(' · ')}</p>}
        {habits.length > 0 && <>
          <h2>Thực hành linh hoạt</h2>
          {day <= today ? <TaskList tasks={habits} onToggle={onToggle} /> : <ul>{habits.map(habit => <li key={habit.id}>{habit.title}</li>)}</ul>}
          <a className="schedule-link" href={`#suc-khoe?ngay=${day}`}>Xem chương trình tuần</a>
        </>}
        {history.length > 0 && <section className={styles.history}>
          <h2>Lịch sử xếp lịch</h2>
          <ul>{history.map(({ proposal, undone }) => <li key={proposal.id}>
            <strong>{undone ? 'Đã hoàn tác' : 'Đã áp dụng'}</strong>
            <ul>{proposal.changes.map(({ before, after }) => <li key={after.id}>
              {after.title} · {before && `${clock(before.start)} → `}{clock(after.start)}
            </li>)}</ul>
          </li>)}</ul>
        </section>}
      </div>
    </details>}
  </div>;
}
