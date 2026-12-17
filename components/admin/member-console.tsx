'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { bmiOf, bodySummary, formatWeek, photoLabels } from '../../lib/body';
import { activeLocks, checkPlan, coachMode, lockScopeLabels, modeLabels, programModes, type CoachLock, type CoachProposal } from '../../lib/coach';
import { describeChanges } from './plan-changes';
import { planFor, type MemberState } from '../../lib/member-data';
import { profileFields, profileFieldLabels, type ProfileFields } from '../../lib/member-support';
import { categories, clock, detailSummary, formatDay, mondayOf, ordered, shiftDay, validDay, type DayPlan } from '../../lib/plan';
import { GlassButton } from '../glass';
import { Compare } from '../body-progress';
import { adminCall, formatJoinDate, formatTime } from './admin-client';
import type { LogRow, MemberDetail, Patch, PatchOutcome } from './admin-types';
import { ProgramEditor } from './program-editor';
import { Field, ProfileRecord, ProgramRecord, ProgressRecord, ScheduleRecord } from './member-record-views';
import styles from './admin.module.css';

const tabs = [
  { id: 'overview', label: 'Tổng quan' }, { id: 'schedule', label: 'Lịch trình' }, { id: 'program', label: 'Chương trình' },
  { id: 'progress', label: 'Tiến trình' }, { id: 'profile', label: 'Hồ sơ cá nhân' },
] as const;
type Tab = typeof tabs[number]['id'];
const statusLabels = { active: 'Đang hoạt động', invited: 'Chờ kích hoạt', locked: 'Tạm khóa' } as const;
const outcomeLabels = { ok: 'Thành công', rejected: 'Bị từ chối', error: 'Lỗi', pending: 'Chờ duyệt', info: 'Ghi nhận' } as const;
const outcomeTone = { ok: 'good', rejected: 'warn', error: 'bad', pending: 'info', info: undefined } as const;
const scale = ['', 'Rất thấp', 'Thấp', 'Bình thường', 'Tốt', 'Rất tốt'];

interface Coach { id: string; email: string; status: string }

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

function ProposalDiff({ state, proposal, today, actor }: { state: MemberState; proposal: CoachProposal; today: string; actor: string }) {
  const days = Object.keys(proposal.days).sort();
  const reference = (day: string) => proposal.days[day] ?? planFor(state, day);
  const lines = days.flatMap(day => describeChanges(planFor(state, day), proposal.days[day])
    .map(change => `${formatDay(day)} · ${change}`));
  const errors = days.flatMap(day => checkPlan(state, day, proposal.days[day], planFor(state, day), today,
    reference(shiftDay(day, -1)), reference(shiftDay(day, 1))).errors.map(error => `${formatDay(day)} · ${error}`));
  return <div className={styles.comparison}>
    <strong>Trước và sau · {lines.length} thay đổi</strong>
    {lines.length ? <ul className={styles.diff}>{lines.slice(0, 4).map((line, index) => <li key={index}>{line}</li>)}</ul>
      : <p className={styles.muted}>Giờ và hoạt động giữ nguyên so với lịch hiện tại.</p>}
    {lines.length > 4 && <details><summary>Xem thêm {lines.length - 4} thay đổi</summary>
      <ul className={styles.diff}>{lines.slice(4).map((line, index) => <li key={index}>{line}</li>)}</ul></details>}
    {errors.length > 0 && <ul className={styles.checks} data-tone="bad">{errors.map((error, index) => <li key={index}>{error}</li>)}</ul>}
    <span className={styles.muted}>Người duyệt · {actor}</span>
  </div>;
}

