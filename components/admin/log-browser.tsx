'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { GlassButton } from '../glass';
import { adminCall, formatTime } from './admin-client';
import type { LogRow } from './admin-types';
import styles from './admin.module.css';

const outcomeLabels = { ok: 'Thành công', rejected: 'Bị từ chối', error: 'Lỗi', pending: 'Chờ duyệt', info: 'Ghi nhận' } as const;
const outcomeTone = { ok: 'good', rejected: 'warn', error: 'bad', pending: 'info', info: undefined } as const;

export function LogBrowser({ initial, names, source: fixedSource, outcome: initialOutcome = '' }: {
  initial: LogRow[]; names: Record<string, string>; source?: LogRow['source']; outcome?: string;
}) {
  const [rows, setRows] = useState(initial);
  const [source, setSource] = useState<string>(fixedSource ?? '');
  const [outcome, setOutcome] = useState(initialOutcome);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [more, setMore] = useState(initial.length >= 100);

  const latest = useRef(0);
  async function load(next: { source?: string; outcome?: string }, before?: LogRow) {
    const request = ++latest.current;
    if (!before) { setRows([]); setMore(false); }
    setBusy(true);
    setError('');
    const params = new URLSearchParams(Object.entries({ source: next.source ?? source, outcome: next.outcome ?? outcome,
      before: before ? String(before.at) : '', beforeId: before?.id ?? '' }).filter(([, value]) => value));
    const result = await adminCall<{ logs: LogRow[] }>(`/api/admin/logs?${params}`, 'GET');
    if (request !== latest.current) return;
    setBusy(false);
    if (!result.data) return setError(result.error ?? 'Chưa tải được nhật ký.');
    setRows(current => before ? [...current, ...result.data!.logs] : result.data!.logs);
    setMore(result.data.logs.length >= 100);
  }

  return <section className={`glass-surface ${styles.panel}`}>
    <div className={styles.toolbar}>
      {!fixedSource && <select value={source} aria-label="Nguồn" onChange={event => { setSource(event.target.value); void load({ source: event.target.value }); }}>
        <option value="">Mọi nguồn</option><option value="MEMBER">MEMBER</option><option value="BANA">BANA</option><option value="ADMIN">ADMIN</option>
      </select>}
      <select value={outcome} aria-label="Kết quả" onChange={event => { setOutcome(event.target.value); void load({ outcome: event.target.value }); }}>
        <option value="">Mọi kết quả</option>{Object.entries(outcomeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <GlassButton disabled={busy} onClick={() => load({})}>Làm mới</GlassButton>
    </div>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {rows.length ? <div className={styles.scroll}><table className={styles.table}>
      <thead><tr><th>Thời gian</th><th>Nguồn</th><th>Thành viên</th><th>Sự kiện</th><th>Kết quả</th><th>Nội dung</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.id}><td>{formatTime(row.at)}</td><td>{row.source}<br /><small className={styles.muted}>{row.actor}</small></td>
        <td>{row.member_id ? <Link href={`/admin/members/${row.member_id}`}>{names[row.member_id] ?? 'Thành viên'}</Link> : '—'}</td>
        <td><code>{row.event}</code></td><td><span className={styles.badge} data-tone={outcomeTone[row.outcome]}>{outcomeLabels[row.outcome]}</span></td>
        <td>{row.summary}</td></tr>)}</tbody>
    </table></div> : <p className={styles.empty}>{busy ? 'Đang tải…' : 'Không có mục nào khớp bộ lọc.'}</p>}
    {more && <div className={styles.actions}><GlassButton disabled={busy} onClick={() => load({}, rows.at(-1))}>Tải thêm</GlassButton></div>}
  </section>;
}
