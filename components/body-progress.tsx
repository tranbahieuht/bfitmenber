'use client';

import { ArrowLeftRight, ChevronDown, Plus, Sparkles, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { angles, bodySummary, bodyWeek, formatWeek, photoLabels, weekNumber, weightsInRange, type PhotoAngle } from '../lib/body';
import { loadPhotos, removePhoto, uploadPhoto, type TimelinePhoto } from '../lib/body-client';
import type { MemberState } from '../lib/member-data';
import { lifeCommand } from '../lib/member-store';
import { GlassButton, GlassSurface } from './glass';
import { PhotoSlot, PhotoTips } from './photo-slot';
import styles from './body.module.css';

const kg = (value?: number) => value === undefined ? '—' : value.toLocaleString('vi-VN', { maximumFractionDigits: 1 });
const signed = (value?: number) => value === undefined ? '—' : `${value > 0 ? '+' : value < 0 ? '−' : ''}${kg(Math.abs(value))}`;
const ratings = [1, 2, 3, 4, 5];
const scales = [
  { key: 'energy', label: 'Năng lượng', low: 'Cạn', high: 'Dồi dào' },
  { key: 'sleepQuality', label: 'Giấc ngủ', low: 'Kém', high: 'Rất tốt' },
  { key: 'programFit', label: 'Chương trình', low: 'Chưa hợp', high: 'Rất hợp' },
] as const;

export function usePhotoTimeline(enabled = true) {
  const [photos, setPhotos] = useState<TimelinePhoto[]>();
  const [error, setError] = useState('');
  async function refresh() {
    const result = await loadPhotos();
    if (result.photos) { setPhotos(result.photos); setError(''); } else setError(result.error ?? '');
  }
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void loadPhotos().then(result => {
      if (!active) return;
      if (result.photos) setPhotos(result.photos); else setError(result.error ?? '');
    });
    // Signed links last five minutes; refresh before they expire.
    const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, 240_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [enabled]);
  function apply(result: { photos?: TimelinePhoto[]; error?: string }) {
    if (result.photos) setPhotos(result.photos);
    return result.error;
  }
  return {
    photos, error, refresh,
    upload: async (angle: PhotoAngle, file: File) => apply(await uploadPhoto(angle, file)),
    remove: async (id: string) => apply(await removePhoto(id)),
  };
}

