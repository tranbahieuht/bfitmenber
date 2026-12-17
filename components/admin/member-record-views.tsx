'use client';

import { useState } from 'react';
import { bodySummary, formatWeek, genderLabels, trainingPlaceLabels, weightsInRange, workNatureLabels } from '../../lib/body';
import { journeyPoint } from '../../lib/journey';
import { foodLabels, lifeGoalLabels } from '../../lib/life-data';
import { planFor, programBaseline, type MemberState } from '../../lib/member-data';
import { nextDayRestCarry } from '../../lib/onboarding';
import { activityKinds, activityKind, clock, detailSummary, formatDay, formatDuration, isSleep, mondayOf, ordered, shiftDay } from '../../lib/plan';
import { periodProgress, programDay, programPeriods } from '../../lib/program';
import { freeSlots, taskActivityId, taskOccurs, unavailableSlots } from '../../lib/timelife';
import { WeightChart } from '../body-progress';
import { GlassButton } from '../glass';
import { formatTime } from './admin-client';
import styles from './admin.module.css';

const taskLabels = { work: 'Làm việc', study: 'Học tập', personal: 'Cá nhân', meeting: 'Họp' };
const feedbackLabels = { partial: 'Hoàn thành một phần', hard: 'Khó', easy: 'Dễ', 'no-time': 'Không có thời gian', dislike: 'Không phù hợp sở thích', tired: 'Mệt', swap: 'Muốn đổi hoạt động' };

export function Field({ label, value }: { label: string; value?: string | number | null }) {
  return <div><dt>{label}</dt><dd>{value === undefined || value === null || value === '' ? 'Chưa cập nhật' : value}</dd></div>;
}

