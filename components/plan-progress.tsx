import { ArrowUpRight } from 'lucide-react';
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from 'motion/react';
import { useEffect } from 'react';
import { progress, type DayPlan } from '../lib/plan';
import { GlassSurface } from './glass';
import { categoryIcons } from './icons';
import { timing } from './member-motion';

const circumference = 2 * Math.PI * 43;

export function ProgressRing({ value, children }: { value: number; children: React.ReactNode }) {
  const reduced = useReducedMotion();
  return (
    <div className="progress-ring" aria-hidden="true">
      <svg viewBox="0 0 100 100" fill="none">
        <circle cx="50" cy="50" r="43" className="ring-track" />
        <motion.circle cx="50" cy="50" r="43" className="ring-meter" transform="rotate(-90 50 50)"
          strokeDasharray={circumference} initial={false} animate={{ strokeDashoffset: circumference * (1 - value / 100), opacity: value ? 1 : 0 }}
          transition={{ duration: reduced ? 0 : timing.layout, ease: timing.ease }} />
      </svg>
      {children}
    </div>
  );
}

function Percent({ value }: { value: number }) {
  const number = useMotionValue(value);
  const formatted = useTransform(number, current => `${Math.round(current)}%`);
  const reduced = useReducedMotion();
  useEffect(() => {
    if (reduced || document.hidden) {
      number.jump(value);
      return;
    }
    const animation = animate(number, value, { duration: timing.layout, ease: timing.ease });
    return () => animation.stop();
  }, [number, reduced, value]);
  return <><motion.span aria-hidden="true">{formatted}</motion.span><span className="sr-only">{value}%</span></>;
}

export function PlanProgress({ plan, baseline, full = false, isToday = true }: { plan: DayPlan; baseline?: DayPlan; full?: boolean; isToday?: boolean }) {
  const groups = progress(plan, baseline);
  return (
    <GlassSurface className={`progress-panel ${full ? 'progress-full' : 'progress-compact'}`} aria-label={isToday ? 'Tiến độ hôm nay' : 'Tiến độ ngày mai'}>
      {full && <div className="progress-overview">
        <h2>{isToday ? 'Hôm nay' : 'Ngày mai'}</h2>
        <p>Theo kế hoạch đã duyệt</p>
      </div>}
      <div className="progress-groups">
        {groups.map(({ id, name, done, percent, total, adjusted }) => {
          const Icon = categoryIcons[id];
          const content = <>
              <ProgressRing value={percent ?? 0}><Icon size={22} strokeWidth={1.6} /></ProgressRing>
              <div className="progress-copy">
                <span className="progress-name">{name}</span>
                <strong>{percent === null ? <><span aria-hidden="true">—</span><span className="sr-only">Chưa có tỷ lệ</span></> : <Percent value={percent} />}</strong>
                {full && <p>{!total ? 'Không có kế hoạch' : percent === null ? 'Chưa có ghi nhận' : `${done} / ${total} đã hoàn thành`}{adjusted ? ` · ${adjusted} mục điều chỉnh` : ''}</p>}
              </div>
            </>;
          return full ? <div className="progress-group" key={id}>{content}</div>
            : <a className="progress-group" href="#tien-do" key={id}>{content}<ArrowUpRight className="progress-arrow" size={15} aria-hidden="true" /></a>;
        })}
      </div>
    </GlassSurface>
  );
}
