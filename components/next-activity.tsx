import { ArrowUpRight, CalendarClock, Check, ChevronDown, Clock3, LockKeyhole, Sparkles } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { forwardRef, useId, useRef, useState } from 'react';
import { activityKind, activityKinds, canEditActivity, canManageActivity, clock, detailSummary, formatDuration, isPending, isProtected, nextActivity, ordered, type Activity } from '../lib/plan';
import { programContent } from '../lib/onboarding';
import { usesWorkBlock } from '../lib/work-block';
import type { ActivityFeedback } from '../lib/life-data';
import { GlassSurface } from './glass';
import { activityIcons } from './icons';
import { layoutSpring, timing } from './member-motion';

interface ActivityProps {
  activity: Activity;
  next: boolean;
  changed: boolean;
  expanded: boolean;
  onExpand: () => void;
  onToggle: () => void;
  canRecord: boolean;
  carried?: boolean;
  onRemove?: () => void;
  onEdit?: () => void;
  showWorkKind?: boolean;
  label?: string;
  startsIn?: number;
  past: boolean;
  onLock?: () => void;
  onSkip?: () => void;
  editUrl?: string;
  banaUrl?: string;
  feedback?: ActivityFeedback;
  onFeedback?: (id: string, status: ActivityFeedback['status']) => Promise<void>;
}

const feedbackLabels: Record<ActivityFeedback['status'], string> = {
  partial: 'Hoàn thành một phần', hard: 'Quá khó', easy: 'Quá dễ', 'no-time': 'Thiếu thời gian',
  dislike: 'Không hợp sở thích', tired: 'Đang mệt', swap: 'Muốn đổi hoạt động',
};