export function WeightChart({ points, target }: { points: { week: string; kg: number }[]; target?: number }) {
  const [active, setActive] = useState<number>();
  const svg = useRef<SVGSVGElement>(null);
  if (points.length < 2) return <p className={styles.empty}>Cần ít nhất hai lần cân ở hai tuần khác nhau để vẽ xu hướng.</p>;
  const values = [...points.map(point => point.kg), ...(target ? [target] : [])];
  const low = Math.floor(Math.min(...values) - 1);
  const high = Math.ceil(Math.max(...values) + 1);
  const width = 640;
  const height = 220;
  const pad = { left: 38, right: 14, top: 14, bottom: 26 };
  const x = (index: number) => pad.left + index * (width - pad.left - pad.right) / (points.length - 1);
  const y = (value: number) => pad.top + (high - value) * (height - pad.top - pad.bottom) / (high - low);
  const step = Math.max(1, Math.ceil((high - low) / 4));
  const ticks = Array.from({ length: Math.floor((high - low) / step) + 1 }, (_, index) => low + index * step);
  const path = points.map((point, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)},${y(point.kg).toFixed(1)}`).join(' ');
  const shown = active ?? points.length - 1;
  const labelEvery = Math.ceil(points.length / 6);
  function locate(clientX: number) {
    const box = svg.current?.getBoundingClientRect();
    if (!box) return;
    const ratio = (clientX - box.left) / box.width * width;
    setActive(Math.max(0, Math.min(points.length - 1, Math.round((ratio - pad.left) / ((width - pad.left - pad.right) / (points.length - 1))))));
  }
  return <div className={styles.chartWrap}>
    <svg ref={svg} className={styles.chart} viewBox={`0 0 ${width} ${height}`} role="img"
      aria-label={`Cân nặng theo tuần, từ ${kg(points[0].kg)} đến ${kg(points.at(-1)!.kg)} kg`}
      onPointerMove={event => locate(event.clientX)} onPointerLeave={() => setActive(undefined)}
      tabIndex={0} onKeyDown={event => {
        if (event.key === 'ArrowLeft') setActive(Math.max(0, shown - 1));
        if (event.key === 'ArrowRight') setActive(Math.min(points.length - 1, shown + 1));
      }}>
      {ticks.map(tick => <g key={tick}><line className={styles.grid} x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} />
        <text className={styles.axis} x={pad.left - 8} y={y(tick) + 4} textAnchor="end">{tick}</text></g>)}
      {target !== undefined && <g><line className={styles.target} x1={pad.left} x2={width - pad.right} y1={y(target)} y2={y(target)} />
        <text className={styles.axis} x={width - pad.right} y={y(target) - 6} textAnchor="end">Mục tiêu {kg(target)}</text></g>}
      <path className={styles.area} d={`${path} L${x(points.length - 1)},${height - pad.bottom} L${x(0)},${height - pad.bottom} Z`} />
      <path className={styles.line} d={path} />
      {points.map((point, index) => index % labelEvery === 0 || index === points.length - 1
        ? <text key={point.week} className={styles.axis} x={x(index)} y={height - 7} textAnchor="middle">{Number(point.week.slice(8))}/{Number(point.week.slice(5, 7))}</text> : null)}
      <line className={styles.crosshair} x1={x(shown)} x2={x(shown)} y1={pad.top} y2={height - pad.bottom} />
      <circle className={styles.dot} cx={x(shown)} cy={y(points[shown].kg)} r="5" />
    </svg>
    <p className={styles.readout} aria-live="polite">Tuần {formatWeek(points[shown].week)} · <strong>{kg(points[shown].kg)} kg</strong></p>
  </div>;
}

export function Compare({ photos, onClose }: { photos: TimelinePhoto[]; onClose: () => void }) {
  const weeks = [...new Set(photos.map(photo => photo.week))].sort();
  const [angle, setAngle] = useState<PhotoAngle>('front');
  const [first, setFirst] = useState(weeks[0]);
  const [second, setSecond] = useState(weeks.at(-1)!);
  const pick = (week: string) => photos.find(photo => photo.week === week && photo.angle === angle);
  return <GlassSurface className={styles.compare} aria-labelledby="compare-title">
    <header><h3 id="compare-title">So sánh</h3>
      <div className="agenda-filter" role="group" aria-label="Góc chụp">{angles.map(value =>
        <button type="button" key={value} aria-pressed={angle === value} onClick={() => setAngle(value)}>{photoLabels[value]}</button>)}</div>
      <GlassButton aria-label="Đóng so sánh" onClick={onClose}><X size={16} /></GlassButton></header>
    <div className={styles.compareGrid}>{[[first, setFirst], [second, setSecond]].map(([week, set], index) => {
      const photo = pick(week as string);
      return <figure key={index}>
        <select aria-label={index ? 'Tuần sau' : 'Tuần trước'} value={week as string} onChange={event => (set as (value: string) => void)(event.target.value)}>
          {weeks.map(value => <option key={value} value={value}>{formatWeek(value)}</option>)}
        </select>
        <div className={styles.frame}>{photo ? <img src={photo.url} alt={`${photoLabels[angle]} tuần ${formatWeek(photo.week)}`} referrerPolicy="no-referrer" />
          : <p className={styles.empty}>Tuần này chưa có ảnh {photoLabels[angle].toLowerCase()}.</p>}</div>
      </figure>;
    })}</div>
  </GlassSurface>;
}

function CheckInDialog({ member, onClose, timeline }: { member: MemberState; onClose: () => void; timeline: ReturnType<typeof usePhotoTimeline> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const week = bodyWeek();
  const current = member.body?.weeks?.[week];
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ text: string; failed?: boolean }>();
  const [dirty, setDirty] = useState(false);
  const photo = (angle: PhotoAngle) => timeline.photos?.find(item => item.week === week && item.angle === angle);
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const values: Record<string, number | string> = {};
    const weight = String(data.get('weightKg') ?? '').replace(',', '.').trim();
    if (weight) values.weightKg = Math.round(Number(weight) * 10) / 10;
    for (const { key } of scales) if (data.get(key)) values[key] = Number(data.get(key));
    for (const key of ['difficulty', 'note']) {
      const text = String(data.get(key) ?? '').trim();
      if (text && text !== (current?.[key as 'note'] ?? '')) values[key] = text;
    }
    if (values.weightKg !== undefined && (!Number.isFinite(values.weightKg as number) || (values.weightKg as number) < 25 || (values.weightKg as number) > 350)) {
      setResult({ text: 'Nhập cân nặng từ 25 đến 350 kg.', failed: true });
      return;
    }
    if (!Object.keys(values).length) {
      setResult({ text: 'Thêm ít nhất một thông tin, hoặc chỉ tải ảnh ở trên — ảnh đã được lưu riêng.', failed: true });
      return;
    }
    setSaving(true);
    const saved = await lifeCommand({ type: 'body.checkin', values });
    setSaving(false);
    if (!saved || saved.issue) { setResult({ text: saved?.issue ?? 'Chưa lưu được. Hãy thử lại.', failed: true }); return; }
    setDirty(false);
    const review = saved.account?.state.body?.weeks?.[week]?.review;
    setResult({ text: review ? `Đã lưu. ${review.findings[0]}` : 'Đã lưu tiến trình tuần này.' });
  }
  return <dialog ref={dialog} className={styles.dialog} aria-labelledby="checkin-title" onClose={onClose}
    onCancel={event => { if (dirty && !window.confirm('Bạn có thay đổi chưa lưu. Đóng mà không lưu?')) event.preventDefault(); }}>
    <form className={styles.sheet} onSubmit={save} onInput={() => setDirty(true)}>
      <header><div><p className={styles.kicker}>Tuần {formatWeek(week)}</p><h2 id="checkin-title">Cập nhật tiến trình</h2></div>
        <GlassButton aria-label="Đóng" onClick={() => {
          if (!dirty || window.confirm('Bạn có thay đổi chưa lưu. Đóng mà không lưu?')) dialog.current?.close();
        }}><X size={18} /></GlassButton></header>
      <label className={styles.weightField}>Cân nặng hiện tại
        <span><input name="weightKg" inputMode="decimal" placeholder={kg(member.life?.profile?.weightKg)} defaultValue={current?.weightKg ?? ''} /> kg</span>
      </label>
      <div className={styles.slots}>{angles.map(angle => <PhotoSlot key={angle} angle={angle} url={photo(angle)?.url}
        onUpload={file => timeline.upload(angle, file)} onDelete={photo(angle) ? () => timeline.remove(photo(angle)!.id) : undefined} />)}</div>
      <PhotoTips />
      {scales.map(({ key, label, low, high }) => <fieldset key={key} className={styles.scale}>
        <legend>{label}</legend>
        <div>{ratings.map(value => <label key={value}><input type="radio" name={key} value={value} defaultChecked={current?.[key] === value} />
          <span>{value}</span></label>)}</div>
        <small><span>{low}</span><span>{high}</span></small>
      </fieldset>)}
      <label>Khó khăn trong tuần<textarea name="difficulty" rows={2} maxLength={220} defaultValue={current?.difficulty} /></label>
      <label>Ghi chú cá nhân<textarea name="note" rows={2} maxLength={220} defaultValue={current?.note} /></label>
      <p className={styles.hint}>Mỗi mục đều có thể lưu riêng. Cập nhật lại trong tuần sẽ thay bản ghi của tuần này.</p>
      {result && <p role={result.failed ? 'alert' : 'status'} className={result.failed ? 'form-error' : styles.saved}>{result.text}</p>}
      <GlassButton type="submit" className="button-bright" disabled={saving}>{saving ? 'Đang lưu…' : 'Lưu tiến trình'}</GlassButton>
    </form>
  </dialog>;
}

export function BodyProgress({ member, today }: { member: MemberState; today: string }) {
  const [range, setRange] = useState<4 | 12 | 'all'>(12);
  const [open, setOpen] = useState(false);
  const [comparing, setComparing] = useState(false);
  const timeline = usePhotoTimeline();
  const week = bodyWeek();
  const summary = useMemo(() => bodySummary(member, today), [member, today]);
  const points = useMemo(() => weightsInRange(member, week, range), [member, week, range]);
  const latest = member.body?.weeks?.[week];
  const review = latest?.review ?? Object.values(member.body?.weeks ?? {}).filter(entry => entry.review).sort((a, b) => b.at - a.at)[0]?.review;
  const weeks = [...new Set(timeline.photos?.map(photo => photo.week))].sort().reverse();
  return <div className={styles.progress}>
    <GlassSurface className={styles.hero} aria-labelledby="body-week">
      <div>
        <p className={styles.kicker}>Tuần {weekNumber(member, week)} · {formatWeek(week)}</p>
        <h2 id="body-week">{latest ? 'Đã cập nhật tuần này' : 'Tuần này của bạn'}</h2>
        {review && <p className={styles.insight}><Sparkles size={16} aria-hidden="true" />{review.findings[0]}</p>}
      </div>
      <GlassButton className="button-bright" onClick={() => setOpen(true)}><Plus size={16} aria-hidden="true" />Cập nhật tiến trình tuần này</GlassButton>
    </GlassSurface>

    <GlassSurface className={styles.card} aria-labelledby="weight-title">
      <header>
        <h2 id="weight-title">Cân nặng</h2>
        <div className="agenda-filter" role="group" aria-label="Khoảng thời gian">
          {([[4, '4 tuần'], [12, '12 tuần'], ['all', 'Toàn bộ']] as const).map(([value, label]) =>
            <button type="button" key={value} aria-pressed={range === value} onClick={() => setRange(value)}>{label}</button>)}
        </div>
      </header>
      <dl className={styles.stats}>
        <div><dt>Ban đầu</dt><dd>{kg(summary.starting)}<small> kg</small></dd></div>
        <div><dt>Hiện tại</dt><dd>{kg(summary.current)}<small> kg</small></dd></div>
        <div><dt>Thay đổi</dt><dd>{signed(summary.change)}<small> kg</small></dd></div>
        {summary.target !== undefined && <div><dt>Mục tiêu</dt><dd>{kg(summary.target)}<small> kg</small></dd></div>}
      </dl>
      <WeightChart points={points} target={summary.target} />
      {summary.weights.length > 0 && <details className={styles.history}>
        <summary>Lịch sử cập nhật<ChevronDown size={15} aria-hidden="true" /></summary>
        <table><thead><tr><th scope="col">Tuần</th><th scope="col">Cân nặng</th><th scope="col">Ngày ghi</th></tr></thead>
          <tbody>{[...summary.weights].reverse().map(item => <tr key={`${item.week}-${item.at}`}>
            <td>{formatWeek(item.week)}</td><td>{kg(item.kg)} kg</td><td>{new Date(item.at).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}</td>
          </tr>)}</tbody></table>
      </details>}
      <p className={styles.hint}>Thay đổi được so với mục tiêu riêng của bạn, không phải mọi thay đổi cân nặng đều là đích đến.</p>
    </GlassSurface>

    <GlassSurface className={styles.card} aria-labelledby="timeline-title">
      <header>
        <h2 id="timeline-title">Body Timeline</h2>
        {weeks.length > 1 && <GlassButton onClick={() => setComparing(!comparing)} aria-pressed={comparing}><ArrowLeftRight size={15} aria-hidden="true" />So sánh hai tuần</GlassButton>}
      </header>
      {comparing && timeline.photos && <Compare photos={timeline.photos} onClose={() => setComparing(false)} />}
      {timeline.photos === undefined ? timeline.error ? <p className="form-error" role="alert">{timeline.error}</p>
        : <div className="loading-panel" role="status"><span className="sr-only">Đang tải ảnh</span><i /><i /></div>
        : weeks.length ? <ol className={styles.timeline}>{weeks.map(value => <li key={value}>
          <span>{formatWeek(value)}</span>
          <div>{angles.map(angle => {
            const photo = timeline.photos!.find(item => item.week === value && item.angle === angle);
            return photo ? <img key={angle} src={photo.url} alt={`${photoLabels[angle]} tuần ${formatWeek(value)}`} loading="lazy" onError={() => void timeline.refresh()} />
              : <i key={angle} aria-label={`Chưa có ảnh ${photoLabels[angle].toLowerCase()}`} />;
          })}</div>
        </li>)}</ol> : <p className={styles.empty}>Chưa có ảnh. Ảnh mặt trước và mặt sau mỗi tuần sẽ xếp thành dòng thời gian tại đây.</p>}
    </GlassSurface>
    {open && <CheckInDialog member={member} timeline={timeline} onClose={() => setOpen(false)} />}
  </div>;
}
