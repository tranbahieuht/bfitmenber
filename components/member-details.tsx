import { Check, Circle, Download, Dumbbell, HeartHandshake, ShieldCheck, Utensils, Waves } from 'lucide-react';
import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { Autonomy, CheckIn } from '../lib/member-data';
import { clock, formatDay, minutesOf, ordered, progress, type DayPlan } from '../lib/plan';
import { GlassButton, GlassSurface } from './glass';
import { categoryIcons } from './icons';

function TaskList({ tasks, onToggle }: {
  tasks: { id: string; title: string; completed: boolean; skipped?: boolean; time?: string }[];
  onToggle: (id: string) => void;
}) {
  return (
    <ul className="task-list">
      {tasks.map(task => (
        <li key={task.id}>
          <button type="button" aria-pressed={task.completed} disabled={task.skipped} onClick={() => onToggle(task.id)}>
            {task.completed ? <Check size={17} /> : <Circle size={17} />}<span>{task.title}</span>
            {task.skipped ? <small>Đã bỏ qua</small> : task.time && <small>{task.time}</small>}
          </button>
        </li>
      ))}
    </ul>
  );
}

interface PlanOverviewProps {
  plan: DayPlan;
  onToggle: (id: string) => void;
}

export function MemberDetails({ plan, onToggle }: PlanOverviewProps) {
  const groups = progress(plan);
  return (
    <div className="detail-grid">
      {groups.map(({ id, name, done, total }) => {
        const Icon = categoryIcons[id];
        const tasks = [...plan.activities, ...plan.habits].filter(task => task.category === id);
        return (
          <GlassSurface className="detail-card" key={id} aria-labelledby={`group-${id}`}>
            <div className="detail-icon"><Icon size={22} /></div>
            <h2 id={`group-${id}`}>{name}</h2>
            <p>{done} / {total} hoạt động hoàn thành</p>
            <TaskList tasks={tasks} onToggle={onToggle} />
          </GlassSurface>
        );
      })}
    </div>
  );
}

const healthTabs = [
  { id: 'nutrition', title: 'Dinh dưỡng', icon: Utensils, agenda: 'Bữa ăn theo lịch', habits: 'Thói quen dinh dưỡng' },
  { id: 'movement', title: 'Tập luyện', icon: Dumbbell, agenda: 'Buổi tập theo lịch', habits: 'Vận động bổ trợ' },
  { id: 'recovery', title: 'Phục hồi', icon: Waves, agenda: 'Khoảng nghỉ theo lịch', habits: 'Thói quen phục hồi' },
  { id: 'wellbeing', title: 'Tinh thần', icon: HeartHandshake, agenda: '', habits: '' },
] as const;

const checkIns: { value: CheckIn; label: string }[] = [
  { value: 'balanced', label: 'Ổn định' }, { value: 'busy', label: 'Bận rộn' }, { value: 'tired', label: 'Cần nghỉ' },
];

export function HealthPlan({ plan, day, onToggle, checkIn, onCheckIn }: PlanOverviewProps & {
  day: string; checkIn?: CheckIn; onCheckIn: (value: CheckIn) => void;
}) {
  const [active, setActive] = useState(0);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const { id, title, icon: Icon, agenda, habits } = healthTabs[active];
  const scheduled = ordered(plan.activities).filter(activity => activity.category === id && !activity.skipped).map(activity => ({
    ...activity, time: `${clock(activity.start)} – ${clock(activity.start + activity.duration)}`,
  }));
  const checklist = plan.habits.filter(habit => habit.category === id);
  const stats = progress(plan).find(group => group.id === id);

  return (
    <>
      <div className="health-heading"><h1 className="page-title">Sức khỏe</h1><time dateTime={day || undefined}>{formatDay(day)}</time></div>
      <div className="health-tabs" role="tablist" aria-label="Kế hoạch sức khỏe">
        {healthTabs.map(({ id: category, title: label, icon: TabIcon }, index) => (
          <button key={category} ref={node => { tabRefs.current[index] = node; }} type="button" role="tab"
            id={`health-tab-${category}`} aria-controls={`health-panel-${category}`} aria-selected={active === index} tabIndex={active === index ? 0 : -1}
            onClick={() => setActive(index)} onKeyDown={event => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
              event.preventDefault();
              const next = event.key === 'Home' ? 0 : event.key === 'End' ? healthTabs.length - 1
                : (index + (event.key === 'ArrowLeft' ? -1 : 1) + healthTabs.length) % healthTabs.length;
              setActive(next);
              tabRefs.current[next]?.focus();
            }}><TabIcon size={19} aria-hidden="true" />{label}</button>
        ))}
      </div>
      <div className="health-tab-panels">
        {healthTabs.map(tab => (
          <div key={tab.id} role="tabpanel" id={`health-panel-${tab.id}`} aria-labelledby={`health-tab-${tab.id}`} hidden={tab.id !== id}>
            {tab.id === id && (id === 'wellbeing' ? <GlassSurface className="detail-card check-in" aria-labelledby="check-in-title">
              <h2 id="check-in-title">Hôm nay bạn cảm thấy thế nào?</h2>
              <div className="check-in-actions" role="group" aria-label="Cảm nhận của bạn">
                {checkIns.map(({ value, label }) => <GlassButton key={value} aria-pressed={checkIn === value} onClick={() => onCheckIn(value)}>{label}</GlassButton>)}
              </div>
              {checkIn === 'tired' && <p><a href={`#bana?ngay=${day}&goi-y=nghi`}>Xem lại lịch nghỉ với BANA</a></p>}
              {checkIn === 'busy' && <p><a href={`#bana?ngay=${day}&goi-y=lich`}>Xem lịch với BANA</a></p>}
            </GlassSurface> : <>
              <div className="health-summary">
                <div className="detail-icon"><Icon size={22} aria-hidden="true" /></div>
                <div><h2>{title}</h2>{stats && <p>{stats.done} / {stats.total} hoạt động hoàn thành</p>}</div>
              </div>
              <div className="health-detail-grid">
                <GlassSurface className="detail-card" aria-labelledby="health-agenda">
                  <h3 id="health-agenda">{agenda}</h3>
                  {scheduled.length ? <TaskList tasks={scheduled} onToggle={onToggle} /> : <p>Chưa có hoạt động.</p>}
                </GlassSurface>
                <GlassSurface className="detail-card" aria-labelledby="health-habits">
                  <h3 id="health-habits">{habits}</h3>
                  {checklist.length ? <TaskList tasks={checklist} onToggle={onToggle} /> : <p>Chưa có thói quen.</p>}
                </GlassSurface>
              </div>
            </>)}
          </div>
        ))}
      </div>
    </>
  );
}

