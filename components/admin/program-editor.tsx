'use client';

import { ArrowDown, ArrowUp, Lock, LockOpen, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { checkPlan } from '../../lib/coach';
import { planFor, type MemberState } from '../../lib/member-data';
import {
  categories, clock, formatDay, intensities, intensityLabels, mondayOf, ordered, shiftDay,
  type Activity, type ActivityIcon, type Category, type DayPlan, type Intensity,
} from '../../lib/plan';
import { GlassButton } from '../glass';
import type { Patch } from './admin-types';
import styles from './admin.module.css';

const icons: Record<Category, ActivityIcon> = { movement: 'movement', nutrition: 'lunch', wellbeing: 'sunrise', recovery: 'moon' };
const weekdays = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

function minutes(value: string) {
  const [h, m] = value.split(':').map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : undefined;
}

function cleanDetail(activity: Activity): Activity {
  const detail = activity.detail;
  if (!detail) return activity;
  const kept = Object.fromEntries(Object.entries(detail).filter(([, value]) =>
    value !== undefined && value !== '' && !(typeof value === 'number' && !Number.isFinite(value))));
  const { detail: _detail, ...rest } = activity;
  void _detail;
  return Object.keys(kept).length ? { ...rest, detail: kept } : rest;
}

function describeChanges(before: DayPlan, after: DayPlan) {
  const lines: string[] = [];
  const old = new Map(before.activities.map(item => [item.id, item]));
  for (const item of after.activities) {
    const prior = old.get(item.id);
    if (!prior) lines.push(`Thêm “${item.title}” lúc ${clock(item.start)} (${item.duration} phút)`);
    else {
      const parts: string[] = [];
      if (prior.title !== item.title) parts.push(`đổi tên thành “${item.title}”`);
      if (prior.start !== item.start) parts.push(`${clock(prior.start)} → ${clock(item.start)}`);
      if (prior.duration !== item.duration) parts.push(`${prior.duration} → ${item.duration} phút`);
      if (prior.category !== item.category) parts.push('đổi nhóm');
      if (JSON.stringify(prior.detail ?? {}) !== JSON.stringify(item.detail ?? {})) parts.push('cập nhật hướng dẫn chăm sóc');
      if (parts.length) lines.push(`“${prior.title}”: ${parts.join(', ')}`);
    }
    old.delete(item.id);
  }
  for (const item of old.values()) lines.push(`Xóa “${item.title}”`);
  const habits = new Map(before.habits.map(item => [item.id, item]));
  for (const habit of after.habits) {
    if (!habits.has(habit.id)) lines.push(`Thêm thói quen “${habit.title}”`);
    else if (habits.get(habit.id)!.title !== habit.title) lines.push(`Đổi thói quen thành “${habit.title}”`);
    habits.delete(habit.id);
  }
  for (const habit of habits.values()) lines.push(`Bỏ thói quen “${habit.title}”`);
  return lines;
}

export function ProgramEditor({ state, revision, today, patch, seed, seedLabel, onSeedDone }: {
  state: MemberState; revision: number; today: string; patch: Patch;
  // Days from a BANA proposal to edit before approving it.
  seed?: Record<string, DayPlan>; seedLabel?: string; onSeedDone?: (days?: Record<string, DayPlan>, reason?: string) => Promise<boolean>;
}) {
  const [monday, setMonday] = useState(() => seed ? mondayOf(Object.keys(seed).sort()[0]) : mondayOf(today));
  const [day, setDay] = useState(() => seed ? Object.keys(seed).sort().find(item => item >= today) ?? today : today);
  const [draft, setDraft] = useState<Record<string, DayPlan>>(seed ?? {});
  const [open, setOpen] = useState<string>();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string; details?: string[] }>();
  const [lockUntil, setLockUntil] = useState('');

  const original = (value: string) => planFor(state, value);
  const plan = draft[day] ?? original(day);
  const past = day < today;
  const changedDays = Object.keys(draft).filter(key => seed || JSON.stringify(draft[key]) !== JSON.stringify(original(key))).sort();
  const dirty = changedDays.length > 0 && !seed;

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const checks = Object.fromEntries(changedDays.map(key => {
    const previous = shiftDay(key, -1);
    return [key, checkPlan(state, key, draft[key], original(key), today, draft[previous] ?? original(previous))];
  }));
  const errors = Object.entries(checks).flatMap(([key, check]) => check.errors.map(text => `${formatDay(key)}: ${text}`));
  const warnings = Object.entries(checks).flatMap(([key, check]) => check.warnings.map(text => `${formatDay(key)}: ${text}`));
  const diff = changedDays.flatMap(key => describeChanges(original(key), draft[key]).map(text => `${formatDay(key)} — ${text}`));
  const overlapping = new Set(ordered(plan.activities.filter(item => !item.skipped)).flatMap((item, index, list) =>
    index && list[index - 1].start + list[index - 1].duration > item.start ? [item.id, list[index - 1].id] : []));

  function edit(next: DayPlan, target = day) {
    setMessage(undefined);
    setDraft(current => ({ ...current, [target]: next }));
  }
  function update(id: string, change: Partial<Activity>) {
    edit({ ...plan, activities: plan.activities.map(item => item.id === id ? cleanDetail({ ...item, ...change }) : item) });
  }
  function updateDetail(item: Activity, change: Partial<NonNullable<Activity['detail']>>) {
    update(item.id, { detail: { ...item.detail, ...change } });
  }
  function add() {
    const latest = ordered(plan.activities).at(-1);
    const start = Math.min(latest ? latest.start + latest.duration : 7 * 60, 23 * 60);
    const id = `coach-${crypto.randomUUID().slice(0, 13)}`;
    edit({ ...plan, activities: [...plan.activities, { id, title: 'Buổi tập', icon: 'movement', category: 'movement', start, duration: 30, completed: false }] });
    setOpen(id);
  }
  function move(item: Activity, target: string) {
    if (target === day || target < today) return;
    const targetPlan = draft[target] ?? original(target);
    if (targetPlan.activities.some(entry => entry.id === item.id)) return setMessage({ tone: 'error', text: 'Ngày đích đã có hoạt động trùng mã.' });
    setDraft(current => ({ ...current, [day]: { ...plan, activities: plan.activities.filter(entry => entry.id !== item.id) },
      [target]: { ...targetPlan, activities: [...targetPlan.activities, { ...item, completed: false, skipped: undefined }] } }));
  }

  async function save() {
    if (!reason.trim() || reason.trim().length < 3) return setMessage({ tone: 'error', text: 'Ghi lý do thay đổi (ít nhất 3 ký tự).' });
    setBusy(true);
    const days = Object.fromEntries(changedDays.map(key => [key, { ...draft[key], activities: draft[key].activities.map(cleanDetail) }]));
    if (seed && onSeedDone) {
      const ok = await onSeedDone(days, reason.trim());
      setBusy(false);
      if (!ok) setMessage({ tone: 'error', text: 'Chưa duyệt được đề xuất. Xem thông báo phía trên.' });
      return;
    }
    const result = await patch({ action: 'program.save', expectedRevision: revision, days, reason: reason.trim() });
    setBusy(false);
    if (result.error) {
      if (result.conflict) setDraft({});
      return setMessage({ tone: 'error', text: result.conflict ? `${result.error} Bản nháp đã được bỏ để tránh ghi đè.` : result.error, details: result.details });
    }
    setDraft({});
    setReason('');
    setMessage({ tone: 'ok', text: `Đã lưu và đồng bộ cho thành viên.${result.warnings?.length ? ` Lưu ý: ${result.warnings.join(' ')}` : ''}` });
  }

  async function lockActivity(item: Activity) {
    const until = lockUntil ? Date.parse(lockUntil) : undefined;
    const result = item.adminLock
      ? await patch({ action: 'lock.remove', expectedRevision: revision, id: item.adminLock.id })
      : await patch({ action: 'lock.add', expectedRevision: revision, scope: 'activity', day, activityId: item.id, reason: `Khóa “${item.title}”`, ...(until ? { until } : {}) });
    setMessage(result.error ? { tone: 'error', text: result.error } : { tone: 'ok', text: item.adminLock ? 'Đã mở khóa hoạt động.' : 'Đã khóa hoạt động. BANA sẽ không thay đổi mục này.' });
  }

  const days = Array.from({ length: 7 }, (_, index) => shiftDay(monday, index));
  return <div className={styles.editor}>
    {seed && <p className={styles.muted}>{seedLabel}</p>}
    <div className={styles.toolbar}>
      <GlassButton onClick={() => { setMonday(shiftDay(monday, -7)); setDay(shiftDay(day, -7)); }} disabled={Boolean(seed)} aria-label="Tuần trước">‹</GlassButton>
      <strong>Tuần {formatDay(monday)} – {formatDay(shiftDay(monday, 6))}</strong>
      <GlassButton onClick={() => { setMonday(shiftDay(monday, 7)); setDay(shiftDay(day, 7)); }} disabled={Boolean(seed)} aria-label="Tuần sau">›</GlassButton>
    </div>
    <div className={styles.week} role="group" aria-label="Chọn ngày">
      {days.map((value, index) => <button key={value} type="button" aria-pressed={value === day} data-changed={changedDays.includes(value)}
        onClick={() => setDay(value)}>
        <span>{weekdays[index]}</span><strong>{Number(value.slice(8))}/{Number(value.slice(5, 7))}</strong>
      </button>)}
    </div>
    {past && <p className={styles.muted}>Ngày đã qua chỉ để xem. Lịch sử không bị chỉnh sửa.</p>}
    <div className={styles.rows}>
      {ordered(plan.activities).map(item => {
        if (!item.category || item.origin === 'member') return null;
        if (item.completed) return <div key={item.id} className={styles.recordDay}>
          <strong>{item.title}</strong><p className={styles.muted}>{clock(item.start)} · {item.duration} phút · Đã hoàn thành</p>
        </div>;
        const sleep = item.protection === 'sleep';
        return <div key={item.id} className={styles.row} data-issue={overlapping.has(item.id)} data-locked={Boolean(item.adminLock)}>
          <label>Bắt đầu<input type="time" value={clock(item.start)} disabled={past} onChange={event => {
            const value = minutes(event.target.value); if (value !== undefined) update(item.id, { start: value });
          }} /></label>
          <label>Phút<input type="number" min={1} max={sleep ? 900 : 600} value={item.duration} disabled={past}
            onChange={event => update(item.id, { duration: Math.max(1, Math.round(Number(event.target.value) || 1)) })} /></label>
          <label>Hoạt động<input value={item.title} maxLength={100} disabled={past} onChange={event => update(item.id, { title: event.target.value })} /></label>
          <label>Nhóm<select value={item.category ?? ''} disabled={past || sleep} onChange={event => {
            const category = event.target.value as Category; update(item.id, { category, icon: icons[category] });
          }}>
            {!item.category && <option value="">Lịch cá nhân</option>}
            {categories.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
          </select></label>
          <div className={styles.rowActions}>
            <GlassButton onClick={() => setOpen(open === item.id ? undefined : item.id)} aria-expanded={open === item.id}>Chi tiết</GlassButton>
            {!past && !seed && <GlassButton onClick={() => lockActivity(item)} disabled={dirty}
              title={dirty ? 'Lưu thay đổi trước khi khóa' : item.adminLock ? 'Mở khóa' : 'Khóa, BANA không được thay đổi'}
              aria-label={item.adminLock ? `Mở khóa ${item.title}` : `Khóa ${item.title}`}>
              {item.adminLock ? <Lock size={14} /> : <LockOpen size={14} />}</GlassButton>}
            {!past && !sleep && !item.completed && <GlassButton onClick={() => edit({ ...plan, activities: plan.activities.filter(entry => entry.id !== item.id) })}
              aria-label={`Xóa ${item.title}`}><Trash2 size={14} /></GlassButton>}
          </div>
          {open === item.id && <div className={styles.rowMore}>
            {item.category === 'movement' && <>
              <label>Bài tập<input value={item.detail?.exercise ?? ''} maxLength={80} disabled={past} onChange={event => updateDetail(item, { exercise: event.target.value })} /></label>
              <label>Số hiệp<input type="number" min={1} max={20} value={item.detail?.sets ?? ''} disabled={past}
                onChange={event => updateDetail(item, { sets: event.target.value ? Math.min(20, Math.max(1, Math.round(Number(event.target.value)))) : undefined })} /></label>
              <label>Số lần / thời gian<input value={item.detail?.reps ?? ''} maxLength={20} placeholder="10–12 hoặc 40 giây" disabled={past}
                onChange={event => updateDetail(item, { reps: event.target.value })} /></label>
              <label>Cường độ<select value={item.detail?.intensity ?? ''} disabled={past}
                onChange={event => updateDetail(item, { intensity: (event.target.value || undefined) as Intensity | undefined })}>
                <option value="">Chưa đặt</option>{intensities.map(value => <option key={value} value={value}>{intensityLabels[value]}</option>)}
              </select></label>
              <label>Nghỉ giữa hiệp (giây)<input type="number" min={0} max={900} value={item.detail?.restSeconds ?? ''} disabled={past}
                onChange={event => updateDetail(item, { restSeconds: event.target.value ? Math.min(900, Math.max(0, Math.round(Number(event.target.value)))) : undefined })} /></label>
            </>}
            {item.category === 'nutrition' && <>
              <label>Thực đơn<textarea value={item.detail?.menu ?? ''} maxLength={300} disabled={past} onChange={event => updateDetail(item, { menu: event.target.value })} /></label>
              <label>Năng lượng (kcal)<input type="number" min={1} max={5000} value={item.detail?.calories ?? ''} disabled={past}
                onChange={event => updateDetail(item, { calories: event.target.value ? Number(event.target.value) : undefined })} /></label>
              <label>Thành phần dinh dưỡng<input value={item.detail?.nutrients ?? ''} maxLength={220} disabled={past} onChange={event => updateDetail(item, { nutrients: event.target.value })} /></label>
            </>}
            <label>Ghi chú cho thành viên<input value={item.detail?.note ?? ''} maxLength={300} disabled={past} onChange={event => updateDetail(item, { note: event.target.value })} /></label>
            {!past && !sleep && !item.completed && <label>Chuyển sang ngày<select value="" onChange={event => move(item, event.target.value)}>
              <option value="">Giữ ngày này</option>
              {days.filter(value => value !== day && value >= today).map(value => <option key={value} value={value}>{formatDay(value)}</option>)}
            </select></label>}
            {item.adminLock && <p className={styles.muted}>Đang khóa{item.adminLock.until ? ` đến ${new Date(item.adminLock.until).toLocaleString('vi-VN')}` : ' đến khi mở thủ công'}.</p>}
          </div>}
        </div>;
      })}
      {!plan.activities.some(item => item.category && item.origin !== 'member') && <p className={styles.empty}>Ngày này chưa có hoạt động chăm sóc.</p>}
    </div>
    {!past && <div className={styles.actions}>
      <GlassButton onClick={add}><Plus size={14} aria-hidden="true" />Thêm hoạt động</GlassButton>
      {!seed && <label className={styles.muted}>Khóa mới hết hạn lúc (tùy chọn) <input className={styles.input} type="datetime-local" value={lockUntil} onChange={event => setLockUntil(event.target.value)} /></label>}
    </div>}
    <section className={styles.form} aria-label="Thói quen">
      <h3>Thói quen trong ngày</h3>
      {plan.habits.map(habit => <div key={habit.id} className={styles.actions}>
        <input className={styles.input} value={habit.title} maxLength={100} disabled={past || habit.completed} aria-label="Tên thói quen"
          onChange={event => edit({ ...plan, habits: plan.habits.map(entry => entry.id === habit.id ? { ...entry, title: event.target.value } : entry) })} />
        <select className={styles.input} value={habit.category} disabled={past || habit.completed} aria-label="Nhóm thói quen"
          onChange={event => edit({ ...plan, habits: plan.habits.map(entry => entry.id === habit.id ? { ...entry, category: event.target.value as Category } : entry) })}>
          {categories.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </select>
        {!past && !habit.completed && <GlassButton onClick={() => edit({ ...plan, habits: plan.habits.filter(entry => entry.id !== habit.id) })} aria-label={`Bỏ ${habit.title}`}><Trash2 size={14} /></GlassButton>}
      </div>)}
      {!past && <div><GlassButton onClick={() => edit({ ...plan, habits: [...plan.habits, { id: `coach-${crypto.randomUUID().slice(0, 13)}`, title: 'Uống đủ nước', category: 'nutrition', completed: false }] })}>
        <Plus size={14} aria-hidden="true" />Thêm thói quen</GlassButton></div>}
    </section>

    {changedDays.length > 0 && <section className={styles.form} aria-label="Xem trước">
      <h3>Xem trước thay đổi</h3>
      <ul className={styles.diff}>{diff.length ? diff.map(line => <li key={line}>{line}</li>) : <li>Không có khác biệt so với lịch hiện tại.</li>}</ul>
      {errors.length > 0 && <ul className={styles.checks} data-tone="bad" role="alert">{errors.map(text => <li key={text}>{text}</li>)}</ul>}
      {warnings.length > 0 && <ul className={styles.checks} data-tone="warn">{warnings.map(text => <li key={text}>{text}</li>)}</ul>}
      <label>Lý do thay đổi (ghi vào lịch sử phiên bản)<input value={reason} maxLength={300} onChange={event => setReason(event.target.value)} required /></label>
      <div className={styles.actions}>
        <GlassButton className="button-bright" disabled={busy || errors.length > 0} onClick={save}>
          {busy ? 'Đang lưu…' : seed ? 'Duyệt bản đã chỉnh' : 'Lưu và đồng bộ cho thành viên'}</GlassButton>
        <GlassButton disabled={busy} onClick={() => {
          if (!seed && !window.confirm('Bỏ mọi thay đổi chưa lưu?')) return;
          setDraft({}); setReason(''); if (seed) void onSeedDone?.();
        }}>{seed ? 'Đóng' : 'Bỏ thay đổi'}</GlassButton>
      </div>
    </section>}
    {message && <div>
      <p className={message.tone === 'ok' ? styles.ok : styles.error} role={message.tone === 'ok' ? 'status' : 'alert'}>{message.text}</p>
      {message.details && <ul className={styles.checks} data-tone="bad">{message.details.map(text => <li key={text}>{text}</li>)}</ul>}
    </div>}
    <p className={styles.muted}><ArrowUp size={12} aria-hidden="true" /><ArrowDown size={12} aria-hidden="true" /> Đổi giờ bắt đầu để di chuyển; đổi số phút để kéo dài hoặc rút ngắn. Ngủ, bữa ăn và giới hạn vận động luôn được kiểm tra an toàn — khóa không bỏ qua các kiểm tra này.</p>
  </div>;
}
