import { BriefcaseBusiness, ChevronLeft, ChevronRight, Clock3, History, Plus, RotateCcw, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ChangeRecord } from '../lib/member-data';
import {
  activityKind, activityKinds, canEditActivity, clock, firstOfMonth, formatDay, formatDuration, formatMonth,
  isWorkActivity, monthDays, ordered, protectedSlots, shiftDay, shiftMonth, type Activity, type ActivityDraft, type ActivityKind, type DayPlan,
} from '../lib/plan';
import { GlassButton, GlassSurface } from './glass';
import { NextActivity } from './next-activity';

const weekdays = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

interface CalendarProps {
  day: string;
  today: string;
  activities: Activity[];
  plannedDays: ReadonlySet<string>;
  changed: readonly string[];
  hasUndo: boolean;
  history: ChangeRecord[];
  minute: number;
  protectedTime?: readonly [number, number];
  editId?: string | null;
  planOn: (day: string) => DayPlan;
  onDay: (day: string) => void;
  onToggle: (id: string) => void;
  onUndo: () => void;
  onSave: (draft: ActivityDraft, activity?: Activity) => Promise<string | undefined>;
  onRemove: (id: string) => void;
  onLock: (id: string) => void;
  onSkip: (id: string) => void;
}

function toMinutes(value: string) {
  const [hour, minute] = value.split(':').map(Number);
  return hour * 60 + minute;
}

interface ActivityEditorProps extends Pick<CalendarProps, 'onSave'> {
  activity?: Activity;
  initialKind: ActivityKind;
  onClose: () => void;
}