export function ProfileRecord({ state, today }: { state: MemberState; today: string }) {
  const body = state.body?.profile;
  const summary = bodySummary(state, today);
  const life = state.life?.profile;
  const profile = state.profile;
  const latestSleep = Object.entries(state.life?.checkIns ?? {}).filter(([, check]) => check.sleepMinutes !== undefined || check.sleepQuality !== undefined)
    .sort(([a], [b]) => b.localeCompare(a))[0];
  const goal = life?.goal && lifeGoalLabels[life.goal];
  return <section className={`glass-surface ${styles.panel}`}>
    <h2>Hồ sơ do thành viên cung cấp</h2>
    <div className={styles.grid2}>
      <div><h3>Cá nhân và thể chất</h3><dl className={styles.kv}>
        <Field label="Họ và tên" value={state.name} /><Field label="Tuổi" value={summary.age} /><Field label="Ngày sinh" value={body?.birthDate && formatDay(body.birthDate, true)} />
        <Field label="Giới tính" value={body?.gender && genderLabels[body.gender]} /><Field label="Chiều cao" value={summary.height && `${summary.height} cm`} />
        <Field label="Cân nặng ban đầu" value={summary.starting && `${summary.starting} kg`} /><Field label="Cân nặng hiện tại" value={summary.current && `${summary.current} kg`} />
        <Field label="Mục tiêu cá nhân" value={profile?.goal || goal} /><Field label="Cân nặng mục tiêu" value={summary.target && `${summary.target} kg`} />
      </dl></div>
      <div><h3>Công việc và sinh hoạt</h3><dl className={styles.kv}>
        <Field label="Nghề nghiệp" value={life?.occupation} /><Field label="Tính chất công việc" value={body?.workNature && workNatureLabels[body.workNature]} />
        <Field label="Giờ làm việc" value={profile?.workStart && profile.workEnd ? `${profile.workStart} – ${profile.workEnd}` : undefined} />
        <Field label="Thói quen sinh hoạt" value={profile?.routine} /><Field label="Trách nhiệm / lịch cố định" value={[life?.responsibilities, profile?.fixed].filter(Boolean).join(' · ')} />
        <Field label="Di chuyển thường lệ" value={life?.commuteMinutes === undefined ? undefined : `${life.commuteMinutes} phút`} />
        <Field label="Nhịp công việc" value={profile?.rhythm && { fixed: 'Giờ cố định', variable: 'Giờ thay đổi' }[profile.rhythm]} />
        <Field label="Giờ ngủ và thức dậy" value={profile?.sleepStart && profile.sleepEnd ? `${profile.sleepStart} – ${profile.sleepEnd}` : undefined} />
        <Field label="Giấc ngủ ghi nhận gần nhất" value={latestSleep && [formatDay(latestSleep[0]), latestSleep[1].sleepMinutes && formatDuration(latestSleep[1].sleepMinutes),
          latestSleep[1].sleepQuality && `Chất lượng ${latestSleep[1].sleepQuality}/5`].filter(Boolean).join(' · ')} />
      </dl></div>
      <div><h3>Vận động và hồi phục</h3><dl className={styles.kv}>
        <Field label="Mức độ vận động" value={life?.activity && { low: 'Ít vận động', moderate: 'Vừa phải', high: 'Nhiều' }[life.activity]} />
        <Field label="Kinh nghiệm" value={life?.experience && { starting: 'Mới bắt đầu', regular: 'Đã tập đều', experienced: 'Có kinh nghiệm' }[life.experience]} />
        <Field label="Thói quen vận động" value={profile?.movement} /><Field label="Địa điểm tập" value={body?.trainingPlace && trainingPlaceLabels[body.trainingPlace]} />
        <Field label="Dụng cụ" value={body?.equipmentNotes || life?.equipment && { none: 'Không dùng dụng cụ', 'home-weights': 'Tạ tại nhà', gym: 'Thiết bị phòng tập' }[life.equipment]} />
        <Field label="Thời lượng tập ưa thích" value={life?.exerciseMinutes && formatDuration(life.exerciseMinutes)} />
        <Field label="Thời điểm vận động ưa thích" value={life?.movementPreference && { morning: 'Buổi sáng', afternoon: 'Buổi chiều', evening: 'Buổi tối', any: 'Linh hoạt' }[life.movementPreference]} />
        <Field label="Chấn thương và hạn chế sức khỏe do thành viên khai báo" value={[...new Set([life?.movementLimits, profile?.limits].filter(Boolean))].join(' · ')} />
        <Field label="Cách nghỉ ngơi ưa thích" value={life?.downtime} />
      </dl></div>
      <div><h3>Dinh dưỡng</h3><dl className={styles.kv}>
        <Field label="Thói quen ăn uống" value={profile?.meals} /><Field label="Số bữa mỗi ngày" value={life?.mealsPerDay} />
        <Field label="Chế độ ăn" value={life?.diet && { any: 'Linh hoạt', vegetarian: 'Ăn chay', vegan: 'Thuần chay' }[life.diet]} />
        <Field label="Dị ứng" value={life?.allergies?.map(value => foodLabels[value]).join(', ')} />
        <Field label="Thực phẩm tránh" value={life?.excludes?.map(value => foodLabels[value]).join(', ')} />
        <Field label="Hạn chế khác" value={life?.otherFoodLimits} /><Field label="Món ưa thích" value={life?.favoriteFoods} />
        <Field label="Giờ ăn thường lệ" value={[profile?.breakfast, profile?.lunch, profile?.dinner].filter(Boolean).join(' · ')} />
        <Field label="Chuẩn bị bữa ăn" value={life?.cooking && { prepare: 'Tự chuẩn bị', buy: 'Mua sẵn', either: 'Linh hoạt' }[life.cooking]} />
        <Field label="Mục tiêu nước" value={profile?.hydrationMl && `${profile.hydrationMl} ml/ngày`} />
      </dl></div>
    </div>
  </section>;
}

function CalendarScope({ day, setDay, weekly, setWeekly }: { day: string; setDay: (day: string) => void; weekly: boolean; setWeekly: (weekly: boolean) => void }) {
  return <div className={styles.toolbar}>
    <GlassButton aria-label="Khoảng trước" onClick={() => setDay(shiftDay(day, weekly ? -7 : -1))}>‹</GlassButton>
    <input className={styles.input} type="date" aria-label="Ngày hiển thị" value={day} onChange={event => { if (event.target.value) setDay(event.target.value); }} />
    <GlassButton aria-label="Khoảng sau" onClick={() => setDay(shiftDay(day, weekly ? 7 : 1))}>›</GlassButton>
    <GlassButton aria-pressed={!weekly} className={!weekly ? 'button-bright' : ''} onClick={() => setWeekly(false)}>Theo ngày</GlassButton>
    <GlassButton aria-pressed={weekly} className={weekly ? 'button-bright' : ''} onClick={() => setWeekly(true)}>Theo tuần</GlassButton>
  </div>;
}

