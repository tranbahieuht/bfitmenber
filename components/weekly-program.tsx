import { ArrowRight, ArrowUpRight, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, Circle, Sparkles, X } from 'lucide-react';
import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import type { CheckIn, MemberState } from '../lib/member-data';
import type { WorkoutPreview } from '../lib/life-data';
import { lifeCommand } from '../lib/member-store';
import { buildProgram, nextProgramStart, type WeeklyReview } from '../lib/onboarding';
import { categories, clock, detailSummary, formatDay, isProtected, mondayOf, shiftDay } from '../lib/plan';
import { periodProgress, programDay, programPeriods, programWeekday, shortProgramDate, type ProgramDay, type ProgramGroup } from '../lib/program';
import { GlassButton, GlassSurface } from './glass';
import { categoryIcons } from './icons';
import { ProgressRing } from './plan-progress';
import { ProgramReview } from './program-journey';
import styles from './weekly-program.module.css';

const weekNumber = (number: number) => String(number).padStart(2, '0');
const checkIns: { value: CheckIn; label: string }[] = [
  { value: 'balanced', label: 'Ổn định' }, { value: 'busy', label: 'Bận rộn' }, { value: 'tired', label: 'Cần nghỉ' },
];

function WorkoutMove({ day, group, revision }: { day: string; group: ProgramGroup; revision: number }) {
  const [preview, setPreview] = useState<{ workout: WorkoutPreview; key: string; revision: number }>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const moved = group.deferredOn[0];
  const eligible = group.tasks.find(task => 'start' in task && !task.completed && !task.locked && !isProtected(task) && !task.id.startsWith('deferred-'));
  if (!moved && !eligible) return null;
  async function action(input: Parameters<typeof lifeCommand>[0], success = '') {
    setStatus('');
    setBusy(true);
    try {
      const result = await lifeCommand(input);
      setStatus(result?.issue ?? (result ? success : 'Chưa thực hiện được. Hãy thử lại.'));
      return result;
    } finally { setBusy(false); }
  }
  return <div className={styles.instructions}>
    {moved ? <>
      <p>Đã dời sang {formatDay(moved.targetDay)} · {clock(moved.target.start)}</p>
      <GlassButton disabled={busy} onClick={() => void action({ type: 'movement.undo', id: moved.id }, 'Đã hoàn tác chuyển ngày.')}>Hoàn tác chuyển ngày</GlassButton>
    </> : eligible && <>
      {preview ? <>
        <p>{formatDay(preview.workout.targetDay)} · {clock(preview.workout.target.start)} – {clock(preview.workout.target.start + preview.workout.target.duration)}</p>
        <GlassButton disabled={busy || preview.revision !== revision} onClick={async () => {
          const result = await action({ type: 'movement.defer', day, id: eligible.id, expectedRevision: preview.revision,
            expectedPlan: preview.key }, 'Đã chuyển buổi tập.');
          if (result && !result.issue) setPreview(undefined);
        }}>Xác nhận chuyển ngày</GlassButton>
      </> : null}
      {!preview || preview.revision !== revision ? <GlassButton disabled={busy} onClick={async () => {
        const result = await action({ type: 'movement.preview', day, id: eligible.id });
        if (result?.workout && result.planKey) setPreview({ workout: result.workout, key: result.planKey, revision: result.account?.revision ?? revision });
      }}>Tìm ngày tập khác trong tuần</GlassButton> : null}
    </>}
    {status && <p role="status">{status}</p>}
  </div>;
}

