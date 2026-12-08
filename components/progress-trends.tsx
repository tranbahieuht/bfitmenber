import { ChevronDown, ChevronRight, MessageCircle, Sparkles } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { journeyDetail, journeySummary } from '../lib/journey';
import type { CheckInValues } from '../lib/life-data';
import type { MemberState } from '../lib/member-data';
import { lifeCommand } from '../lib/member-store';
import { formatDay, type Category } from '../lib/plan';
import { GlassButton, GlassSurface } from './glass';
import { categoryIcons } from './icons';
import { ProgressRing } from './plan-progress';
import styles from './journey.module.css';

const checkFields = [
  { key: 'energy', label: 'Năng lượng', low: 'Cạn sức', high: 'Tràn năng lượng' },
  { key: 'mood', label: 'Tâm trạng', low: 'Không tốt', high: 'Rất tốt' },
  { key: 'fatigue', label: 'Mệt mỏi', low: 'Không mệt', high: 'Rất mệt' },
  { key: 'programFit', label: 'Chương trình phù hợp', low: 'Chưa phù hợp', high: 'Rất phù hợp' },
] as const;

export function ProgressTrends({ today, member }: { today: string; member: MemberState }) {
  const [range, setRange] = useState<7 | 30>(7);
  const [selected, setSelected] = useState(today);
  const [pillar, setPillar] = useState<Category>();
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState('');
  const [failed, setFailed] = useState(false);
  const { points, current, groups, insight } = useMemo(() => journeySummary(member, today, range), [member, today, range]);
  const active = points.find(point => point.day === selected) ?? points[points.length - 1];
  const opened = groups.find(group => group.id === pillar);
  const entry = member.life?.checkIns?.[today];
  const items = opened ? journeyDetail(member, active.day, opened.id) : [];

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const values: CheckInValues = {};
    for (const { key } of checkFields) {
      const value = data.get(key);
      if (value) values[key] = Number(value);
    }
    const note = String(data.get('note') ?? '').trim();
    if (!Object.keys(values).length && !note && !member.reflections?.[today]) {
      setFailed(true);
      setResult('Chọn một cảm nhận hoặc viết vài dòng để lưu.');
      return;
    }
    setSaving(true);
    const saved = await lifeCommand({ type: 'check-in', day: today, values: Object.keys(values).length ? values : undefined, note });
    setSaving(false);
    setFailed(!saved || Boolean(saved.issue));
    setResult(saved?.issue ?? (saved ? 'Đã lưu ghi nhận hôm nay.' : 'Chưa lưu được. Hãy thử lại.'));
  }

  return <div className={styles.journey}>
    <GlassSurface className={styles.hero} aria-labelledby="journey-overview">
      <div>
        <p className={styles.kicker}>7 ngày gần đây</p>
        <h2 id="journey-overview">Nhịp sống của bạn</h2>
        <p className={styles.insight}><Sparkles size={17} aria-hidden="true" />{insight}</p>
      </div>
      <div className={styles.stats} aria-label="Tiến độ hôm nay và 7 ngày gần đây">
        <div><strong>{current.percent ?? '—'}{current.percent !== null && '%'}</strong><small>Thực hiện kế hoạch</small></div>
        <div><strong>{current.recorded}<span>/7</span></strong><small>Ngày có ghi nhận</small></div>
      </div>
    </GlassSurface>

    <section className={styles.pillars} aria-labelledby="journey-pillars">
      <h2 id="journey-pillars">Bốn trụ cột</h2>
      <div className={styles.pillarList}>
        {groups.map(group => {
          const Icon = categoryIcons[group.id];
          return <button type="button" key={group.id} data-category={group.id}
            aria-expanded={pillar === group.id} aria-controls={pillar === group.id ? 'journey-pillar-detail' : undefined}
            onClick={() => setPillar(pillar === group.id ? undefined : group.id)}>
            <ProgressRing value={group.percent ?? 0}><Icon size={19} /></ProgressRing>
            <span><strong>{group.name}</strong><small>{group.percent === null ? 'Chưa ghi nhận' : `${group.percent}%`}</small></span>
            <ChevronDown size={15} aria-hidden="true" />
          </button>;
        })}
      </div>
      {opened && <div id="journey-pillar-detail" className={styles.detail}>
        <h3>{opened.name} · {formatDay(active.day)}</h3>
        {items.length ? <ul>{items.map(item => <li key={item.id}>{item.title}<small>{item.completed ? 'Đã ghi nhận' : item.skipped ? 'Đã bỏ qua' : 'Chưa ghi nhận'}</small></li>)}</ul>
          : <p>Ngày này chưa có mục {opened.name.toLowerCase()} trong kế hoạch.</p>}
        <a href={`#suc-khoe?ngay=${active.day}`}>Mở chương trình <ChevronRight size={14} aria-hidden="true" /></a>
      </div>}
    </section>

    <GlassSurface className={styles.chartSurface} aria-labelledby="journey-chart">
      <header>
        <h2 id="journey-chart">Xu hướng thực hiện</h2>
        <div className="agenda-filter" role="group" aria-label="Khoảng thời gian">
          {[7, 30].map(value => <button type="button" key={value} aria-pressed={range === value} onClick={() => setRange(value as 7 | 30)}>{value} ngày</button>)}
        </div>
      </header>
      <div className={styles.chart} data-empty={points.every(point => point.percent === null)}
        style={{ gridTemplateColumns: `repeat(${range}, minmax(0, 1fr))` }}>
        {points.map((point, index) => <button type="button" key={point.day} aria-pressed={active.day === point.day}
          aria-label={`${formatDay(point.day)}, ${point.percent === null ? 'chưa có ghi nhận' : `${point.done}/${point.total} hoạt động`}`}
          onClick={() => setSelected(point.day)} onFocus={() => setSelected(point.day)} onPointerEnter={event => { if (event.pointerType === 'mouse') setSelected(point.day); }}>
          <span className={styles.bar} data-recorded={point.percent !== null} style={{ height: `${Math.max(3, point.percent ?? 0)}%` }} />
          {(range === 7 || index % 6 === 0 || index === range - 1) && <small aria-hidden="true">{Number(point.day.slice(8))}</small>}
        </button>)}
      </div>
      <div className={styles.selectedDay}>
        <span>{formatDay(active.day)} · {active.percent === null ? 'Chưa có ghi nhận' : `${active.done}/${active.total} hoạt động · ${active.percent}%`}</span>
        <a href={`#lich-trinh?ngay=${active.day}`}>Xem lịch <ChevronRight size={14} aria-hidden="true" /></a>
      </div>
    </GlassSurface>

    <details className={styles.checkIn}>
      <summary><MessageCircle size={18} aria-hidden="true" />Hôm nay bạn cảm thấy thế nào?<ChevronDown size={16} aria-hidden="true" /></summary>
      <form className="settings-form" onSubmit={save} key={entry?.at ?? today}>
        <div className={styles.checkFields}>
          {checkFields.map(({ key, label, low, high }) => <label key={key}>{label}
            <select name={key} aria-label={label} defaultValue={entry?.[key] ?? ''}>
              <option value="">Chưa ghi nhận</option><option value="1">1 · {low}</option><option value="2">2</option>
              <option value="3">3 · Vừa</option><option value="4">4</option><option value="5">5 · {high}</option>
            </select>
          </label>)}
        </div>
        <label>Ghi thêm nếu muốn<textarea name="note" rows={2} maxLength={220} defaultValue={member.reflections?.[today]} /></label>
        <div><GlassButton type="submit" disabled={saving}>{saving ? 'Đang lưu…' : 'Lưu ghi nhận'}</GlassButton></div>
      </form>
      {result && <p role={failed ? 'alert' : 'status'}>{result}</p>}
    </details>
  </div>;
}