function calendarDays(day: string, weekly: boolean) {
  return weekly ? Array.from({ length: 7 }, (_, index) => shiftDay(mondayOf(day), index)) : [day];
}

function activityStatus(state: MemberState, day: string, item: { id: string; completed: boolean; skipped?: boolean }) {
  const move = state.life?.deferred?.find(entry => !entry.undone &&
    (entry.sourceDay === day && entry.before.id === item.id || entry.targetDay === day && entry.target.id === item.id));
  if (move?.sourceDay === day) return `Dời sang ${formatDay(move.targetDay)}`;
  const status = item.completed ? 'Đã hoàn thành' : state.life?.movementHolds?.[day]?.includes(item.id) ? 'Tạm nghỉ' : item.skipped ? 'Đã bỏ qua' : 'Dự kiến';
  return move ? `${status} · Dời từ ${formatDay(move.sourceDay)}` : status;
}

export function ScheduleRecord({ state, today, initialDay }: { state: MemberState; today: string; initialDay?: string }) {
  const [selected, setSelected] = useState(initialDay ?? today);
  const [weekly, setWeekly] = useState(false);
  const changes = state.history ?? [];
  return <section className={`glass-surface ${styles.panel}`}>
    <header><h2>Lịch sinh hoạt và công việc</h2><CalendarScope day={selected} setDay={setSelected} weekly={weekly} setWeekly={setWeekly} /></header>
    <p className={styles.muted}>Giờ theo múi giờ của thành viên. Khoảng trống được tính từ các khung giờ đã lưu.</p>
    <div className={weekly ? styles.grid2 : undefined}>{calendarDays(selected, weekly).map(day => {
      const tasks = (state.life?.tasks ?? []).filter(task => taskOccurs(task, day));
      const plan = planFor(state, day);
      const baseline = programBaseline(state, day);
      const history = changes.filter(item => item.proposal.day === day);
      const adjusted = new Set(history.filter(item => !item.undone).flatMap(item => item.proposal.changes.filter(change => change.before).map(change => change.after.id)));
      const carry = nextDayRestCarry(state, day);
      const gaps = plan.activities.length ? freeSlots([...plan.activities, ...unavailableSlots(state, day, today)], 0) : [];
      const sleep = plan.activities.find(item => !item.skipped && isSleep(item));
      const wake = carry.find(isSleep);
      const pending = tasks.filter(task => !plan.activities.some(item => item.id === taskActivityId(task.id) || item.id.startsWith(`${taskActivityId(task.id)}-`)));
      return <article key={day} className={styles.recordDay}>
        <h3>{formatDay(day, true)}{day === today ? ' · Hôm nay' : ''}</h3>
        {plan.activities.length || state.profile?.sleepEnd ? <p className={styles.muted}>
          Thức dậy {wake ? clock(wake.start + wake.duration) : state.profile?.sleepEnd || 'chưa cập nhật'} · Đi ngủ {sleep ? clock(sleep.start) : state.profile?.sleepStart || 'chưa cập nhật'}
        </p> : null}
        {plan.activities.length ? <ul className={styles.list}>{ordered(plan.activities).map(item => {
          const stored = baseline?.activities.find(entry => entry.id === item.id);
          const task = tasks.find(value => item.id === taskActivityId(value.id) || item.id.startsWith(`${taskActivityId(value.id)}-`));
          const label = item.id.endsWith('-travel') ? 'Di chuyển' : task ? taskLabels[task.kind] : item.category ? undefined : activityKinds[activityKind(item)].label;
          const source = item.category ? item.adminLock ? 'Chăm sóc · có khóa của BFit' : 'BANA · chăm sóc'
            : task?.source === 'bana' ? 'BANA ghi nhận công việc' : item.origin === 'member' ? 'Thành viên' : 'Khung giờ theo hồ sơ';
          const changed = adjusted.has(item.id) || stored && (stored.start !== item.start || stored.duration !== item.duration);
          return <li key={item.id}><div><strong>{item.title}</strong><br /><small>{clock(item.start)} – {clock(item.start + item.duration)}{label ? ` · ${label}` : ''}</small></div>
            <div className={styles.recordTags}><span>{source}</span>{changed && <span>{stored ? `Dự kiến ban đầu · ${clock(stored.start)}–${clock(stored.start + stored.duration)}` : 'Đã điều chỉnh'}</span>}
              <span data-tone={item.completed ? 'good' : undefined}>{activityStatus(state, day, item)}</span></div></li>;
        })}</ul> : <p className={styles.empty}>Chưa có hoạt động đã xếp giờ.</p>}
        {pending.length > 0 && <details><summary>Công việc chưa xếp giờ ({pending.length})</summary><ul className={styles.list}>{pending.map(task => <li key={task.id}>
          {task.title}<small>{taskLabels[task.kind]} · {task.source === 'member' ? 'Thành viên' : 'BANA ghi nhận'}{task.start !== undefined ? ` · Muốn bắt đầu ${clock(task.start)}` : ''}
            {task.duration ? ` · ${formatDuration(task.duration)}` : ''}{task.travel ? ` · ${task.travel} phút di chuyển` : ''}</small>
        </li>)}</ul></details>}
        {gaps.length > 0 && <details><summary>Khoảng trống trong lịch ({gaps.length})</summary><p className={styles.muted}>{gaps.map(([start, end]) => `${clock(start)} – ${end === 1440 ? '24:00' : clock(end)}`).join(' · ')}</p></details>}
        <details><summary>Lịch sử điều chỉnh ({history.length})</summary>{history.length ? <ul className={styles.list}>{history.map(({ proposal, at, undone }) => <li key={`${proposal.id}-${at}`}>
          <div><strong>{undone ? 'Đã hoàn tác' : 'Đã áp dụng'}</strong> · {formatTime(at)}<ul>{proposal.changes.map(({ before, after }) => <li key={after.id}>
            {after.title} · {before ? `${clock(before.start)} → ` : ''}{clock(after.start)} · {after.duration} phút
          </li>)}</ul>{proposal.workFrames?.before.length ? <small>Khung giờ làm việc đã được điều chỉnh để xếp lịch.</small> : null}</div>
        </li>)}</ul> : <p className={styles.empty}>Chưa ghi nhận thay đổi.</p>}</details>
      </article>;
    })}</div>
  </section>;
}