function GroupPanel({ day, group, editable, revision, onClose, onToggle }: {
  day: string; group: ProgramGroup; editable: boolean; revision?: number; onClose: () => void;
  onToggle: (day: string, id: string) => Promise<boolean>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState<string>();
  const [saveError, setSaveError] = useState(false);
  const Icon = categoryIcons[group.id];

  useEffect(() => {
    const panel = dialog.current;
    if (panel && !panel.open) panel.showModal();
  }, []);

  return <dialog ref={dialog} className={styles.dialog} aria-labelledby="program-panel-title" data-group={group.id}
    onClose={onClose} onClick={event => {
      if (event.target === event.currentTarget) {
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) {
          event.currentTarget.close();
        }
      }
    }}>
    <div className={styles.panel}>
      <header className={styles.panelHeader}>
        <span className={styles.groupIcon}><Icon size={21} aria-hidden="true" /></span>
        <div><p>{programWeekday(day)} · {shortProgramDate(day)}</p><h2 id="program-panel-title">{group.name}</h2></div>
        <GlassButton autoFocus aria-label="Đóng hướng dẫn" className={styles.iconButton} onClick={() => dialog.current?.close()}><X size={19} /></GlassButton>
      </header>
      <section className={styles.instructions}>
        <div><h3>{group.title}</h3><p>{group.metric}</p></div>
        <ul>{group.steps.map(step => <li key={step}>{step}</li>)}</ul>
        {group.alternative && <p className={styles.alternative}><Sparkles size={16} aria-hidden="true" /><span>{group.alternative}</span></p>}
      </section>
      {group.tasks.length > 0 && <section className={styles.record}>
        <h3>Hoạt động trong chương trình</h3>
        <ul>{group.tasks.map(task => {
          const skipped = 'skipped' in task && task.skipped;
          const status = skipped ? 'Đã bỏ qua' : task.completed ? 'Đã ghi nhận' : 'Chưa ghi nhận';
          const content = <><span>{task.title}{'start' in task &&
            <small>{clock(task.start)}{isProtected(task) && ' · Được bảo vệ'}{task.adminLock && ' · Người phụ trách đã khóa'}
              {task.detail && detailSummary(task.detail) && ` · ${detailSummary(task.detail)}`}</small>}
            {'start' in task && task.detail?.note && <small>{task.detail.note}</small>}</span>
            <span className={styles.taskStatus}>{editable && !skipped
              ? task.completed ? <Check size={17} aria-hidden="true" /> : <Circle size={17} aria-hidden="true" />
              : status}</span></>;
          return <li key={task.id}>{editable && !skipped ? <button type="button" aria-pressed={task.completed} disabled={Boolean(pending)} onClick={async () => {
            setPending(task.id);
            setSaveError(false);
            try { setSaveError(!await onToggle(day, task.id)); } finally { setPending(undefined); }
          }}>{content}</button> : <div>{content}</div>}</li>;
        })}</ul>
      </section>}
      {saveError && <p role="alert">Chưa lưu được ghi nhận. Hãy thử lại.</p>}
      {group.id === 'movement' && revision !== undefined && <WorkoutMove day={day} group={group} revision={revision} />}
      {editable && <a className="glass-button" href={`#lich-trinh?ngay=${day}`} onClick={() => dialog.current?.close()}><CalendarDays size={16} aria-hidden="true" /> Xem lịch ngày <ArrowUpRight size={15} aria-hidden="true" /></a>}
    </div>
  </dialog>;
}

function DaySchedule({ date, showCalendar, onOpen }: {
  date: ProgramDay; showCalendar: boolean; onOpen: (category: ProgramGroup['id']) => void;
}) {
  return <section id="program-day-schedule" className={styles.daySchedule} aria-labelledby="program-day-title">
    <div className={styles.sectionTitle}>
      <h2 id="program-day-title">Kế hoạch trong ngày<span className="sr-only"> · {programWeekday(date.day)}, {shortProgramDate(date.day)}</span></h2>
      {showCalendar && <a href={`#lich-trinh?ngay=${date.day}`} className={styles.textLink}>Mở lịch trình <ArrowUpRight size={15} aria-hidden="true" /></a>}
    </div>
    {date.available ? <ul className={`glass-surface ${styles.dayGroups}`}>{date.groups.map(group => {
      const Icon = categoryIcons[group.id];
      const complete = group.tasks.length > 0 && group.tasks.every(task => task.completed);
      const timed = group.tasks.flatMap(task => 'start' in task ? [task] : []);
      return <li className={styles.group} data-group={group.id} key={group.id}>
        <button type="button" className={styles.groupButton} onClick={() => onOpen(group.id)} aria-haspopup="dialog"
          aria-label={`Chi tiết ${group.name}${complete ? ', đã hoàn thành' : ''}`}>
          <span className={styles.groupIcon}><Icon size={17} strokeWidth={1.75} aria-hidden="true" /></span>
          <span className={styles.groupCopy}><strong>{group.name}</strong><small>{group.metric}</small></span>
          {complete ? <Check className={styles.complete} size={15} aria-hidden="true" /> :
            <ChevronRight className={styles.groupArrow} size={15} aria-hidden="true" />}
        </button>
        <div className={styles.groupPlan}>
          {timed.length ? <ul>{timed.map(task => <li key={task.id}>
            <time dateTime={clock(task.start)}>{clock(task.start)}</time>
            <span>{task.title}{task.skipped && <small> · {group.deferredOn.some(move => move.before.id === task.id) ? 'Đã chuyển ngày' : 'Đã bỏ qua'}</small>}</span>
          </li>)}</ul> : <p>{group.title}</p>}
        </div>
      </li>;
    })}</ul> : <p className={`glass-surface ${styles.noDay}`}>Ngày này chưa có kế hoạch.</p>}
  </section>;
}

