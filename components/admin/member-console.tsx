'use client';

import { useState, type FormEvent } from 'react';
import { bmiOf, bodySummary, formatWeek, genderLabels, photoLabels, trainingPlaceLabels, workNatureLabels } from '../../lib/body';
import { activeLocks, coachMode, lockScopeLabels, modeLabels, programModes, type CoachLock } from '../../lib/coach';
import type { MemberState } from '../../lib/member-data';
import { planFor } from '../../lib/member-data';
import { categories, clock, detailSummary, formatDay, mondayOf, ordered, shiftDay, type DayPlan } from '../../lib/plan';
import { GlassButton } from '../glass';
import { adminCall, formatTime } from './admin-client';
import type { LogRow, MemberDetail, Patch, PatchOutcome } from './admin-types';
import { ProgramEditor } from './program-editor';
import styles from './admin.module.css';

const tabs = [
  { id: 'overview', label: 'Tổng quan' }, { id: 'body', label: 'Cơ thể' }, { id: 'schedule', label: 'Lịch trình' },
  { id: 'program', label: 'Chương trình' }, { id: 'progress', label: 'Tiến trình' }, { id: 'bana', label: 'BANA' }, { id: 'activity', label: 'Hoạt động' },
] as const;
type Tab = typeof tabs[number]['id'];
const statusLabels = { active: 'Đang hoạt động', invited: 'Chờ kích hoạt', locked: 'Tạm khóa' } as const;
const outcomeLabels = { ok: 'Thành công', rejected: 'Bị từ chối', error: 'Lỗi', pending: 'Chờ duyệt', info: 'Ghi nhận' } as const;
const outcomeTone = { ok: 'good', rejected: 'warn', error: 'bad', pending: 'info', info: undefined } as const;
const activityLabels = { low: 'Ít vận động', moderate: 'Vừa phải', high: 'Nhiều' } as const;
const experienceLabels = { starting: 'Mới bắt đầu', regular: 'Tập đều đặn', experienced: 'Có kinh nghiệm' } as const;
const scale = ['', 'Rất thấp', 'Thấp', 'Bình thường', 'Tốt', 'Rất tốt'];

interface Coach { id: string; email: string; status: string }

function Field({ label, value }: { label: string; value?: string | number | null }) {
  return <div><dt>{label}</dt><dd>{value === undefined || value === null || value === '' ? '—' : value}</dd></div>;
}

function Logs({ rows, empty }: { rows: LogRow[]; empty: string }) {
  if (!rows.length) return <p className={styles.empty}>{empty}</p>;
  return <div className={styles.scroll}><table className={styles.table}>
    <thead><tr><th>Thời gian</th><th>Nguồn</th><th>Sự kiện</th><th>Kết quả</th><th>Nội dung</th></tr></thead>
    <tbody>{rows.map(row => <tr key={row.id}><td>{formatTime(row.at)}</td><td>{row.source}<br /><small className={styles.muted}>{row.actor}</small></td>
      <td><code>{row.event}</code></td><td><span className={styles.badge} data-tone={outcomeTone[row.outcome]}>{outcomeLabels[row.outcome]}</span></td>
      <td>{row.summary}</td></tr>)}</tbody>
  </table></div>;
}

function DayList({ plan }: { plan: DayPlan }) {
  if (!plan.activities.length) return <p className={styles.empty}>Chưa có hoạt động.</p>;
  return <ul className={styles.list}>{ordered(plan.activities).map(item => <li key={item.id}>
    <span>{clock(item.start)} · {item.title}{item.detail ? ` — ${detailSummary(item.detail)}` : ''}</span>
    <small>{item.duration} phút{item.adminLock ? ' · đã khóa' : item.locked ? ' · cố định' : ''}{item.completed ? ' · đã xong' : item.skipped ? ' · bỏ qua' : ''}</small>
  </li>)}</ul>;
}