export function ProgramRecord({ state, today }: { state: MemberState; today: string }) {
  const [selected, setSelected] = useState(today);
  const [weekly, setWeekly] = useState(false);
  const period = programPeriods(state, today).find(item => item.start === mondayOf(selected) && item.kind === 'saved');
  const life = state.life?.profile;
  const limits = [...(life?.allergies ?? []).map(item => `Dị ứng ${foodLabels[item]}`), ...(life?.excludes ?? []).map(item => `Tránh ${foodLabels[item]}`), life?.otherFoodLimits].filter(Boolean);
  const percent = period && periodProgress(state, period, today).percent;
  return <section className={`glass-surface ${styles.panel}`}>
    <header><h2>Kế hoạch chăm sóc</h2><CalendarScope day={selected} setDay={setSelected} weekly={weekly} setWeekly={setWeekly} /></header>
    {limits.length > 0 && <p className={styles.muted}>Lưu ý dinh dưỡng · {limits.join(' · ')}</p>}
    {!period ? <p className={styles.empty}>Chưa có chương trình trong tuần đã chọn.</p> : <>
      <p><strong>{period.overview.focus}</strong>{percent !== null && percent !== undefined && ` · ${percent}% hoàn thành tuần`}</p>
      <p className={styles.muted}>{period.overview.changes || period.overview.insight}</p>
      <div className={styles.programRead}>{calendarDays(selected, weekly).map(day => {
        const view = programDay(state, period, day, today);
        return <details key={day} open={!weekly || day === selected}><summary>{formatDay(day)}</summary>
          {!view.available ? <p className={styles.empty}>Chưa có kế hoạch cho ngày này.</p> : <div className={styles.grid2}>{view.groups.map(group => <article key={group.id} className={styles.recordDay}>
            <h3>{group.name}</h3><p className={styles.muted}>{group.title} · {group.metric}</p>
            <ul className={styles.list}>{group.tasks.map(item => <li key={item.id}><span>{item.title}{'detail' in item && item.detail && <><br /><small>{[detailSummary(item.detail), item.detail.note].filter(Boolean).join(' · ')}</small></>}</span>
              <small>{'start' in item ? `${clock(item.start)} · ${formatDuration(item.duration)}` : 'Thói quen'} · {activityStatus(state, day, item)}</small></li>)}</ul>
            <details><summary>Hướng dẫn</summary><ul>{group.steps.map(step => <li key={step}>{step}</li>)}</ul>{group.alternative && <p>{group.alternative}</p>}</details>
          </article>)}</div>}
        </details>;
      })}</div>
    </>}
  </section>;
}