function ActivityEditor({ activity, initialKind, onSave, onClose }: ActivityEditorProps) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState(activity ? activityKind(activity) : initialKind);
  const titleRef = useRef<HTMLInputElement>(null);
  const canFlex = kind === 'work' || kind === 'focus';
  useEffect(() => {
    const field = titleRef.current;
    field?.focus({ preventScroll: true });
    field?.scrollIntoView({ block: 'nearest' });
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const title = String(values.get('title') ?? '').trim();
    const start = toMinutes(String(values.get('start') ?? ''));
    const end = toMinutes(String(values.get('end') ?? ''));
    setBusy(true);
    const issue = await onSave({ title, start, end, kind, flexible: canFlex && values.has('flexible') }, activity);
    setBusy(false);
    if (issue) setError(issue);
    else onClose();
  }
  return (
    <form id="schedule-editor" className="calendar-editor" onSubmit={submit}>
      <label className="event-title">Tên hoạt động<input ref={titleRef} name="title" maxLength={80} required defaultValue={activity?.title} /></label>
      {!activity?.category && <label className="event-kind">Loại hoạt động<select value={kind} onChange={event => setKind(event.target.value as ActivityKind)}>
        {Object.entries(activityKinds).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
      </select></label>}
      <label>Bắt đầu<input name="start" type="time" required defaultValue={activity ? clock(activity.start) : undefined} /></label>
      <label>Kết thúc<input name="end" type="time" required defaultValue={activity ? clock(activity.start + activity.duration) : undefined} /></label>
      {canFlex && <label className="event-flexible">
        <input name="flexible" type="checkbox" defaultChecked={Boolean(activity?.window)} />
        <span>Cho phép BANA dời khung giờ khi có lịch trùng</span>
      </label>}
      <div className="event-actions"><GlassButton onClick={onClose} disabled={busy}>Hủy</GlassButton><GlassButton className="button-bright" type="submit" disabled={busy}>{busy ? 'Đang lưu…' : 'Lưu hoạt động'}</GlassButton></div>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

type AgendaProps = Omit<CalendarProps, 'plannedDays' | 'onDay' | 'planOn'> & { workOnly: boolean; onFilter: (workOnly: boolean) => void };

function CalendarAgenda({ activities, day, today, changed, hasUndo, history, minute, protectedTime, editId, workOnly, onFilter, onToggle, onSave, onRemove, onUndo, onLock, onSkip }: AgendaProps) {
  const [editor, setEditor] = useState<{ initialKind: ActivityKind; activity?: Activity } | undefined>(() => {
    const item = activities.find(activity => activity.id === editId && canEditActivity(activity));
    return item ? { initialKind: activityKind(item), activity: item } : undefined;
  });
  const workMinutes = activities.filter(item => !item.skipped && isWorkActivity(item)).reduce((sum, activity) => sum + activity.duration, 0);
  const moved = history.filter(record => !record.undone).flatMap(record => record.proposal.changes.flatMap(change => change.before &&
    activities.some(item => item.id === change.after.id && item.start === change.after.start) ? [change.after.id] : []));
  const sleep = activities.find(item => item.id === 'sleep');
  const sleepTime = sleep ? [sleep.start, (sleep.start + sleep.duration) % 1440] as const : undefined;
  const slots = ordered([...activities.filter(item => !item.skipped), ...protectedSlots(sleepTime ?? [1350, 420]), ...protectedSlots(protectedTime)]);
  const buffers: string[] = [];
  let end = day === today ? minute : 0;
  for (const slot of slots) {
    if (end > 0 && slot.start - end >= 30 && buffers.length < 2) buffers.push(`${clock(end)} – ${clock(slot.start)}`);
    end = Math.max(end, slot.start + slot.duration);
  }
  return (
    <div className="calendar-agenda">
      <NextActivity full day={day} today={today} minute={minute} activities={activities} changed={changed} moved={moved}
        onToggle={onToggle} onRemove={onRemove} workOnly={workOnly} onLock={onLock} onSkip={onSkip}
        onEdit={activity => setEditor({ initialKind: activityKind(activity), activity })}
        actions={<GlassButton className="calendar-add" onClick={() => setEditor(editor && !editor.activity ? undefined : { initialKind: workOnly ? 'work' : 'personal' })}
          aria-expanded={Boolean(editor && !editor.activity)} aria-controls={editor ? 'schedule-editor' : undefined}>
          <Plus size={16} aria-hidden="true" /> {workOnly ? 'Thêm công việc' : 'Thêm lịch'}
        </GlassButton>}
        tools={<div className="agenda-tools">
          <div className="agenda-filter" role="group" aria-label="Lọc lịch theo loại">
            <button type="button" aria-pressed={!workOnly} onClick={() => onFilter(false)}>Tất cả</button>
            <button type="button" aria-pressed={workOnly} onClick={() => onFilter(true)}>Công việc</button>
          </div>
          <p className="agenda-work-total" aria-live="polite"><BriefcaseBusiness size={15} aria-hidden="true" />{formatDuration(workMinutes)} làm việc</p>
        </div>}
        editor={editor && <ActivityEditor key={editor.activity?.id ?? 'new'} {...editor} onSave={async (draft, current) => {
          const issue = await onSave(draft, current);
          if (!issue && draft.kind === 'personal' && workOnly) onFilter(false);
          return issue;
        }} onClose={() => setEditor(undefined)} />} />
      <div className="calendar-footer">
        <a className="calendar-bana glass-button" href={`#bana?ngay=${day}`}><Sparkles size={15} aria-hidden="true" /> Hỏi BANA về ngày này</a>
        {hasUndo && <GlassButton onClick={onUndo}><RotateCcw size={15} aria-hidden="true" />Hoàn tác điều chỉnh của BANA</GlassButton>}
      </div>
      {day >= today && buffers.length > 0 && <p className="calendar-buffer"><Clock3 size={15} aria-hidden="true" />Khoảng trống còn lại <strong>{buffers.join(' · ')}</strong></p>}
      <details className="glass-surface calendar-history">
        <summary><History size={16} aria-hidden="true" /> Lịch sử điều chỉnh của BANA</summary>
        {history.length ? <ul>{history.map(({ at, proposal, undone }) => (
          <li key={proposal.id}>
            <strong>{undone ? 'Đã hoàn tác' : 'Đã áp dụng'} · {new Intl.DateTimeFormat('vi-VN', { timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' }).format(at)}</strong>
            <ul>{proposal.changes.map(({ before, after }) => <li key={after.id}>{after.title} · {before && `${clock(before.start)} → `}{clock(after.start)}</li>)}</ul>
          </li>
        ))}</ul> : <p>Ngày này chưa có điều chỉnh nào từ BANA.</p>}
      </details>
    </div>
  );
}

function weekStart(day: string) {
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
  return shiftDay(day, -((weekday + 6) % 7));
}

export function MemberCalendar({ day, today, plannedDays, planOn, onDay, ...agenda }: CalendarProps) {
  const [browsing, setBrowsing] = useState<{ forDay: string; month: string }>();
  const [workOnly, setWorkOnly] = useState(false);
  const [weekly, setWeekly] = useState(false);
  const month = browsing?.forDay === day ? browsing.month : firstOfMonth(day);
  function navigateMonth(offset: number) {
    setBrowsing({ forDay: day, month: shiftMonth(month, offset) });
  }
  function chooseDate(date: string) {
    setBrowsing(undefined);
    setWeekly(false);
    onDay(date);
  }
  return (
    <>
      <div className="calendar-page-heading">
        <h1 className="page-title">Lịch trình</h1>
        <div className="agenda-filter" role="group" aria-label="Chế độ lịch">
          <button type="button" aria-pressed={!weekly} onClick={() => setWeekly(false)}>Ngày</button>
          <button type="button" aria-pressed={weekly} onClick={() => setWeekly(true)}>Tuần</button>
        </div>
      </div>
      {weekly ? <GlassSurface className="week-panel" aria-labelledby="week-title">
        <div className="calendar-heading">
          <h2 id="week-title">{formatDay(weekStart(day))} – {formatDay(shiftDay(weekStart(day), 6), true)}</h2>
          <div className="calendar-controls">
            <button className="icon-plain" type="button" aria-label="Tuần trước" onClick={() => onDay(shiftDay(day, -7))}><ChevronLeft size={19} /></button>
            <button className="icon-plain" type="button" aria-label="Tuần sau" onClick={() => onDay(shiftDay(day, 7))}><ChevronRight size={19} /></button>
          </div>
        </div>
        <div className="week-grid">
          {weekdays.map((label, index) => {
            const date = shiftDay(weekStart(day), index);
            const items = ordered(planOn(date).activities.filter(item => !item.skipped));
            return <button className="week-day" key={label} type="button" aria-current={date === today ? 'date' : undefined} onClick={() => chooseDate(date)}>
              <strong>{label} <time dateTime={date}>{date.slice(8)}/{date.slice(5, 7)}</time></strong>
              {items.slice(0, 3).map(item => <span key={item.id}><time>{clock(item.start)}</time> {item.title}</span>)}
              {!items.length && <small>Đang trống</small>}
              {items.length > 3 && <small>+{items.length - 3} hoạt động</small>}
            </button>;
          })}
        </div>
      </GlassSurface> : <div className="calendar-layout">
        <GlassSurface className="calendar-panel" aria-labelledby="calendar-month">
          <header className="calendar-heading">
            <h2 id="calendar-month" aria-live="polite">{formatMonth(month)}</h2>
            <div className="calendar-controls">
              <GlassButton onClick={() => chooseDate(today)}>Hôm nay</GlassButton>
              <button type="button" className="icon-plain" aria-label="Tháng trước" onClick={() => navigateMonth(-1)}><ChevronLeft size={19} /></button>
              <button type="button" className="icon-plain" aria-label="Tháng sau" onClick={() => navigateMonth(1)}><ChevronRight size={19} /></button>
            </div>
          </header>
          <div className="calendar-grid">
            {weekdays.map(label => <span className="calendar-weekday" aria-hidden="true" key={label}>{label}</span>)}
            {monthDays(month).map(date => {
              const planned = plannedDays.has(date);
              return (
                <button key={date} type="button" className="calendar-day" data-outside={firstOfMonth(date) !== month || undefined}
                  onClick={() => chooseDate(date)} aria-label={`${formatDay(date, true)}${planned ? ', có hoạt động' : ''}`}
                  aria-pressed={date === day} aria-current={date === today ? 'date' : undefined}>
                  {Number(date.slice(-2))}{planned && <i aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </GlassSurface>
        <CalendarAgenda key={`${day}:${agenda.editId ?? ''}`} day={day} today={today} workOnly={workOnly} onFilter={setWorkOnly} {...agenda} />
      </div>}
    </>
  );
}