export function MemberConsole({ admin, initial, initialLogs, today, coaches, assigned: initialAssigned }: {
  admin: { id: string; email: string; role: string }; initial: MemberDetail; initialLogs: LogRow[]; today: string; coaches: Coach[]; assigned: string[];
}) {
  const [detail, setDetail] = useState(initial);
  const [logs, setLogs] = useState(initialLogs);
  const params = useSearchParams();
  const tab = tabs.find(item => item.id === params.get('tab'))?.id ?? 'overview';
  const selectedDay = params.get('day');
  const back = new URLSearchParams();
  for (const key of ['loc', 'coach', 'sort']) if (params.has(key)) back.set(key, params.get(key)!);
  function setTab(value: Tab) {
    const next = new URLSearchParams(params);
    next.set('tab', value);
    window.history.replaceState(null, '', `?${next}`);
  }
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string }>();
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ id: string; days: Record<string, DayPlan>; summary: string }>();
  const [assigned, setAssigned] = useState(initialAssigned);
  const [invitation, setInvitation] = useState<string>();
  const [comparing, setComparing] = useState(false);
  // Lock expiry is evaluated at load and after every change (each change re-renders with a new detail).
  const [now, setNow] = useState(() => Date.now());
  const member = detail.member;
  const state = member.state as MemberState;
  const id = member.id;
  const shareCare = Boolean(state.support?.shareCare);

  useEffect(() => {
    let disposed = false;
    async function checkSharing() {
      if (document.visibilityState !== 'visible') return;
      const result = await adminCall<{ shareCare: boolean; sharePhotos: boolean; adminId: string; status: string }>(`/api/admin/members/${id}?sharing=1`, 'GET');
      if (disposed) return;
      if (result.status === 403 || result.status === 404 || result.data && result.data.adminId !== admin.id) {
        window.location.replace('/admin/members');
      } else if (result.data && (shareCare !== result.data.shareCare || detail.sharePhotos !== result.data.sharePhotos ||
        member.status !== result.data.status)) window.location.reload();
      else setNow(Date.now());
    }
    void checkSharing();
    const timer = window.setInterval(checkSharing, 15_000);
    window.addEventListener('focus', checkSharing);
    document.addEventListener('visibilitychange', checkSharing);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', checkSharing);
      document.removeEventListener('visibilitychange', checkSharing);
    };
  }, [admin.id, id, shareCare, detail.sharePhotos, member.status]);

  async function refreshLogs() {
    const result = await adminCall<{ logs: LogRow[] }>(`/api/admin/logs?member=${id}`, 'GET');
    if (result.data) setLogs(result.data.logs);
  }

  const patch: Patch = async body => {
    if (busy) return { error: 'Hãy chờ thao tác vừa rồi hoàn tất.' };
    setBusy(true);
    setInvitation(undefined);
    const result = await adminCall<MemberDetail & { warnings?: string[]; invitation?: { delivered: boolean; link?: string }; deleted?: boolean }>(
      `/api/admin/members/${id}`, 'PATCH', body);
    setBusy(false);
    if (result.status === 404) window.location.replace('/admin/members');
    if (result.status === 403) window.location.reload();
    if (body.action === 'status') setLogs([]);
    if (!result.data?.deleted) void refreshLogs();
    if (result.error) {
      const fresh = result.body as unknown as MemberDetail | undefined;
      if (result.status === 409 && fresh?.member) setDetail({ member: fresh.member, versions: fresh.versions, photos: fresh.photos, sharePhotos: fresh.sharePhotos });
      return { error: result.error, details: result.details, conflict: result.status === 409 } satisfies PatchOutcome;
    }
    if (result.data?.deleted) { window.location.assign(new URL('/admin/members', window.location.origin)); return {}; }
    if (!result.data?.member) return { error: 'Chưa xác nhận được thay đổi. Hãy tải lại hồ sơ để kiểm tra.' };
    const next = { member: result.data!.member, versions: result.data!.versions, photos: result.data!.photos, sharePhotos: result.data!.sharePhotos };
    setDetail(next);
    setNow(Date.now());
    return { detail: next, warnings: result.data!.warnings, extra: result.data as unknown as Record<string, unknown> };
  };

  async function run(body: Record<string, unknown>, success: string, confirm?: string) {
    if (confirm && !window.confirm(confirm)) return;
    const result = await patch(body);
    setNotice(result.error ? { tone: 'error', text: [result.error, ...(result.details ?? [])].join(' ') } : { tone: 'ok', text: [success, ...(result.warnings ?? [])].join(' ') });
    return result;
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const before = profileFields(state);
    const fields = Object.fromEntries((Object.keys(profileFieldLabels) as (keyof ProfileFields)[]).flatMap(key => {
      if (!form.has(key)) return [];
      const raw = String(form.get(key)).trim();
      const value = key === 'heightCm' || key === 'weightKg' ? (raw ? Number(raw.replace(',', '.')) : undefined) : raw;
      return value !== undefined && value !== (before[key] ?? '') ? [[key, value]] : [];
    }));
    await run({ action: 'profile.request', expectedRevision: member.revision, reason: form.get('reason'), fields }, 'Đã gửi đề xuất để thành viên xác nhận.');
  }

  async function addLock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    const until = String(form.get('until') ?? '');
    const result = await run({ action: 'lock.add', expectedRevision: member.revision, scope: form.get('scope'), day: form.get('day'),
      category: form.get('scope') === 'group' ? form.get('category') : undefined, reason: String(form.get('reason') ?? '').trim(),
      ...(until ? { until: Date.parse(until) } : {}) }, 'Đã khóa. BANA sẽ không thay đổi phần này cho tới khi hết hạn hoặc được mở.');
    if (result && !result.error) element.reset();
  }

  async function assign(coach: Coach, value: boolean) {
    if (busy) return;
    setBusy(true);
    const result = await adminCall('/api/admin/admins', 'POST', { action: 'assign', adminId: coach.id, memberId: id, assigned: value });
    setBusy(false);
    if (result.error) return setNotice({ tone: 'error', text: result.error });
    setAssigned(current => value ? [...current, coach.id] : current.filter(item => item !== coach.id));
    setNotice({ tone: 'ok', text: value ? `Đã phân công ${coach.email}.` : `Đã bỏ phân công ${coach.email}.` });
  }

  const summary = bodySummary(state, today);
  const weeks = Object.entries(state.body?.weeks ?? {}).sort(([a], [b]) => b.localeCompare(a));
  const locks = activeLocks(state, now);
  const proposals = [...(state.coach?.proposals ?? [])].sort((a, b) => Number(b.status === 'pending') - Number(a.status === 'pending') || a.at - b.at);
  const monday = mondayOf(today);
  const mode = coachMode(state);

  return <>
    {params.get('from') === 'members' && <Link className={styles.back} href={`/admin/members${back.size ? `?${back}` : ''}`}>← Danh sách thành viên</Link>}
    <header className={styles.title}>
      <div><h1>{state.name || member.email}</h1>
        <p>{member.username ? `@${member.username}` : member.email}{member.testAccount ? ' · tài khoản thử nghiệm' : ''} · <span className={styles.badge} data-tone={member.status === 'locked' ? 'bad' : member.status === 'invited' ? 'info' : 'good'}>{statusLabels[member.status]}</span>
          {member.deletionRequestedAt && <> · <span className={styles.badge} data-tone="bad">Yêu cầu xóa {formatTime(member.deletionRequestedAt)}</span></>}</p></div>
      <span className={styles.badge} data-tone={shareCare ? 'good' : 'info'}>{shareCare ? 'Đã chia sẻ dữ liệu chăm sóc' : 'Chưa chia sẻ dữ liệu chăm sóc'}</span>
    </header>
    <div className={styles.tabs} role="tablist" aria-label="Hồ sơ thành viên">
      {tabs.map((item, index) => <button key={item.id} type="button" id={`member-tab-${item.id}`} role="tab" aria-selected={tab === item.id}
        aria-controls="member-record" tabIndex={tab === item.id ? 0 : -1} onClick={() => setTab(item.id)} onKeyDown={event => {
          const next = event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length
            : event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : undefined;
          if (next === undefined) return;
          event.preventDefault();
          setTab(tabs[next].id);
          document.getElementById(`member-tab-${tabs[next].id}`)?.focus();
        }}>{item.label}</button>)}
    </div>
    {notice && <p className={notice.tone === 'ok' ? styles.ok : styles.error} role={notice.tone === 'ok' ? 'status' : 'alert'}>{notice.text}</p>}

    <div id="member-record" role="tabpanel" aria-labelledby={`member-tab-${tab}`} className={styles.recordPanels}>
    {tab === 'overview' && <div className={styles.grid2}>
      <section className={`glass-surface ${styles.panel}`}>
        <h2>Thông tin tài khoản</h2>
        <dl className={styles.kv}>
          <Field label="Họ và tên" value={state.name} /><Field label="Tên đăng nhập" value={member.username} />
          <Field label="Ngày tham gia" value={member.createdAt ? formatJoinDate(member.createdAt) : undefined} />
          {shareCare && <><Field label="Mục tiêu" value={state.profile?.goal} /><Field label="Chế độ chương trình" value={mode} /></>}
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
          {member.status === 'active' && admin.role === 'owner' && <GlassButton disabled={busy} onClick={async () => {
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
            <label className={styles.muted}><input type="checkbox" disabled={busy || coach.status !== 'active' && !assigned.includes(coach.id)} checked={assigned.includes(coach.id)} onChange={event => assign(coach, event.target.checked)} /> Phụ trách</label>
          </li>)}</ul> : <p className={styles.empty}>Chưa có tài khoản người phụ trách. Tạo trong Cài đặt.</p>}
        </>}
      </section>
      <details className={`glass-surface ${styles.panel} ${styles.full}`}>
        <summary>Nhật ký hoạt động</summary><GlassButton onClick={refreshLogs}>Làm mới nhật ký</GlassButton>
        <Logs rows={logs} empty="Chưa có hoạt động." />
      </details>
    </div>}

    {!shareCare && tab !== 'overview' && <section className={`glass-surface ${styles.panel}`}>
      <p>{member.status === 'locked' ? 'Dữ liệu chăm sóc và ảnh được ẩn trong thời gian tạm khóa.' : 'Thành viên có thể bật chia sẻ dữ liệu chăm sóc trong hồ sơ tài khoản.'}</p>
    </section>}

    {shareCare && tab === 'profile' && <>
      <ProfileRecord state={state} today={today} />
      <form className={`glass-surface ${styles.panel} ${styles.form}`} onSubmit={saveProfile} key={member.revision}>
        <h2>Đề xuất cập nhật hồ sơ</h2>
        <div className={styles.fields}>
          {(Object.keys(profileFieldLabels) as (keyof ProfileFields)[]).map(key => <label key={key}>{profileFieldLabels[key]}
            <input name={key} defaultValue={profileFields(state)[key]} maxLength={key === 'name' ? 40 : 220} required={key === 'name'}
              disabled={key === 'goal' && !state.profile} inputMode={key === 'heightCm' || key === 'weightKg' ? 'decimal' : undefined} /></label>)}
        </div>
        <label>Lý do đề xuất<input name="reason" required minLength={3} maxLength={300} /></label>
        <p className={styles.muted}>Hồ sơ được cập nhật sau khi thành viên xác nhận. Một đề xuất mới sẽ thay thế đề xuất đang chờ.</p>
        {state.support?.profileChange && <p className={styles.badge} data-tone="info">Chờ xác nhận · {formatTime(state.support.profileChange.at)}</p>}
        <div className={styles.actions}><GlassButton type="submit" className="button-bright" disabled={busy}>Gửi đề xuất</GlassButton></div>
      </form>
    </>}

    {tab === 'progress' && <>
      {shareCare && <><ProgressRecord state={state} today={today} />
      <details className={`glass-surface ${styles.panel}`}>
        <summary>Lịch sử cân nặng</summary>
        {summary.weights.length ? <div className={styles.scroll}><table className={styles.table}>
          <thead><tr><th>Tuần</th><th>Cân nặng</th><th>BMI</th><th>Ghi lúc</th></tr></thead>
          <tbody>{[...summary.weights].reverse().map(entry => <tr key={`${entry.week}-${entry.at}`}><td>{formatWeek(entry.week)}</td><td>{entry.kg} kg</td>
            <td>{summary.age !== undefined && summary.age >= 18 ? bmiOf(entry.kg, summary.height) ?? '—' : '—'}</td><td>{formatTime(entry.at)}</td></tr>)}</tbody>
        </table></div> : <p className={styles.empty}>Chưa có số đo cân nặng.</p>}
      </details></>}
      <section className={`glass-surface ${styles.panel}`}>
        <header><h2>Ảnh tiến trình</h2>
          {new Set(detail.photos.map(photo => photo.week)).size > 1 && !comparing && <GlassButton onClick={() => setComparing(true)}>So sánh ảnh theo tuần</GlassButton>}
        </header>
        {!detail.sharePhotos ? <p className={styles.empty}>Thành viên chưa đồng ý chia sẻ ảnh với người phụ trách.</p>
          : detail.photos.length ? <div className={styles.photos}>{detail.photos.map(photo => <figure key={photo.id}>
            <img src={photo.url} alt={`${photoLabels[photo.angle]} tuần ${formatWeek(photo.week)}`} loading="lazy" referrerPolicy="no-referrer" />
            <figcaption>{photoLabels[photo.angle]} · {formatWeek(photo.week)}</figcaption>
          </figure>)}</div> : <p className={styles.empty}>Chưa có ảnh nào.</p>}
        {comparing && detail.photos.length > 0 && <Compare photos={detail.photos} onClose={() => setComparing(false)} />}
      </section>
    </>}

    {shareCare && tab === 'schedule' && <>
      <ScheduleRecord state={state} today={today} initialDay={validDay(selectedDay) ? selectedDay : undefined} />
      <details className={`glass-surface ${styles.panel}`}>
        <summary>Điều chỉnh chương trình của BFit và BANA</summary>
        <Logs rows={logs.filter(row => row.event.startsWith('program.') || row.event.startsWith('timelife.'))} empty="Chưa có điều chỉnh được ghi nhận." />
      </details>
    </>}

    {shareCare && tab === 'program' && <>
      <section className={`glass-surface ${styles.panel}`}>
        <header><h2>Đề xuất của BANA</h2>
          <div className={styles.actions}>
            <GlassButton disabled={busy || !state.profile} onClick={() => run({ action: 'bana.regenerate', expectedRevision: member.revision, week: monday }, 'BANA đã tạo bản xem trước cho tuần này.')}>Tạo lại tuần này</GlassButton>
            <GlassButton disabled={busy || !state.profile} onClick={() => run({ action: 'bana.regenerate', expectedRevision: member.revision, week: shiftDay(monday, 7) }, 'BANA đã tạo bản xem trước cho tuần sau.')}>Tạo tuần sau</GlassButton>
          </div>
        </header>
        {!state.profile && <p className={styles.muted}>Thành viên chưa hoàn tất thiết lập ban đầu nên BANA chưa có dữ liệu để xây dựng chương trình.</p>}
        <p className={styles.muted}>Lịch chỉ đổi sau khi duyệt. BFit kiểm tra lại các khóa và giờ trống khi lưu.</p>
        {proposals.length ? proposals.map(proposal => <article key={proposal.id} className={styles.proposal}>
          <h3>{proposal.trigger === 'schedule' ? formatDay(Object.keys(proposal.days)[0]) : `Tuần ${formatDay(proposal.week)}`} · <span className={styles.badge} data-tone={proposal.status === 'pending' ? 'info' : proposal.status === 'approved' ? 'good' : 'warn'}>
            {proposal.status === 'pending' ? 'Chờ duyệt' : proposal.status === 'approved' ? 'Đã duyệt' : 'Đã từ chối'}</span></h3>
          <p className={styles.muted}>{formatTime(proposal.at)} · {proposal.trigger === 'admin' ? 'Yêu cầu bởi người phụ trách' : proposal.trigger === 'weekly-review' ? 'Sau đánh giá tuần' : 'Từ thành viên'}
            {proposal.decidedBy ? ` · ${proposal.decidedBy} lúc ${formatTime(proposal.decidedAt)}` : ''}</p>
          <p>{proposal.summary}</p>
          {proposal.issues.length > 0 && <ul className={styles.checks} data-tone="warn">{proposal.issues.map(text => <li key={text}>{text}</li>)}</ul>}
          {proposal.status === 'pending' && <>
            <ProposalDiff state={state} proposal={proposal} today={today} actor={admin.email} />
            <details><summary>Xem trước {Object.keys(proposal.days).length} ngày</summary>
              {Object.entries(proposal.days).sort(([a], [b]) => a.localeCompare(b)).map(([day, plan]) => <div key={day}><h3>{formatDay(day)}</h3><DayList plan={plan} /></div>)}
            </details>
            {editing?.id !== proposal.id && <div className={styles.actions}>
              <GlassButton className="button-bright" disabled={busy} onClick={() => run({ action: 'proposal.decide', expectedRevision: member.revision, id: proposal.id, approve: true }, 'Đã duyệt và áp dụng cho thành viên.')}>Duyệt</GlassButton>
              {proposal.trigger !== 'schedule' && <GlassButton disabled={busy} onClick={() => setEditing({ id: proposal.id, days: proposal.days, summary: proposal.summary })}>Chỉnh trước khi áp dụng</GlassButton>}
              <GlassButton disabled={busy} onClick={() => run({ action: 'proposal.decide', expectedRevision: member.revision, id: proposal.id, approve: false }, 'Đã từ chối. Lịch hiện tại được giữ nguyên.')}>Từ chối</GlassButton>
            </div>}
          </>}

          {proposal.status === 'pending' && editing?.id === proposal.id && <ProgramEditor key={`${proposal.id}-${member.revision}`} state={state} revision={member.revision} today={today} patch={patch}
            seed={editing.days} seedLabel="Chỉnh bản đề xuất. Khi duyệt, bản đã chỉnh được kiểm tra an toàn và áp dụng."
            onSeedDone={async (days, reason) => {
              if (!days) { setEditing(undefined); return true; }
              const result = await run({ action: 'proposal.decide', expectedRevision: member.revision, id: proposal.id, approve: true, days, reason }, 'Đã duyệt bản đã chỉnh và áp dụng cho thành viên.');
              if (result && !result.error) setEditing(undefined);
              return Boolean(result && !result.error);
            }} />}
        </article>) : <p className={styles.empty}>Chưa có đề xuất nào.</p>}
      </section>
    </>}

    {shareCare && tab === 'program' && <>
      <ProgramRecord state={state} today={today} />
      <details className={`glass-surface ${styles.panel}`}><summary>Khóa chương trình · {locks.length} đang áp dụng</summary>
      <div className={styles.grid2}>
      <section className={`glass-surface ${styles.panel}`}>
        <h2>Khóa đang áp dụng</h2>
        {locks.length ? <ul className={styles.list}>{locks.map((lock: CoachLock) => <li key={lock.id}>
          <span>{lockScopeLabels[lock.scope]} · {lock.scope === 'week' || lock.scope === 'group' && !lock.singleDay ? `tuần ${formatDay(lock.day)}` : formatDay(lock.day)}
            {lock.activityId && ` · ${planFor(state, lock.day).activities.find(item => item.id === lock.activityId)?.title ?? 'Hoạt động đã thay đổi'}`}
            {lock.category ? ` · ${categories.find(item => item.id === lock.category)?.name}` : ''}<br /><small>{lock.reason} · {lock.by} · {formatTime(lock.at)} · {lock.until ? `đến ${formatTime(lock.until)}` : 'đến khi mở thủ công'}</small></span>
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
      </div></details>

      <details className={`glass-surface ${styles.panel}`}>
        <summary>Chế độ vận hành và chỉ dẫn cho BANA</summary>
        <div className={styles.actions} role="radiogroup" aria-label="Chế độ">
          {programModes.map(value => <GlassButton key={value} aria-pressed={mode === value} className={mode === value ? 'button-bright' : ''} disabled={busy || mode === value}
            onClick={() => run({ action: 'mode', expectedRevision: member.revision, mode: value }, `Đã chuyển sang ${value}.`)}>{value}</GlassButton>)}
        </div>
        <p className={styles.muted}>{modeLabels[mode].detail}</p>
        <form className={styles.form} key={member.revision} onSubmit={event => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          void run({ action: 'guidance', expectedRevision: member.revision, guidance: form.get('guidance'), instructions: form.get('instructions') }, 'Đã lưu chỉ dẫn cho BANA.');
        }}>
          <label>Nhịp vận động<select name="guidance" defaultValue={state.coach?.guidance ?? 'normal'}>
            <option value="normal">Theo hồ sơ và mức phục hồi</option><option value="lighter">Giảm cường độ</option><option value="rest">Tạm ngưng xếp vận động</option>
          </select></label>
          <label>Chỉ dẫn cho BANA<textarea name="instructions" rows={3} defaultValue={state.coach?.instructions ?? ''} maxLength={600} /></label>
          <div><GlassButton type="submit" disabled={busy}>Lưu chỉ dẫn</GlassButton></div>
        </form>
      </details>
      <details className={`glass-surface ${styles.panel}`}>
        <summary>Chỉnh chương trình chăm sóc</summary>
        <ProgramEditor state={state} revision={member.revision} today={today} patch={patch} />
      </details>
      <details className={`glass-surface ${styles.panel}`}>
        <summary>Lịch sử phiên bản</summary>
        {detail.versions.length ? <div className={styles.scroll}><table className={styles.table}>
          <thead><tr><th>#</th><th>Thời gian</th><th>Nguồn</th><th>Người thực hiện</th><th>Lý do</th><th /></tr></thead>
          <tbody>{detail.versions.map(version => <tr key={version.id}><td>{version.revision}</td><td>{formatTime(version.at)}</td><td>{version.source}</td>
            <td>{version.actor}</td><td>{version.reason}</td>
            <td><GlassButton disabled={busy} onClick={() => {
              const reason = window.prompt('Lý do khôi phục lịch về trước phiên bản này:');
              if (reason && reason.trim().length >= 3) void run({ action: 'version.restore', expectedRevision: member.revision, versionId: version.id, reason: reason.trim() }, 'Đã khôi phục. Thành viên nhận lịch cũ ở lần đồng bộ tiếp theo.');
            }}>Khôi phục bản trước</GlassButton></td></tr>)}</tbody>
        </table></div> : <p className={styles.empty}>Chưa có phiên bản nào. Mỗi lần lưu, duyệt hoặc khôi phục sẽ tạo một phiên bản.</p>}
      </details>
    </>}

    {shareCare && tab === 'progress' && <><section className={`glass-surface ${styles.panel}`}>
      <h2>Cập nhật tiến trình theo tuần</h2>
      {weeks.length ? <div className={styles.scroll}><table className={styles.table}>
        <thead><tr><th>Tuần</th><th>Cân nặng</th><th>Năng lượng</th><th>Giấc ngủ</th><th>Mức phù hợp</th><th>Khó khăn / ghi chú</th><th>Đánh giá BANA</th></tr></thead>
        <tbody>{weeks.map(([week, entry]) => <tr key={week}><td>{formatWeek(week)}</td><td>{entry.weightKg !== undefined ? `${entry.weightKg} kg` : '—'}</td>
          <td>{scale[entry.energy ?? 0] || '—'}</td><td>{scale[entry.sleepQuality ?? 0] || '—'}</td><td>{scale[entry.programFit ?? 0] || '—'}</td>
          <td>{[entry.difficulty, entry.note].filter(Boolean).join(' · ') || '—'}</td>
          <td>{entry.review ? <>{entry.review.findings.join(' ')}<br /><small className={styles.muted}>
            {{ keep: 'Giữ nhịp', lighter: 'Giảm nhịp', rest: 'Ưu tiên nghỉ' }[entry.review.focus]} · {{ steady: 'Ổn định', watch: 'Theo dõi', support: 'Cần hỗ trợ' }[entry.review.status]} · {{ 'next-week': 'Áp dụng từ tuần tới', 'pending-admin': 'Chờ duyệt', none: 'Giữ lịch', rebuilt: 'Đã điều chỉnh' }[entry.review.action]}
          </small></> : '—'}</td></tr>)}</tbody>
      </table></div> : <p className={styles.empty}>Thành viên chưa cập nhật tiến trình tuần nào.</p>}
    </section>
    <section className={`glass-surface ${styles.panel}`}>
      <h2>Ghi chú chuyên môn</h2>
      <form className={styles.form} onSubmit={async event => {
        event.preventDefault();
        const element = event.currentTarget;
        const result = await run({ action: 'support.note', expectedRevision: member.revision, text: new FormData(element).get('note') }, 'Đã gửi hướng dẫn đến hồ sơ của thành viên.');
        if (result && !result.error) element.reset();
      }}>
        <label>Hướng dẫn gửi thành viên<textarea name="note" rows={3} required minLength={3} maxLength={800} /></label>
        <div><GlassButton type="submit" className="button-bright" disabled={busy}>Gửi hướng dẫn</GlassButton></div>
      </form>
      {state.support?.notes?.length ? <ul className={styles.list}>{state.support.notes.map(note => <li key={note.id}>{note.text}<small>{formatTime(note.at)}</small></li>)}</ul>
        : <p className={styles.empty}>Chưa có hướng dẫn đã gửi.</p>}
    </section></>}
    </div>
  </>;
}