function weekProgress(state: MemberState, monday: string, today: string) {
  const days = calendarDays(monday, true).filter(day => day <= today);
  const confirmed = days.flatMap(day => journeyPoint(state, day).groups.filter(group => group.total > 0).flatMap(group => group.items));
  const habits = confirmed.filter(item => !('start' in item));
  const activities = confirmed.filter(item => 'start' in item);
  const rate = (items: typeof confirmed) => items.length ? `${items.filter(item => item.completed).length}/${items.length} (${Math.round(items.filter(item => item.completed).length * 100 / items.length)}%)` : undefined;
  return { activities: rate(activities), habits: rate(habits) };
}

export function ProgressRecord({ state, today }: { state: MemberState; today: string }) {
  const current = mondayOf(today);
  const [first, setFirst] = useState(shiftDay(current, -7));
  const [second, setSecond] = useState(current);
  const chart = weightsInRange(state, current, 'all');
  const feedback = Object.entries(state.life?.feedback ?? {}).sort(([a], [b]) => b.localeCompare(a));
  return <section className={`glass-surface ${styles.panel}`}>
    <header><h2>Xu hướng cân nặng và thói quen</h2></header>
    <div className={styles.grid2}>
      <WeightChart points={chart} target={bodySummary(state, today).target} />
      <div><h3>So sánh hai tuần</h3><div className={styles.grid2}>
        {([['Tuần đối chiếu', first, setFirst], ['Tuần xem', second, setSecond]] as const).map(([label, day, select]) => {
          const week = mondayOf(day);
          const stats = weekProgress(state, week, today);
          const point = chart.find(item => item.week === week);
          return <div key={label}><label>{label} <input className={styles.input} type="date" max={today} value={day} onChange={event => { if (event.target.value) select(event.target.value); }} /></label>
            <dl className={styles.kv}><Field label="Tuần" value={formatWeek(week)} /><Field label="Cân nặng" value={point && `${point.kg} kg`} />
              <Field label="Hoạt động hoàn thành" value={stats.activities} /><Field label="Thói quen duy trì" value={stats.habits} /></dl></div>;
        })}
      </div><p className={styles.muted}>Tỷ lệ dựa trên các nhóm hoạt động đã được thành viên ghi nhận.</p></div>
    </div>
    <details><summary>Phản hồi từng hoạt động ({feedback.reduce((total, [, items]) => total + Object.keys(items).length, 0)})</summary>
      {feedback.length ? <ul className={styles.list}>{feedback.flatMap(([day, items]) => Object.entries(items).map(([id, entry]) => <li key={`${day}-${id}`}>
        <span>{planFor(state, day).activities.find(item => item.id === id)?.title ?? programBaseline(state, day)?.activities.find(item => item.id === id)?.title ?? 'Hoạt động trong ngày'}</span>
        <small>{formatDay(day)} · {feedbackLabels[entry.status]}</small>
      </li>))}</ul> : <p className={styles.empty}>Chưa có phản hồi.</p>}
    </details>
  </section>;
}