interface SettingsProps {
  name: string;
  mode: Autonomy;
  protectedTime?: readonly [number, number];
  accountEmail?: string;
  onName: (name: string) => Promise<boolean>;
  onMode: (mode: Autonomy) => Promise<boolean>;
  onProtect: (time: readonly [number, number] | undefined) => Promise<boolean>;
  onExport: () => void;
}

const modes: { id: Autonomy; label: string; explanation: string }[] = [
  { id: 'manual', label: 'Manual', explanation: 'Bạn xác nhận mỗi đề xuất trước khi BANA áp dụng.' },
  { id: 'assisted', label: 'Assisted', explanation: 'BANA có thể tự dời buổi tập tối đa 30 phút khi giữ nguyên thời lượng. Thay đổi khác cần xác nhận.' },
  { id: 'adaptive', label: 'Adaptive', explanation: 'BANA có thể tự dời mục linh hoạt khi giữ nguyên thời lượng. Thêm lịch hoặc đổi thời lượng cần xác nhận.' },
];

export function MemberSettings({ name, mode, protectedTime, accountEmail, onName, onMode, onProtect, onExport }: SettingsProps) {
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = new FormData(event.currentTarget).get('name')?.toString().trim();
    if (value) {
      setBusy(true);
      await onName(value);
      setBusy(false);
    }
  }
  async function saveTime(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const startValue = String(values.get('start') ?? '');
    const endValue = String(values.get('end') ?? '');
    const start = minutesOf(startValue);
    const end = minutesOf(endValue);
    if ((startValue || endValue) && (start === undefined || end === undefined || start === end)) {
      setIssue('Chọn hai mốc giờ khác nhau hoặc để trống cả hai.');
      return;
    }
    setIssue('');
    setBusy(true);
    await onProtect(start !== undefined && end !== undefined ? [start, end] : undefined);
    setBusy(false);
  }
  return (
    <div className="settings-grid">
      <GlassSurface className="detail-card" aria-labelledby="profile-settings">
        <h2 id="profile-settings">Hồ sơ</h2>
        <form className="settings-form" onSubmit={save} key={name}>
          <label htmlFor="member-name">Tên hiển thị</label>
          <input id="member-name" name="name" required maxLength={40} defaultValue={name} />
          <GlassButton type="submit" className="button-bright" disabled={busy}>Lưu tên</GlassButton>
        </form>
      </GlassSurface>
      <GlassSurface className="detail-card" aria-labelledby="bana-settings">
        <div className="detail-icon"><ShieldCheck size={22} /></div>
        <h2 id="bana-settings">Quyền điều chỉnh của BANA</h2>
        <fieldset className="autonomy-options" disabled={busy}>
          <legend className="sr-only">Mức chủ động của BANA</legend>
          {modes.map(item => <label key={item.id}><input type="radio" name="autonomy" value={item.id} checked={mode === item.id} onChange={async () => {
            setBusy(true); await onMode(item.id); setBusy(false);
          }} /><span><strong>{item.label}</strong><small>{item.explanation}</small></span></label>)}
        </fieldset>
        <div className="settings-note">
          <h3>Khung giờ được bảo vệ</h3>
          <p>BANA giữ nguyên những hoạt động trong khung giờ này. Có thể đặt khung qua đêm.</p>
          <form className="settings-form protection-form" onSubmit={saveTime} key={protectedTime?.join('-') ?? 'none'}>
            <label>Từ<input name="start" type="time" defaultValue={protectedTime && clock(protectedTime[0])} /></label>
            <label>Đến<input name="end" type="time" defaultValue={protectedTime && clock(protectedTime[1])} /></label>
            <GlassButton type="submit" disabled={busy}>Lưu khung giờ</GlassButton>
          </form>
          {issue && <p className="form-error" role="alert">{issue}</p>}
        </div>
      </GlassSurface>
      <GlassSurface className="detail-card" aria-labelledby="data-settings">
        <h2 id="data-settings">Tài khoản và dữ liệu</h2>
        <p>{accountEmail ? `Lịch và hội thoại được lưu trong tài khoản ${accountEmail}.` : 'Lịch mẫu và hội thoại trải nghiệm được lưu trong trình duyệt này.'}</p>
        <div className="entry-actions">
          <a className="glass-button" href="#tai-khoan">{accountEmail ? 'Quản lý tài khoản' : 'Đăng nhập'}</a>
          {accountEmail && <a className="glass-button" href="#bat-dau">Cập nhật ưu tiên</a>}
          <GlassButton onClick={onExport}><Download size={15} aria-hidden="true" />Tải dữ liệu</GlassButton>
        </div>
      </GlassSurface>
    </div>
  );
}