export function MemberConsole({ admin, initial, initialLogs, today, coaches, assigned: initialAssigned }: {
  admin: { email: string; role: string }; initial: MemberDetail; initialLogs: LogRow[]; today: string; coaches: Coach[]; assigned: string[];
}) {
  const [detail, setDetail] = useState(initial);
  const [logs, setLogs] = useState(initialLogs);
  const [tab, setTab] = useState<Tab>('overview');
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string }>();
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ id: string; days: Record<string, DayPlan>; summary: string }>();
  const [assigned, setAssigned] = useState(initialAssigned);
  const [invitation, setInvitation] = useState<string>();
  // Lock expiry is evaluated at load and after every change (each change re-renders with a new detail).
  const [now, setNow] = useState(() => Date.now());
  const member = detail.member;
  const state = member.state as MemberState;
  const id = member.id;

  async function refreshLogs() {
    const result = await adminCall<{ logs: LogRow[] }>(`/api/admin/logs?member=${id}`, 'GET');
    if (result.data) setLogs(result.data.logs);
  }

  const patch: Patch = async body => {
    setBusy(true);
    const result = await adminCall<MemberDetail & { warnings?: string[]; invitation?: { delivered: boolean; link?: string }; deleted?: boolean }>(
      `/api/admin/members/${id}`, 'PATCH', body);
    setBusy(false);
    void refreshLogs();
    if (result.error) {
      const fresh = result.body as unknown as MemberDetail | undefined;
      if (result.status === 409 && fresh?.member) setDetail({ member: fresh.member, versions: fresh.versions, photos: fresh.photos });
      return { error: result.error, details: result.details, conflict: result.status === 409 } satisfies PatchOutcome;
    }
    if (result.data?.deleted) { window.location.assign(new URL('/admin/members', window.location.origin)); return {}; }
    const next = { member: result.data!.member, versions: result.data!.versions, photos: result.data!.photos };
    setDetail(next);
    setNow(Date.now());
    return { detail: next, warnings: result.data!.warnings, extra: result.data as unknown as Record<string, unknown> };
  };

  async function run(body: Record<string, unknown>, success: string, confirm?: string) {
    if (confirm && !window.confirm(confirm)) return;
    const result = await patch(body);
    setNotice(result.error ? { tone: 'error', text: result.error } : { tone: 'ok', text: success });
    return result;
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const num = (key: string) => { const text = String(form.get(key) ?? '').trim().replace(',', '.'); return text ? Number(text) : undefined; };
    await run({ action: 'profile', expectedRevision: member.revision, name: String(form.get('name') ?? '').trim(), goal: String(form.get('goal') ?? ''),
      occupation: String(form.get('occupation') ?? ''), movementLimits: String(form.get('limits') ?? ''), instructions: String(form.get('instructions') ?? ''),
      heightCm: num('heightCm'), weightKg: num('weightKg'), guidance: String(form.get('guidance') ?? 'normal') },
    'Đã lưu hồ sơ. Thành viên và BANA dùng thông tin mới từ lần đọc tiếp theo.');
  }

  async function addLock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const until = String(form.get('until') ?? '');
    const result = await run({ action: 'lock.add', expectedRevision: member.revision, scope: form.get('scope'), day: form.get('day'),
      category: form.get('scope') === 'group' ? form.get('category') : undefined, reason: String(form.get('reason') ?? '').trim(),
      ...(until ? { until: Date.parse(until) } : {}) }, 'Đã khóa. BANA sẽ không thay đổi phần này cho tới khi hết hạn hoặc được mở.');
    if (result && !result.error) event.currentTarget?.reset();
  }

  async function assign(coach: Coach, value: boolean) {
    const result = await adminCall('/api/admin/admins', 'POST', { action: 'assign', adminId: coach.id, memberId: id, assigned: value });
    if (result.error) return setNotice({ tone: 'error', text: result.error });
    setAssigned(current => value ? [...current, coach.id] : current.filter(item => item !== coach.id));
    setNotice({ tone: 'ok', text: value ? `Đã phân công ${coach.email}.` : `Đã bỏ phân công ${coach.email}.` });
  }

  const summary = bodySummary(state, today);
  const body = state.body?.profile;
  const life = state.life?.profile;
  const weeks = Object.entries(state.body?.weeks ?? {}).sort(([a], [b]) => b.localeCompare(a));
  const locks = activeLocks(state, now);
  const proposals = [...(state.coach?.proposals ?? [])].sort((a, b) => b.at - a.at);
  const monday = mondayOf(today);
  const weekDays = Array.from({ length: 7 }, (_, index) => shiftDay(monday, index));
  const mode = coachMode(state);

  return <>
    <header className={styles.title}>
      <div><h1>{state.name || member.email}</h1>
        <p>{member.username ? `@${member.username}` : member.email}{member.testAccount ? ' · tài khoản thử nghiệm' : ''} · <span className={styles.badge} data-tone={member.status === 'locked' ? 'bad' : member.status === 'invited' ? 'info' : 'good'}>{statusLabels[member.status]}</span>
          {member.deletionRequestedAt && <> · <span className={styles.badge} data-tone="bad">Yêu cầu xóa {formatTime(member.deletionRequestedAt)}</span></>}</p></div>
      <span className={styles.badge} data-tone="info">Chế độ {mode}</span>
    </header>
    <div className={styles.tabs} role="tablist" aria-label="Hồ sơ thành viên">
      {tabs.map(item => <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} onClick={() => setTab(item.id)}>{item.label}</button>)}
    </div>
    {notice && <p className={notice.tone === 'ok' ? styles.ok : styles.error} role={notice.tone === 'ok' ? 'status' : 'alert'}>{notice.text}</p>}

    {tab === 'overview' && <div className={styles.grid2}>
      <section className={`glass-surface ${styles.panel}`}>
        <h2>Thông tin cá nhân</h2>
        <dl className={styles.kv}>
          <Field label="Ngày sinh" value={body?.birthDate} /><Field label="Tuổi" value={summary.age} />
          <Field label="Giới tính" value={body?.gender && genderLabels[body.gender]} /><Field label="Nghề nghiệp" value={life?.occupation} />
          <Field label="Tính chất công việc" value={body?.workNature && workNatureLabels[body.workNature]} />
          <Field label="Mục tiêu" value={state.profile?.goal} /><Field label="Giờ ngủ" value={state.profile ? `${state.profile.sleepStart} – ${state.profile.sleepEnd}` : undefined} />
          <Field label="Mức vận động hằng ngày" value={life?.activity && activityLabels[life.activity]} /><Field label="Kinh nghiệm" value={life?.experience && experienceLabels[life.experience]} />
          <Field label="Giờ làm việc" value={state.profile ? `${state.profile.workStart} – ${state.profile.workEnd}` : undefined} /><Field label="Trách nhiệm / thói quen" value={life?.responsibilities} />
          <Field label="Giới hạn vận động" value={life?.movementLimits || state.profile?.limits} />
          <Field label="Tạo lúc" value={formatTime(member.createdAt)} />
        </dl>
      </section>
      <section className={`glass-surface ${styles.panel}`}>
        <h2>Tài khoản</h2>
        <p className={styles.muted}>Quản trị viên không thể xem mật khẩu. Thành viên tự đặt mật khẩu qua liên kết một lần.</p>
        <div className={styles.actions}>
          {member.status === 'locked'
            ? <GlassButton disabled={busy} onClick={() => run({ action: 'status', status: 'active' }, 'Đã kích hoạt lại tài khoản.')}>Kích hoạt lại</GlassButton>
            : <GlassButton disabled={busy} onClick={() => run({ action: 'status', status: 'locked' }, 'Đã tạm khóa và kết thúc mọi phiên đăng nhập.', 'Tạm khóa tài khoản này? Thành viên sẽ bị đăng xuất.')}>Tạm khóa</GlassButton>}
          {member.status === 'invited' && <GlassButton disabled={busy} onClick={async () => {
            const result = await run({ action: 'invite' }, 'Đã tạo lời mời mới.');
            const sent = result?.extra?.invitation as { delivered: boolean; link?: string } | undefined;
            if (sent?.link) setInvitation(sent.link.startsWith('#') ? `${window.location.origin}/${sent.link}` : sent.link);
          }}>Gửi lại lời mời</GlassButton>}
          {member.status === 'active' && <GlassButton disabled={busy} onClick={async () => {
            const result = await run({ action: 'reset' }, 'Đã tạo yêu cầu đặt lại mật khẩu.');
            const reset = result?.extra?.reset as { delivered: boolean; link?: string } | undefined;
            if (reset?.delivered) setNotice({ tone: 'ok', text: 'Đã gửi liên kết đặt lại mật khẩu tới email thành viên.' });
            if (reset?.link) setInvitation(reset.link.startsWith('#') ? `${window.location.origin}/${reset.link}` : reset.link);
          }}>Đặt lại mật khẩu</GlassButton>}
          <GlassButton disabled={busy} onClick={() => run({ action: 'deletion', requested: !member.deletionRequestedAt },
            member.deletionRequestedAt ? 'Đã hủy yêu cầu xóa.' : 'Đã ghi nhận yêu cầu xóa.')}>{member.deletionRequestedAt ? 'Hủy yêu cầu xóa' : 'Ghi nhận yêu cầu xóa'}</GlassButton>
          {admin.role === 'owner' && member.deletionRequestedAt && <GlassButton disabled={busy} onClick={async () => {
            const confirmEmail = window.prompt(`Xóa vĩnh viễn tài khoản, ảnh và lịch sử. Nhập email ${member.email} để xác nhận:`);
            if (confirmEmail) await run({ action: 'delete', confirmEmail }, 'Đã xóa tài khoản.');
          }}>Xóa vĩnh viễn</GlassButton>}
        </div>
        {invitation && <div className={styles.secret}><span>Liên kết dùng một lần (hiển thị một lần, gửi riêng cho thành viên để họ tự đặt mật khẩu):</span><code>{invitation}</code></div>}
        {admin.role === 'owner' && <>
          <h3>Người phụ trách</h3>
          {coaches.length ? <ul className={styles.list}>{coaches.map(coach => <li key={coach.id}>
            <span>{coach.email}{coach.status !== 'active' ? ' (đã tắt)' : ''}</span>
            <label className={styles.muted}><input type="checkbox" checked={assigned.includes(coach.id)} onChange={event => assign(coach, event.target.checked)} /> Phụ trách</label>
          </li>)}</ul> : <p className={styles.empty}>Chưa có tài khoản người phụ trách. Tạo trong Cài đặt.</p>}
        </>}
      </section>
      <form className={`glass-surface ${styles.panel} ${styles.form}`} onSubmit={saveProfile} key={member.revision}>
        <h2>Chỉnh hồ sơ và chỉ dẫn cho BANA</h2>
        <div className={styles.fields}>
          <label>Tên hiển thị<input name="name" defaultValue={state.name} required maxLength={40} /></label>
          <label>Nghề nghiệp<input name="occupation" defaultValue={life?.occupation ?? ''} maxLength={220} /></label>
          <label>Chiều cao (cm)<input name="heightCm" inputMode="decimal" defaultValue={life?.heightCm ?? ''} /></label>
          <label>Cân nặng hiện tại (kg)<input name="weightKg" inputMode="decimal" defaultValue={life?.weightKg ?? ''} /></label>
        </div>
        <label>Mục tiêu{state.profile ? '' : ' (thành viên chưa thiết lập chương trình)'}<input name="goal" defaultValue={state.profile?.goal ?? ''} maxLength={220} disabled={!state.profile} /></label>
        <label>Giới hạn vận động / chấn thương do thành viên cung cấp<input name="limits" defaultValue={life?.movementLimits ?? ''} maxLength={220} /></label>
        <label>Nhịp vận động BANA được xếp<select name="guidance" defaultValue={state.coach?.guidance ?? 'normal'}>
          <option value="normal">Theo hồ sơ và mức phục hồi</option><option value="lighter">Giảm cường độ</option><option value="rest">Tạm ngưng xếp vận động</option>
        </select></label>
        <label>Ghi chú của người phụ trách<textarea name="instructions" rows={3} defaultValue={state.coach?.instructions ?? ''} maxLength={600} /></label>
        <p className={styles.muted}>Cân nặng mới được ghi vào lịch sử tuần hiện tại. Mục tiêu cân nặng do thành viên đặt và BANA không tự thay đổi.</p>
        <div className={styles.actions}><GlassButton type="submit" className="button-bright" disabled={busy}>Lưu hồ sơ</GlassButton></div>
      </form>
    </div>}

    {tab === 'body' && <div className={styles.grid2}>
      <section className={`glass-surface ${styles.panel}`}>
        <h2>Hồ sơ cơ thể</h2>
        <dl className={styles.kv}>
          <Field label="Chiều cao" value={summary.height && `${summary.height} cm`} /><Field label="Cân nặng hiện tại" value={summary.current && `${summary.current} kg`} />
          <Field label="Cân nặng ban đầu" value={summary.starting && `${summary.starting} kg`} /><Field label="Mục tiêu" value={summary.target && `${summary.target} kg`} />
          <Field label="Thay đổi" value={summary.change !== undefined ? `${summary.change > 0 ? '+' : ''}${summary.change} kg` : undefined} />
          <Field label="BMI (tham khảo, người trưởng thành)" value={summary.bmi} />
          <Field label="Nơi tập" value={body?.trainingPlace && trainingPlaceLabels[body.trainingPlace]} />
          <Field label="Dụng cụ" value={body?.equipmentNotes || life?.equipment} />
        </dl>
        <p className={styles.muted}>BMI chỉ là chỉ số tham khảo; BFit không suy luận tỷ lệ mỡ hay tình trạng y khoa từ ảnh.</p>
      </section>
      <section className={`glass-surface ${styles.panel}`}>
        <h2>Lịch sử cân nặng</h2>
        {summary.weights.length ? <div className={styles.scroll}><table className={styles.table}>
          <thead><tr><th>Tuần</th><th>Cân nặng</th><th>BMI</th><th>Ghi lúc</th></tr></thead>
          <tbody>{[...summary.weights].reverse().map(entry => <tr key={`${entry.week}-${entry.at}`}><td>{formatWeek(entry.week)}</td><td>{entry.kg} kg</td>
            <td>{summary.age !== undefined && summary.age >= 18 ? bmiOf(entry.kg, summary.height) ?? '—' : '—'}</td><td>{formatTime(entry.at)}</td></tr>)}</tbody>
        </table></div> : <p className={styles.empty}>Chưa có số đo cân nặng.</p>}
      </section>
      <section className={`glass-surface ${styles.panel}`} style={{ gridColumn: '1 / -1' }}>
        <h2>Ảnh tiến trình</h2>
        {!body?.sharePhotos ? <p className={styles.empty}>Thành viên chưa đồng ý chia sẻ ảnh với người phụ trách. Ảnh vẫn được lưu riêng tư cho thành viên.</p>
          : detail.photos.length ? <div className={styles.photos}>{detail.photos.map(photo => <figure key={photo.id}>
            <img src={photo.url} alt={`${photoLabels[photo.angle]} tuần ${formatWeek(photo.week)}`} loading="lazy" referrerPolicy="no-referrer" />
            <figcaption>{photoLabels[photo.angle]} · {formatWeek(photo.week)}</figcaption>
          </figure>)}</div> : <p className={styles.empty}>Chưa có ảnh nào.</p>}
        {body?.sharePhotos && <p className={styles.muted}>Mỗi lần xem ảnh được ghi nhật ký. Liên kết ảnh hết hạn sau 5 phút; tải lại trang để xem tiếp.</p>}
      </section>
    </div>}

    {tab === 'schedule' && <div className={styles.grid2}>
      <section className={`glass-surface ${styles.panel}`} style={{ gridColumn: '1 / -1' }}>
        <h2>TimeLife tuần này ({formatDay(monday)} – {formatDay(shiftDay(monday, 6))})</h2>
        <div className={styles.grid2}>{weekDays.map(day => <div key={day}><h3>{formatDay(day)}{day === today ? ' · hôm nay' : ''}</h3><DayList plan={planFor(state, day)} /></div>)}</div>
        <p className={styles.muted}>Chỉnh sửa, thêm, xóa hoặc dời hoạt động trong tab Chương trình.</p>
      </section>
      <section className={`glass-surface ${styles.panel}`}>
        <h2>Khóa đang áp dụng</h2>
        {locks.length ? <ul className={styles.list}>{locks.map((lock: CoachLock) => <li key={lock.id}>
          <span>{lockScopeLabels[lock.scope]} · {lock.scope === 'week' || lock.scope === 'group' ? `tuần ${formatDay(lock.day)}` : formatDay(lock.day)}
            {lock.category ? ` · ${categories.find(item => item.id === lock.category)?.name}` : ''}<br /><small>{lock.reason} · {lock.until ? `đến ${formatTime(lock.until)}` : 'đến khi mở thủ công'}</small></span>
          <GlassButton disabled={busy} onClick={() => run({ action: 'lock.remove', expectedRevision: member.revision, id: lock.id }, 'Đã mở khóa.')}>Mở khóa</GlassButton>
        </li>)}</ul> : <p className={styles.empty}>Chưa có khóa nào. BANA được tối ưu theo chế độ {mode}.</p>}
      </section>
      <form className={`glass-surface ${styles.panel} ${styles.form}`} onSubmit={addLock}>
        <h2>Khóa ngày, nhóm hoặc tuần</h2>
        <div className={styles.fields}>
          <label>Phạm vi<select name="scope" defaultValue="day">{(['day', 'group', 'week'] as const).map(scope => <option key={scope} value={scope}>{lockScopeLabels[scope]}</option>)}</select></label>
          <label>Ngày<input name="day" type="date" min={today} defaultValue={today} required /></label>
          <label>Nhóm (khi khóa nhóm)<select name="category">{categories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label>Hết hạn (tùy chọn)<input name="until" type="datetime-local" /></label>
        </div>
        <label>Lý do<input name="reason" required minLength={3} maxLength={300} /></label>
        <p className={styles.muted}>Khóa hoạt động riêng lẻ ngay trong trình chỉnh chương trình. Khóa vẫn tuân thủ kiểm tra an toàn.</p>
        <div className={styles.actions}><GlassButton type="submit" className="button-bright" disabled={busy}>Thêm khóa</GlassButton></div>
      </form>
    </div>}

    {tab === 'program' && <>
      <section className={`glass-surface ${styles.panel}`}>
        <h2>Chế độ vận hành</h2>
        <div className={styles.actions} role="radiogroup" aria-label="Chế độ">
          {programModes.map(value => <GlassButton key={value} aria-pressed={mode === value} className={mode === value ? 'button-bright' : ''} disabled={busy || mode === value}
            onClick={() => run({ action: 'mode', expectedRevision: member.revision, mode: value }, `Đã chuyển sang ${value}.`)}>{value}</GlassButton>)}
        </div>
        <p className={styles.muted}>{modeLabels[mode].detail}</p>
      </section>
      <section className={`glass-surface ${styles.panel}`}>
        <h2>Chỉnh chương trình và TimeLife</h2>
        <ProgramEditor key={`${member.revision}`} state={state} revision={member.revision} today={today} patch={patch} />
      </section>
      <section className={`glass-surface ${styles.panel}`}>
        <h2>Lịch sử phiên bản</h2>
        {detail.versions.length ? <div className={styles.scroll}><table className={styles.table}>
          <thead><tr><th>#</th><th>Thời gian</th><th>Nguồn</th><th>Người thực hiện</th><th>Lý do</th><th /></tr></thead>
          <tbody>{detail.versions.map(version => <tr key={version.id}><td>{version.revision}</td><td>{formatTime(version.at)}</td><td>{version.source}</td>
            <td>{version.actor}</td><td>{version.reason}</td>
            <td><GlassButton disabled={busy} onClick={() => {
              const reason = window.prompt('Lý do khôi phục lịch về trước phiên bản này:');
              if (reason && reason.trim().length >= 3) void run({ action: 'version.restore', expectedRevision: member.revision, versionId: version.id, reason: reason.trim() }, 'Đã khôi phục. Thành viên nhận lịch cũ ở lần đồng bộ tiếp theo.');
            }}>Khôi phục bản trước</GlassButton></td></tr>)}</tbody>
        </table></div> : <p className={styles.empty}>Chưa có phiên bản nào. Mỗi lần lưu, duyệt hoặc khôi phục sẽ tạo một phiên bản.</p>}
      </section>
    </>}

    {tab === 'progress' && <section className={`glass-surface ${styles.panel}`}>
      <h2>Cập nhật tiến trình theo tuần</h2>
      {weeks.length ? <div className={styles.scroll}><table className={styles.table}>
        <thead><tr><th>Tuần</th><th>Cân nặng</th><th>Năng lượng</th><th>Giấc ngủ</th><th>Mức phù hợp</th><th>Khó khăn / ghi chú</th><th>Đánh giá BANA</th></tr></thead>
        <tbody>{weeks.map(([week, entry]) => <tr key={week}><td>{formatWeek(week)}</td><td>{entry.weightKg !== undefined ? `${entry.weightKg} kg` : '—'}</td>
          <td>{scale[entry.energy ?? 0] || '—'}</td><td>{scale[entry.sleepQuality ?? 0] || '—'}</td><td>{scale[entry.programFit ?? 0] || '—'}</td>
          <td>{[entry.difficulty, entry.note].filter(Boolean).join(' · ') || '—'}</td>
          <td>{entry.review ? <>{entry.review.findings.join(' ')}<br /><small className={styles.muted}>{entry.review.focus} · {entry.review.status} · {entry.review.action}</small></> : '—'}</td></tr>)}</tbody>
      </table></div> : <p className={styles.empty}>Thành viên chưa cập nhật tiến trình tuần nào.</p>}
    </section>}

    {tab === 'bana' && <>
      <section className={`glass-surface ${styles.panel}`}>
        <header><h2>Đề xuất của BANA</h2>
          <div className={styles.actions}>
            <GlassButton disabled={busy || !state.profile} onClick={() => run({ action: 'bana.regenerate', expectedRevision: member.revision, week: monday }, 'BANA đã tạo bản xem trước cho tuần này.')}>Tạo lại tuần này</GlassButton>
            <GlassButton disabled={busy || !state.profile} onClick={() => run({ action: 'bana.regenerate', expectedRevision: member.revision, week: shiftDay(monday, 7) }, 'BANA đã tạo bản xem trước cho tuần sau.')}>Tạo tuần sau</GlassButton>
          </div>
        </header>
        {!state.profile && <p className={styles.muted}>Thành viên chưa hoàn tất thiết lập ban đầu nên BANA chưa có dữ liệu để xây dựng chương trình.</p>}
        <p className={styles.muted}>Bản xem trước không thay đổi lịch của thành viên cho đến khi được duyệt. Mục đã khóa và mục thành viên tự thêm được giữ nguyên.</p>
        {proposals.length ? proposals.map(proposal => <article key={proposal.id} className={styles.form}>
          <h3>Tuần {formatDay(proposal.week)} · <span className={styles.badge} data-tone={proposal.status === 'pending' ? 'info' : proposal.status === 'approved' ? 'good' : 'warn'}>
            {proposal.status === 'pending' ? 'Chờ duyệt' : proposal.status === 'approved' ? 'Đã duyệt' : 'Đã từ chối'}</span></h3>
          <p className={styles.muted}>{formatTime(proposal.at)} · {proposal.trigger === 'admin' ? 'Yêu cầu bởi người phụ trách' : proposal.trigger === 'weekly-review' ? 'Sau đánh giá tuần' : 'Từ thành viên'}
            {proposal.decidedBy ? ` · ${proposal.decidedBy}` : ''}</p>
          <p>{proposal.summary}</p>
          {proposal.issues.length > 0 && <ul className={styles.checks} data-tone="warn">{proposal.issues.map(text => <li key={text}>{text}</li>)}</ul>}
          {proposal.status === 'pending' && <>
            <details><summary>Xem trước {Object.keys(proposal.days).length} ngày</summary>
              {Object.entries(proposal.days).sort(([a], [b]) => a.localeCompare(b)).map(([day, plan]) => <div key={day}><h3>{formatDay(day)}</h3><DayList plan={plan} /></div>)}
            </details>
            <div className={styles.actions}>
              <GlassButton className="button-bright" disabled={busy} onClick={() => run({ action: 'proposal.decide', expectedRevision: member.revision, id: proposal.id, approve: true }, 'Đã duyệt và áp dụng cho thành viên.')}>Duyệt</GlassButton>
              <GlassButton disabled={busy} onClick={() => setEditing({ id: proposal.id, days: proposal.days, summary: proposal.summary })}>Chỉnh trước khi áp dụng</GlassButton>
              <GlassButton disabled={busy} onClick={() => run({ action: 'proposal.decide', expectedRevision: member.revision, id: proposal.id, approve: false }, 'Đã từ chối. Lịch hiện tại được giữ nguyên.')}>Từ chối</GlassButton>
            </div>
          </>}
          {editing?.id === proposal.id && <ProgramEditor key={`${proposal.id}-${member.revision}`} state={state} revision={member.revision} today={today} patch={patch}
            seed={editing.days} seedLabel="Chỉnh bản đề xuất. Khi duyệt, bản đã chỉnh được kiểm tra an toàn và áp dụng."
            onSeedDone={async (days, reason) => {
              if (!days) { setEditing(undefined); return true; }
              const result = await run({ action: 'proposal.decide', expectedRevision: member.revision, id: proposal.id, approve: true, days, reason }, 'Đã duyệt bản đã chỉnh và áp dụng cho thành viên.');
              if (result && !result.error) setEditing(undefined);
              return Boolean(result && !result.error);
            }} />}
        </article>) : <p className={styles.empty}>Chưa có đề xuất nào.</p>}
      </section>
      <section className={`glass-surface ${styles.panel}`}>
        <h2>Lượt chạy BANA của thành viên</h2>
        <Logs rows={logs.filter(row => row.source === 'BANA')} empty="Chưa có lượt chạy BANA nào được ghi nhận." />
      </section>
    </>}

    {tab === 'activity' && <section className={`glass-surface ${styles.panel}`}>
      <header><h2>Nhật ký hoạt động</h2><GlassButton onClick={refreshLogs}>Làm mới</GlassButton></header>
      <p className={styles.muted}>Hội thoại riêng giữa thành viên và BANA không hiển thị trong khu vực quản trị.</p>
      <Logs rows={logs} empty="Chưa có hoạt động." />
    </section>}
  </>;
}