export function WeeklyProgram({ member, today, requestedDay, revision, onConfirm, onToggle, onCheckIn }: {
  member: MemberState; today: string; requestedDay?: string; revision?: number;
  onConfirm: (start: string, review: WeeklyReview, revision: number) => Promise<boolean>;
  onToggle: (day: string, id: string) => Promise<boolean>;
  onCheckIn: (value: CheckIn) => Promise<boolean>;
}) {
  const [selected, setSelected] = useState<{ anchor: string; day: string }>();
  const [opened, setOpened] = useState<{ day: string; category: ProgramGroup['id'] }>();
  const [checkingIn, setCheckingIn] = useState(false);
  const periods = programPeriods(member, today);
  const current = mondayOf(today);
  const anchor = requestedDay ?? today;
  const requested = selected?.anchor === anchor ? selected.day : anchor;
  const requestedStart = mondayOf(requested);
  const index = periods.findIndex(period => period.start === requestedStart);
  const activeIndex = index >= 0 ? index : Math.max(0, periods.findLastIndex(period => period.start <= current));
  const active = periods[activeIndex];

  if (!active) return <div className={styles.program}>
    <header className={styles.titleRow}><h1>Chương trình cá nhân</h1></header>
    <GlassSurface className={styles.empty}>
      <span className={styles.insightOrb}><Image src="/bana-orb.webp" width={52} height={52} alt="" /></span>
      <h2>Tuần đầu tiên cùng BANA</h2>
      <p>Chọn mục tiêu và chia sẻ nhịp sinh hoạt để BANA lên chương trình tuần cho bạn.</p>
      <a className="glass-button button-bright" href="#bat-dau">Thiết lập chương trình <ArrowRight size={16} aria-hidden="true" /></a>
    </GlassSurface>
  </div>;

  const end = shiftDay(active.start, 6);
  const currentWeek = active.start === current;
  const draft = active.kind === 'draft' && member.profile
    ? buildProgram(member, member.profile, nextProgramStart(member, today), undefined, today) : undefined;
  const overview = draft?.overview ?? active.overview;
  const completion = periodProgress(member, active, today);
  const days = Array.from({ length: 7 }, (_, offset) => shiftDay(active.start, offset));
  const day = active.start === requestedStart ? requested
    : currentWeek ? today : days.find(date => active.days[date] || draft?.days[date]) ?? active.start;
  const date = programDay(member, { ...active, overview }, day, today, draft?.days[day]);
  const group = opened?.day === day ? date.groups.find(item => item.id === opened.category) : undefined;

  function selectDay(date: string) {
    setOpened(undefined);
    setSelected({ anchor, day: date });
  }

  function selectWeek(next: number) {
    const period = periods[next];
    if (!period) return;
    const firstDay = period.kind === 'draft' ? nextProgramStart(member, today) : Object.keys(period.days).sort()[0];
    selectDay(period.start === current ? today : firstDay ?? period.start);
  }

  const adjustedCare = Object.entries(active.days).flatMap(([date, baseline]) => {
    const current = member.days[date];
    if (!current) return [];
    const recorded = new Map(current.activities.map(item => [item.id, item]));
    return baseline.activities.filter(item => {
      const updated = recorded.get(item.id);
      return item.category && updated && (updated.start !== item.start || updated.duration !== item.duration ||
        updated.content !== item.content || Boolean(updated.skipped) !== Boolean(item.skipped));
    });
  });
  const adjustedPillars = [...new Set(adjustedCare.map(item => item.category))];

  return <div className={styles.program}>
    <header className={styles.titleRow}>
      <h1>Chương trình cá nhân</h1>
    </header>
    <GlassSurface className={styles.weekBar} aria-label="Chương trình tuần">
      <nav className={styles.weekNavigation} aria-label="Chọn tuần">
        <GlassButton className={styles.iconButton} aria-label="Tuần trước" disabled={activeIndex === 0} onClick={() => selectWeek(activeIndex - 1)}><ChevronLeft size={19} aria-hidden="true" /></GlassButton>
        <div className={styles.weekLabel} aria-live="polite">
          <strong>Tuần {weekNumber(active.number)}</strong>
          <span className={styles.dateRange}><time dateTime={active.start}>{shortProgramDate(active.start)}</time> – <time dateTime={end}>{shortProgramDate(end)}/{end.slice(0, 4)}</time></span>
        </div>
        <GlassButton className={styles.iconButton} aria-label="Tuần tiếp theo" disabled={activeIndex === periods.length - 1} onClick={() => selectWeek(activeIndex + 1)}><ChevronRight size={19} aria-hidden="true" /></GlassButton>
      </nav>
      <div className={styles.focus} aria-live="polite">
        <span>Mục tiêu tuần</span>
        <strong>{overview.focus}</strong>
      </div>
      <div className={styles.completion} aria-live="polite">
        <div className={styles.ring}><ProgressRing value={completion.percent ?? 0}><strong>{completion.percent === null ? '—' : `${completion.percent}%`}</strong></ProgressRing></div>
        <span>{completion.percent === null ? active.kind === 'draft' ? 'Chờ xác nhận' : 'Chưa có hoạt động' : 'Hoàn thành'}
          {completion.percent !== null && <span className="sr-only"> {completion.percent}%</span>}</span>
      </div>
    </GlassSurface>

    <div className={styles.dayPicker} role="group" aria-label="Chọn ngày trong tuần">
      {days.map((dayOption, index) => <button type="button" key={index} aria-controls="program-day-schedule"
        aria-label={`${programWeekday(dayOption)}, ${shortProgramDate(dayOption)}`}
        aria-pressed={dayOption === day} aria-current={dayOption === today ? 'date' : undefined}
        onClick={() => selectDay(dayOption)}>
        <strong><span className={styles.fullDay}>{programWeekday(dayOption)}</span>
          <span className={styles.shortDay}>{index === 6 ? 'CN' : `T${index + 2}`}</span></strong>
        <time dateTime={dayOption}>{shortProgramDate(dayOption)}</time>
      </button>)}
    </div>

    <div className={styles.weekContent} key={active.start}>
      <DaySchedule date={date} showCalendar={date.available && active.kind !== 'draft'} onOpen={category => setOpened({ day, category })} />
      <details className={`glass-surface ${styles.insights}`}>
        <summary><Sparkles size={15} aria-hidden="true" /> BANA Insights <ChevronDown size={15} aria-hidden="true" /></summary>
        <div className={styles.insightBody}>
          <p>{overview.insight}</p>
          {overview.changes && <p>{overview.changes}</p>}
          {adjustedCare.length > 0 && <p>{adjustedCare.length} hoạt động đã được điều chỉnh trong tuần · {
            categories.filter(group => adjustedPillars.includes(group.id)).map(group => group.name).join(', ')
          }</p>}
          {active.kind !== 'draft' && <a href={`#bana?ngay=${day}`} className={styles.textLink}>Hỏi BANA <ArrowUpRight size={15} aria-hidden="true" /></a>}
          {currentWeek && active.kind !== 'draft' && <div className={styles.checkIn}>
            <span id="program-check-in">Hôm nay bạn cảm thấy thế nào?</span>
            <div role="group" aria-labelledby="program-check-in">{checkIns.map(({ value, label }) => <GlassButton key={value}
              disabled={checkingIn} aria-pressed={member.checkIns?.[today] === value} onClick={async () => {
                setCheckingIn(true);
                try { await onCheckIn(value); } finally { setCheckingIn(false); }
              }}>{label}</GlassButton>)}</div>
            {member.checkIns?.[today] === 'tired' && <a className={styles.textLink} href={`#bana?ngay=${today}&goi-y=nghi`}>Xem lịch nghỉ <ArrowUpRight size={14} aria-hidden="true" /></a>}
          </div>}
        </div>
      </details>
      {member.coach?.instructions && <p className={`glass-surface ${styles.coachNote}`}><strong>Chỉ dẫn của người phụ trách</strong>{member.coach.instructions}</p>}
      {active.kind === 'draft' && revision !== undefined && member.profile && (member.coach?.proposals.some(item => item.status === 'pending' && item.week === mondayOf(nextProgramStart(member, today)))
        ? <p className={`glass-surface ${styles.coachNote}`}><strong>Đang chờ người phụ trách</strong>BANA đã chuẩn bị chương trình tuần mới. Người phụ trách sẽ xem xét và áp dụng.</p>
        : <ProgramReview member={member} today={today} revision={revision} onConfirm={onConfirm} />)}
    </div>
    {group && <GroupPanel day={day} group={group} editable={date.available && active.kind !== 'draft' && day <= today}
      revision={active.kind === 'saved' ? revision : undefined}
      onClose={() => setOpened(undefined)} onToggle={onToggle} />}
  </div>;
}