const TimelineItem = forwardRef<HTMLLIElement, ActivityProps>(function TimelineItem(
  { activity, next, changed, expanded, onExpand, onToggle, onRemove, onEdit, showWorkKind, label, startsIn, past, onLock, onSkip, editUrl, banaUrl,
    feedback, onFeedback, canRecord, carried }, ref,
) {
  const Icon = activityIcons[activity.icon];
  const detail = useId();
  const reducedMotion = useReducedMotion();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const overnight = activity.start + activity.duration >= 1440;
  const kind = activityKind(activity);
  return (
    <motion.li ref={ref} layout="position" initial={{ opacity: 0, y: 10, scale: .985 }} animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -5, scale: .985 }} transition={{ layout: layoutSpring, duration: timing.hover, ease: timing.ease }}
      className="timeline-item" data-activity={activity.id} data-past={past || undefined}>
      <span className={`timeline-node ${next ? 'node-next' : ''} ${activity.completed ? 'node-done' : ''}`} aria-hidden="true" />
      <div className={`activity-card ${next ? 'activity-next' : ''} ${activity.completed ? 'activity-done' : ''} ${changed ? 'activity-updated' : ''}`}>
        <button ref={trigger} className="activity-trigger" type="button" onClick={() => { setConfirmDelete(false); onExpand(); }}
          aria-expanded={expanded} aria-controls={expanded ? detail : undefined}>
          <span className="activity-icon"><Icon size={21} strokeWidth={1.55} aria-hidden="true" /></span>
          <span className="activity-copy">
            {next && <span className="activity-focus-label">{label}
              {activity.locked && <LockKeyhole size={11} aria-label="Đã khóa" />}
            </span>}
            <span className="activity-time"><time>{clock(activity.start)}</time>{!next && !overnight && ` – ${clock(activity.start + activity.duration)}`}
              {showWorkKind && kind !== 'personal' && <span className="activity-kind"><span aria-hidden="true">·</span> {activityKinds[kind].label}</span>}
            </span>
            <strong>{activity.title}</strong>
            {next && <span className="activity-meta">{carried ? `Đến ${clock(activity.start + activity.duration)} hôm nay` : formatDuration(activity.duration)}
              {startsIn !== undefined && startsIn > 0 && startsIn <= 180 && ` · Còn ${formatDuration(startsIn)}`}
            </span>}
          </span>
          {!next && label && <span className="activity-status">{label}</span>}
          {activity.completed && <span className="done-icon"><Check size={14} aria-hidden="true" /><span className="sr-only">Đã hoàn thành</span></span>}
          <ChevronDown className="activity-chevron" size={16} strokeWidth={1.55} aria-hidden="true" />
        </button>
        {next && !expanded && <div className="activity-quick-action">
          {canRecord && <button type="button" className="glass-button button-bright" onClick={onToggle}><Check size={15} aria-hidden="true" />Hoàn thành</button>}
          {editUrl ? <a className="glass-button" href={editUrl}><CalendarClock size={15} aria-hidden="true" />Dời lịch</a>
            : banaUrl && <a className="glass-button" href={banaUrl}><Sparkles size={15} aria-hidden="true" />Hỏi BANA</a>}
        </div>}
        <AnimatePresence initial={false}>
          {expanded && (
            <motion.div id={detail} className="activity-detail" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
              transition={{ duration: reducedMotion ? 0 : timing.hover, ease: timing.ease }}>
              <div className="activity-detail-line">
                <span><Clock3 size={14} aria-hidden="true" />{overnight ? `Đến ${clock(activity.start + activity.duration)} hôm sau` : formatDuration(activity.duration)}
                  {isProtected(activity) ? ' · Được bảo vệ' : activity.adminLock ? ' · Người phụ trách đã khóa' : showWorkKind && (activity.locked ? ' · Đã khóa' : activity.window ? ' · Linh hoạt' : ' · Cố định')}</span>
                {activity.detail && <div className="activity-coach">
                  {detailSummary(activity.detail) && <strong>{detailSummary(activity.detail)}</strong>}
                  {activity.detail.note && <p>{activity.detail.note}</p>}
                </div>}
                {activity.content && <details className="activity-guidance">
                  <summary>Hướng dẫn</summary>
                  <ul>{programContent[activity.content].steps.map(step => <li key={step}>{step}</li>)}</ul>
                  {programContent[activity.content].alternative && <p>{programContent[activity.content].alternative}</p>}
                </details>}
                {activity.category && onFeedback && <label className="activity-feedback">Phản hồi<select value={feedback?.status ?? ''}
                  onChange={event => { if (event.target.value) void onFeedback(activity.id, event.target.value as ActivityFeedback['status']); }}>
                  <option value="" disabled>Chọn phản hồi</option>
                  {Object.entries(feedbackLabels).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
                </select></label>}
                <div className="activity-detail-actions">
                  {onEdit && <button type="button" onClick={onEdit}>Dời lịch</button>}
                  {editUrl && <a href={editUrl}>Dời lịch</a>}
                  {banaUrl && <a href={banaUrl}><Sparkles size={13} aria-hidden="true" />Hỏi BANA</a>}
                  {onLock && !activity.adminLock && <button type="button" onClick={onLock}><LockKeyhole size={13} aria-hidden="true" />{activity.locked ? 'Mở khóa' : 'Khóa lịch'}</button>}
                  {onRemove && (confirmDelete ? <>
                    <button type="button" className="activity-delete" onClick={() => { setConfirmDelete(false); onRemove(); }}>Xác nhận xóa</button>
                    <button type="button" ref={button => { button?.focus({ preventScroll: true }); }}
                      onClick={() => { setConfirmDelete(false); trigger.current?.focus(); }}>Hủy xóa</button>
                  </> : <button type="button" onClick={() => setConfirmDelete(true)}>Xóa hoạt động</button>)}
                  {canRecord && !activity.skipped && <button type="button" onClick={onToggle}>{activity.completed ? 'Bỏ đánh dấu' : 'Hoàn thành'}</button>}
                  {onSkip && !activity.completed && <button type="button" onClick={onSkip}>{activity.skipped ? 'Khôi phục' : 'Bỏ qua hôm nay'}</button>}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.li>
  );
});

interface TimelineProps {
  activities: Activity[];
  day: string;
  today: string;
  tomorrow?: string;
  changed: readonly string[];
  moved?: readonly string[];
  minute: number;
  manualReview?: boolean;
  onToggle: (id: string) => void;
  carry?: Activity;
  onToggleCarry?: (id: string) => void;
}

type ScheduleProps = TimelineProps & (
  { full?: false; onDay: (day: string) => void; planned?: boolean; hasProgram?: boolean; reviewPending?: boolean } |
  { full: true; onRemove: (id: string) => void; onEdit: (activity: Activity) => void; onLock: (id: string) => void; onSkip: (id: string) => void;
    feedback?: Record<string, ActivityFeedback>; onFeedback?: (id: string, status: ActivityFeedback['status']) => Promise<void> }
);

export function NextActivity(props: ScheduleProps) {
  const { activities, day, today, tomorrow, changed, moved, minute, full, onToggle } = props;
  const [selection, setSelection] = useState<{ day: string; id: string }>();
  const expanded = selection?.day === day ? selection.id : undefined;
  const sorted = props.carry ? [props.carry, ...ordered(activities)] : ordered(activities);
  const pending = sorted.some(isPending);
  const next = props.carry ?? nextActivity(sorted, day, today, minute);
  const upcoming = sorted.filter(item => isPending(item) &&
    (day > today || day === today && item.start + item.duration > minute));
  const earlier = sorted.filter(item => !upcoming.includes(item));
  const visible = full ? sorted : upcoming.length ? upcoming.slice(0, 3) : earlier.slice(-1);
  return (
    <GlassSurface className={`schedule-panel ${full ? 'schedule-full' : ''}`} aria-labelledby="schedule-title">
      <header className="panel-heading schedule-heading">
        <h2 id="schedule-title">{full ? 'Lịch trong ngày' : 'Lịch trình tiếp theo'}</h2>
        {!full && <label className="day-select">
          <span className="sr-only">Ngày trong lịch trình</span>
          <select value={day} onChange={event => props.onDay(event.target.value)}>
            <option value={today}>Hôm nay</option>
            {tomorrow && <option value={tomorrow}>Ngày mai</option>}
          </select>
          <ChevronDown size={15} aria-hidden="true" />
        </label>}
      </header>
      {!full && day && day === today && <div className="timeline-now"><span aria-hidden="true" /> Bây giờ <time>{clock(minute)}</time></div>}
      {visible.length > 0 && <motion.ol layoutScroll className="timeline" key={day}>
        <AnimatePresence initial={false} mode="popLayout">
          {visible.map(activity => {
            const isNext = activity === next;
            const carried = activity === props.carry;
            const key = carried ? `carry:${activity.id}` : activity.id;
            const running = day === today && minute >= activity.start && isNext;
            const editable = day > today || day === today && activity.start >= minute;
            const changeable = !carried && editable && isPending(activity);
            const canMove = changeable && canEditActivity(activity) && (!props.manualReview || usesWorkBlock(activity));
            const label = carried ? 'Đang diễn ra từ hôm qua' : isNext ? running ? 'Đang diễn ra' : 'Tiếp theo'
              : activity.skipped ? 'Đã bỏ qua' : !activity.completed ? activity.locked ? 'Đã khóa'
                : moved?.includes(activity.id) ? 'Đã dời' : !upcoming.includes(activity) ? 'Đã qua' : undefined : undefined;
            return (
            <TimelineItem key={key} activity={activity} next={isNext && !full} changed={!carried && changed.includes(activity.id)}
              label={label} startsIn={!carried && day === today ? activity.start - minute : undefined} past={!upcoming.includes(activity) && !activity.completed}
              expanded={key === expanded} onExpand={() => setSelection(key === expanded ? undefined : { day, id: key })}
              canRecord={day <= today} carried={carried} onToggle={() => carried ? props.onToggleCarry?.(activity.id) : onToggle(activity.id)}
              showWorkKind={full}
              feedback={full ? props.feedback?.[activity.id] : undefined} onFeedback={full ? props.onFeedback : undefined}
              onEdit={full && canMove ? () => props.onEdit(activity) : undefined}
              onLock={full && changeable && !isProtected(activity) ? () => props.onLock(activity.id) : undefined}
              onSkip={full && !carried && !activity.locked && !isProtected(activity) && (!activity.content || activity.category === 'movement') ? () => props.onSkip(activity.id) : undefined}
              editUrl={!full && canMove && day ? `#lich-trinh?ngay=${day}&sua=${activity.id}` : undefined}
              banaUrl={!full && isPending(activity) && day ? `#bana?ngay=${day}&goi-y=${changeable && canEditActivity(activity) ? activity.id : 'lich'}` : undefined}
              onRemove={full && changeable && !activity.locked && !isProtected(activity) && canManageActivity(activity) ? () => props.onRemove(activity.id) : undefined} />
            );
          })}
        </AnimatePresence>
      </motion.ol>}
      {!full && props.reviewPending && <a href={`#lich-trinh?ngay=${day}`} className="schedule-empty" role="status">Chờ người phụ trách duyệt. Lịch chưa thay đổi.</a>}
      {!full && !props.planned && !props.reviewPending ? <div className="schedule-empty">
        <p>{props.hasProgram ? 'Ngày này chưa có kế hoạch được duyệt.' : 'Bạn chưa có chương trình cá nhân.'}</p>
        <a className="glass-button button-bright" href={props.hasProgram ? `#suc-khoe?ngay=${day}` : '#bat-dau'}>
          {props.hasProgram ? 'Xem kế hoạch tuần' : 'Thiết lập tuần đầu'}<ArrowUpRight size={15} aria-hidden="true" />
        </a>
      </div> : !sorted.length && <p className="schedule-empty">Ngày này chưa có hoạt động theo giờ.</p>}
      {sorted.length > 0 && !pending && <p className="schedule-empty" role="status">{sorted.every(item => item.completed) ? 'Đã hoàn thành các hoạt động theo giờ.' : 'Không còn hoạt động chờ thực hiện.'}</p>}
      {!full && pending && !next && <p className="schedule-empty">Không còn hoạt động sắp tới. Mở lịch để ghi nhận các việc đã qua.</p>}
      {!full && day && <footer className="schedule-footer"><a href={`#lich-trinh?ngay=${day}`}>Xem cả ngày <ArrowUpRight size={15} aria-hidden="true" /></a></footer>}
    </GlassSurface>
  );
}
