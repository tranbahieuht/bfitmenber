import { ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { taskKinds, type LifeTask } from '../lib/life-data';
import { lifeCommand } from '../lib/member-store';
import { clock, minutesOf } from '../lib/plan';
import { taskOccurs, type TimeLifePlan } from '../lib/timelife';
import { GlassButton } from './glass';
import { LifePanel } from './life-settings';
import styles from './life-settings.module.css';

const kinds = { work: 'Công việc', study: 'Lịch học', personal: 'Việc cá nhân', meeting: 'Cuộc họp' };
const reasons = { protected: 'Đang cần nghỉ hoặc có giới hạn vận động', capacity: 'Chưa có khoảng giờ phù hợp', duration: 'Cần nhập thời lượng', dependency: 'Chờ công việc liên quan' };
const weekdays = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const numeric = (data: FormData, key: string) => data.get(key) === '' ? undefined : Number(data.get(key));
const time = (data: FormData, key: string) => minutesOf(String(data.get(key) ?? ''));

export function TimeLifeTasks({ tasks, day, revision, autoPreview, manualReview }: { manualReview?: boolean; tasks: LifeTask[]; day: string; revision: number; autoPreview?: boolean }) {
  const [editing, setEditing] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [preview, setPreview] = useState<{ plan: TimeLifePlan; revision: number; planKey: string }>();
  const [checkingPreview, setCheckingPreview] = useState(Boolean(autoPreview));
  const attempt = useRef<{ signature: string; id: string }>(undefined);
  const current = tasks.find(task => task.id === editing);
  const relevant = tasks.filter(task => taskOccurs(task, day));

  useEffect(() => {
    if (!autoPreview) return;
    let active = true;
    void lifeCommand({ type: 'tasks.preview', day }).then(result => {
      if (!active) return;
      setCheckingPreview(false);
      if (result?.plan && result.planKey && result.account) {
        setPreview({ plan: result.plan, planKey: result.planKey, revision: result.account.revision });
      } else {
        setStatus(result?.issue ?? 'Chưa tạo được lịch đề xuất. Hãy thử lại.');
      }
    });
    return () => { active = false; };
  }, [autoPreview, day]);

  async function execute(action: Parameters<typeof lifeCommand>[0]) {
    const signature = JSON.stringify(action);
    if (attempt.current?.signature !== signature) attempt.current = { signature, id: crypto.randomUUID() };
    setBusy(true);
    setStatus('');
    try {
      const result = await lifeCommand(action, attempt.current.id);
      if (result) attempt.current = undefined;
      if (!result || result.issue) setStatus(!result ? 'Chưa thực hiện được. Hãy thử lại.' : result.issue ?? '');
      return result;
    } finally { setBusy(false); }
  }

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const repeatDays = data.getAll('repeat').map(Number);
    const response = await execute({
      type: 'task.save', id: current?.id,
      task: {
        title: String(data.get('title') ?? ''), day: String(data.get('day') ?? ''), kind: data.get('kind') as LifeTask['kind'],
        start: time(data, 'start'), deadline: time(data, 'deadline'), duration: numeric(data, 'duration'), minimum: numeric(data, 'minimum'),
        estimated: data.has('estimated'), split: data.has('split'), defer: data.has('defer'),
        priority: data.get('priority') as LifeTask['priority'], energy: data.get('energy') as LifeTask['energy'],
        travel: numeric(data, 'travel') ?? 0, dependencies: data.getAll('dependencies').map(String),
        repeat: repeatDays.length ? { days: repeatDays, until: String(data.get('until') ?? '') || undefined } : undefined,
      },
    });
    if (response && !response.issue) {
      form.reset();
      setPreview(undefined);
      setEditing(undefined);
      setStatus('Đã lưu công việc để xếp lịch.');
    }
  }

  return <LifePanel title="Việc linh hoạt và định kỳ" initialOpen={autoPreview || undefined}>
    <form className={styles.form} onSubmit={add} key={editing ?? day}>
      <div className={styles.fields}>
        <label>Tên việc<input name="title" required maxLength={80} defaultValue={current?.title} /></label>
        <label>Ngày bắt đầu<input name="day" type="date" required defaultValue={current?.day ?? day} /></label>
        <label>Thời lượng (phút)<input name="duration" type="number" min="1" max="720" defaultValue={current?.duration} /></label>
        <label>Hoàn thành trước<input name="deadline" type="time" defaultValue={current?.deadline === undefined ? '' : clock(current.deadline)} /></label>
      </div>
      <details className={styles.more} open={current ? true : undefined}>
        <summary>Tùy chọn xếp lịch <ChevronDown size={15} aria-hidden="true" /></summary>
        <div className={styles.fields}>
          <label>Loại việc<select name="kind" defaultValue={current?.kind ?? 'work'}>
            {taskKinds.map(kind => <option value={kind} key={kind}>{kinds[kind]}</option>)}</select></label>
          <label>Giờ cố định<input name="start" type="time" defaultValue={current?.start === undefined ? '' : clock(current.start)} /></label>
          <label>Ưu tiên<select name="priority" defaultValue={current?.priority ?? 'normal'}>
            <option value="low">Thấp</option><option value="normal">Vừa</option><option value="high">Cao</option></select></label>
          <label>Năng lượng cần<select name="energy" defaultValue={current?.energy ?? 'medium'}>
            <option value="low">Ít</option><option value="medium">Vừa</option><option value="high">Nhiều</option></select></label>
          <label>Phút di chuyển trước việc<input name="travel" type="number" min="0" max="360" defaultValue={current?.travel} /></label>
          <label>Số phút tối thiểu mỗi phần<input name="minimum" type="number" min="1" max="720" defaultValue={current?.minimum} /></label>
          <label>Kết thúc lặp vào ngày<input name="until" type="date" defaultValue={current?.repeat?.until} /></label>
          {tasks.some(item => item.id !== editing) && <label>Việc phải xong trước
            <select name="dependencies" multiple defaultValue={current?.dependencies ?? []}>{tasks.filter(item => item.id !== editing)
              .map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>}
        </div>
        <div className={styles.toggles}>
          <label className={styles.toggle}><input name="estimated" type="checkbox" defaultChecked={current?.estimated} />Thời lượng ước tính</label>
          <label className={styles.toggle}><input name="split" type="checkbox" defaultChecked={current?.split} />Có thể chia nhỏ</label>
          <label className={styles.toggle}><input name="defer" type="checkbox" defaultChecked={current?.defer} />Có thể dời sang ngày khác</label>
        </div>
        <fieldset className={styles.weekdays}><legend>Lặp mỗi tuần</legend><div className={styles.toggles}>
          {[1, 2, 3, 4, 5, 6, 0].map(value => <label className={styles.toggle} key={value}>
            <input name="repeat" type="checkbox" value={value} defaultChecked={current?.repeat?.days.includes(value)} />{weekdays[value]}
          </label>)}
        </div></fieldset>
      </details>
      <div className={styles.actions}><GlassButton type="submit" disabled={busy}>{current ? 'Lưu thông tin việc' : 'Thêm việc cần xếp'}</GlassButton>
        {current && <GlassButton onClick={() => setEditing(undefined)}>Hủy</GlassButton>}</div>
    </form>
    {tasks.length > 0 && <ul className={styles.items}>{tasks.map(task => <li className={styles.item} key={task.id}>
      <span><strong>{task.title}</strong><small>{task.day}{task.repeat ? ' · Định kỳ' : ''} · {task.duration ? `${task.duration} phút${task.estimated ? ' ước tính' : ''}` : 'Chưa có thời lượng'}</small></span>
      <div className={styles.actions}><GlassButton disabled={busy} onClick={() => setEditing(task.id)}>Sửa</GlassButton>
        <GlassButton disabled={busy} onClick={async () => {
          const result = await execute({ type: 'task.delete', id: task.id });
          if (result && !result.issue) {
            if (editing === task.id) setEditing(undefined);
            setPreview(undefined);
            setStatus('Đã xóa việc khỏi danh sách cần xếp.');
          }
        }}>Xóa</GlassButton></div>
    </li>)}</ul>}
    {relevant.length > 0 && <div className={styles.actions}><GlassButton disabled={busy || checkingPreview} onClick={async () => {
      const result = await execute({ type: 'tasks.preview', day });
      if (result?.plan && result.planKey) setPreview({ plan: result.plan, planKey: result.planKey, revision: result.account?.revision ?? revision });
    }}>Xem trước lịch ngày này</GlassButton></div>}
    {checkingPreview && <p className={styles.status} role="status">BANA đang xếp công việc cùng lịch ăn, tập và nghỉ.</p>}
    {preview && <div className={styles.summary}>
      <strong>{preview.plan.status === 'infeasible' ? 'Lịch chưa khả thi' : preview.plan.changes.length ? 'Lịch đề xuất' : 'Không có mục mới cần xếp'}</strong>
      <ul>{[...preview.plan.changes].sort((a, b) => a.after.start - b.after.start).map(({ after }) =>
        <li key={after.id}><time>{clock(after.start)} – {clock(after.start + after.duration)}</time>{after.title}</li>)}</ul>
      {preview.plan.unscheduled.length > 0 && <ul>{preview.plan.unscheduled.map(task =>
        <li key={task.id}>{task.title} · {reasons[task.reason]}{task.canDefer ? ' · Có thể dời' : ''}</li>)}</ul>}
      {preview.revision !== revision && <p>Lịch đã đổi. Hãy tạo lại bản xem trước.</p>}
      {preview.plan.status !== 'infeasible' && preview.plan.changes.length > 0 && <div className={styles.actions}>
        <GlassButton className="button-bright" disabled={busy || preview.revision !== revision} onClick={async () => {
          const result = await execute({ type: 'tasks.apply', day, expectedRevision: preview.revision, expectedPlan: preview.planKey });
          if (result && !result.issue) { setPreview(undefined); setStatus(result.pendingReview ? 'Chờ người phụ trách duyệt. Lịch chưa thay đổi.' : 'Đã áp dụng lịch đề xuất.'); }
        }}>{manualReview ? 'Gửi duyệt lịch' : 'Áp dụng lịch'}</GlassButton></div>}
    </div>}
    {status && <p className={styles.status} role="status">{status}</p>}
  </LifePanel>;
}
