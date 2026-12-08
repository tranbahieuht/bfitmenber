import { Sparkles } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { formatDay, progress, shiftDay, type DayPlan } from '../lib/plan';
import { GlassButton, GlassSurface } from './glass';

export function ProgressTrends({ today, planOn, baselineOn, note, onNote }: {
  today: string; planOn: (day: string) => DayPlan; baselineOn: (day: string) => DayPlan | undefined; note?: string; onNote: (note: string) => Promise<boolean>;
}) {
  const [range, setRange] = useState(7);
  const [saving, setSaving] = useState(false);
  const points = Array.from({ length: range }, (_, index) => {
    const day = shiftDay(today, index - range + 1);
    const plan = planOn(day);
    const groups = progress(plan, baselineOn(day)).filter(group =>
      group.percent !== null && (group.done > 0 || plan.observed?.includes(group.id)));
    const done = groups.reduce((sum, group) => sum + group.done, 0);
    const total = groups.reduce((sum, group) => sum + group.total, 0);
    return { day, done, total, rate: total ? Math.round(done * 100 / total) : 0 };
  });
  const tracked = points.filter(point => point.total);
  const completed = tracked.reduce((sum, point) => sum + point.done, 0);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get('note') ?? '').trim();
    setSaving(true);
    await onNote(value);
    setSaving(false);
  }
  return (
    <div className="trend-layout">
      <GlassSurface className="detail-card trend-card" aria-labelledby="trend-title">
        <div className="calendar-heading"><h2 id="trend-title">Nhịp thực hiện kế hoạch</h2>
          <div className="agenda-filter" role="group" aria-label="Khoảng thời gian">
            <button type="button" aria-pressed={range === 7} onClick={() => setRange(7)}>7 ngày</button>
            <button type="button" aria-pressed={range === 30} onClick={() => setRange(30)}>30 ngày</button>
          </div>
        </div>
        {tracked.length ? <div className="trend-chart" style={{ gridTemplateColumns: `repeat(${range}, minmax(0, 1fr))` }}>
          {points.map(({ day, rate, done, total }, index) => <a className="trend-point" href={`#lich-trinh?ngay=${day}`} key={day}
            aria-label={`${formatDay(day, true)}, ${total ? `${done} trên ${total} hoạt động` : 'chưa có ghi nhận'}`}
            title={`${formatDay(day)} · ${total ? `${done}/${total}` : 'trống'}`}>
            <span className="trend-bar" data-recorded={Boolean(total)} style={{ height: total ? `${Math.max(4, rate)}%` : '2px' }} />
            {(range === 7 || index % 6 === 0 || index === range - 1) && <small>{Number(day.slice(8))}</small>}
          </a>)}
        </div> : <p className="trend-empty">Xu hướng sẽ xuất hiện khi bạn có kế hoạch hoặc đánh dấu hoạt động hoàn thành.</p>}
        {tracked.length > 0 && <p className="trend-insight"><Sparkles size={15} aria-hidden="true" />{completed} hoạt động được đánh dấu hoàn thành trong {tracked.length} ngày có ghi nhận.</p>}
      </GlassSurface>
      <GlassSurface className="detail-card reflection-card" aria-labelledby="reflection-title">
        <h2 id="reflection-title">Ghi nhận của bạn</h2>
        <form className="settings-form" onSubmit={save} key={note ?? ''}>
          <label htmlFor="reflection-note">Điều gì đã phù hợp với bạn hôm nay?</label>
          <textarea id="reflection-note" name="note" rows={3} maxLength={220} defaultValue={note} />
          <GlassButton type="submit" disabled={saving}>{saving ? 'Đang lưu…' : 'Lưu ghi nhận'}</GlassButton>
        </form>
      </GlassSurface>
    </div>
  );
}
