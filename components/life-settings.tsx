import { ChevronDown, Trash2 } from 'lucide-react';
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { defaultTimeZone, foodLabels, foodRestrictions, mealKinds, memoryKinds, type CheckInValues, type LifeProfile, type MealKind } from '../lib/life-data';
import { defaultNoticePreferences, noticeGroups } from '../lib/life-notices';
import type { MemberState } from '../lib/member-data';
import { deleteMemberAccount, lifeCommand, navigateMember } from '../lib/member-store';
import { clock, minutesOf } from '../lib/plan';
import { GlassButton } from './glass';
import styles from './life-settings.module.css';

type Choice = readonly [string, string];
const lifeFields: { title: string; fields: {
  key: keyof LifeProfile; label: string; type?: 'number'; min?: number; max?: number; step?: number; options?: Choice[];
}[] }[] = [
  { title: 'Thể chất', fields: [
    { key: 'age', label: 'Tuổi', type: 'number', min: 13, max: 120 },
    { key: 'heightCm', label: 'Chiều cao (cm)', type: 'number', min: 100, max: 250, step: .1 },
    { key: 'weightKg', label: 'Cân nặng (kg)', type: 'number', min: 25, max: 350, step: .1 },
    { key: 'energyEquationSex', label: 'Giới tính sinh học cho công thức năng lượng', options: [['female', 'Nữ'], ['male', 'Nam']] },
    { key: 'activity', label: 'Mức độ vận động', options: [['low', 'Ít vận động'], ['moderate', 'Vừa'], ['high', 'Thường xuyên']] },
    { key: 'experience', label: 'Kinh nghiệm tập', options: [['starting', 'Mới bắt đầu'], ['regular', 'Đã tập đều'], ['experienced', 'Có kinh nghiệm']] },
    { key: 'goal', label: 'Ưu tiên thể chất', options: [['maintain', 'Duy trì'], ['strength', 'Sức mạnh'], ['fitness', 'Thể lực'], ['energy', 'Năng lượng']] },
    { key: 'equipment', label: 'Không gian và thiết bị', options: [['none', 'Không dùng dụng cụ'], ['home-weights', 'Có tạ tại nhà'], ['gym', 'Có phòng tập']] },
    { key: 'exerciseMinutes', label: 'Số phút tối đa mỗi buổi tập', type: 'number', min: 3, max: 90 },
    { key: 'movementPreference', label: 'Giờ thích tập', options: [['morning', 'Buổi sáng'], ['afternoon', 'Buổi chiều'], ['evening', 'Buổi tối'], ['any', 'Linh hoạt']] },
    { key: 'movementLimits', label: 'Giới hạn vận động hoặc chấn thương' },
  ] },
  { title: 'Dinh dưỡng', fields: [
    { key: 'favoriteFoods', label: 'Món yêu thích' },
    { key: 'mealsPerDay', label: 'Số bữa mỗi ngày', type: 'number', min: 1, max: 8 },
    { key: 'diet', label: 'Chế độ ăn', options: [['any', 'Linh hoạt'], ['vegetarian', 'Ăn chay'], ['vegan', 'Thuần chay']] },
    { key: 'cooking', label: 'Cách chuẩn bị bữa', options: [['prepare', 'Tự chuẩn bị'], ['buy', 'Mua sẵn'], ['either', 'Cả hai']] },
    { key: 'preparationMinutes', label: 'Phút chuẩn bị', type: 'number', min: 0, max: 180 },
    { key: 'mealBudgetVnd', label: 'Ngân sách mỗi bữa (đồng)', type: 'number', min: 0, max: 20_000_000 },
    { key: 'otherFoodLimits', label: 'Dị ứng hoặc giới hạn ăn uống khác' },
  ] },
  { title: 'Nhịp sống và phục hồi', fields: [
    { key: 'occupation', label: 'Nghề nghiệp hoặc lịch học' },
    { key: 'responsibilities', label: 'Trách nhiệm cá nhân và gia đình' },
    { key: 'commuteMinutes', label: 'Phút di chuyển thường lệ', type: 'number', min: 0, max: 360 },
    { key: 'busy', label: 'Mức độ bận', options: [['low', 'Thoải mái'], ['moderate', 'Vừa'], ['high', 'Bận']] },
    { key: 'timeZone', label: 'Múi giờ', options: [
      [defaultTimeZone, 'Việt Nam'], ['Asia/Singapore', 'Singapore'], ['Asia/Tokyo', 'Tokyo'], ['Australia/Sydney', 'Sydney'],
      ['Europe/Paris', 'Paris'], ['Europe/London', 'London'], ['America/New_York', 'New York'], ['America/Los_Angeles', 'Los Angeles'],
    ] },
    { key: 'relaxation', label: 'Cách thư giãn ưa thích', options: [
      ['walk', 'Đi dạo'], ['music', 'Nghe nhạc'], ['journal', 'Viết nhật ký'], ['breath', 'Thở chậm'],
      ['social', 'Kết nối với người thân'], ['screen-break', 'Nghỉ màn hình'],
    ] },
    { key: 'downtime', label: 'Sở thích và thời gian nghỉ' },
  ] },
];
const kinds = { movement: 'Vận động', nutrition: 'Dinh dưỡng', recovery: 'Phục hồi', wellbeing: 'Tinh thần', routine: 'Nhịp sống', goal: 'Mục tiêu' };
const noticeLabels = { workload: 'Công việc và bữa ăn', recovery: 'Nghỉ và phục hồi', movement: 'Khoảng nghỉ trong lịch',
  schedule: 'Lịch thay đổi', weekly: 'Chương trình tuần' };

export function LifePanel({ title, children, initialOpen }: { title: string; children: ReactNode; initialOpen?: boolean }) {
  return <details className={`glass-surface ${styles.panel}`} open={initialOpen}><summary>{title}<ChevronDown size={16} aria-hidden="true" /></summary>
    <div className={styles.panelContent}>{children}</div>
  </details>;
}

function useLifeAction() {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const attempt = useRef<{ payload: string; id: string }>(undefined);
  async function save(action: Parameters<typeof lifeCommand>[0], success = 'Đã lưu thay đổi.') {
    const payload = JSON.stringify(action);
    if (attempt.current?.payload !== payload) attempt.current = { payload, id: crypto.randomUUID() };
    setBusy(true);
    setStatus('');
    try {
      const result = await lifeCommand(action, attempt.current.id);
      if (result) attempt.current = undefined;
      setStatus(!result ? 'Chưa lưu được. Hãy thử lại.' : result.issue ?? success);
      return Boolean(result && !result.issue);
    } finally { setBusy(false); }
  }
  return { busy, save, output: status ? <p className={styles.status} role="status">{status}</p> : null };
}

function ProfileEditor({ member }: { member: MemberState }) {
  const profile = member.life?.profile;
  const { busy, save, output } = useLifeAction();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const fields = lifeFields.flatMap(section => section.fields).flatMap(field => {
      const raw = String(form.get(field.key) ?? '').trim();
      return raw ? [[field.key, field.type === 'number' ? Number(raw) : raw] as const] : [];
    });
    void save({ type: 'profile', profile: {
      ...Object.fromEntries(fields), allergies: foodRestrictions.filter(value => form.getAll('allergy').includes(value)),
      excludes: foodRestrictions.filter(value => form.getAll('exclude').includes(value)), energyEstimate: form.has('estimate'),
    } });
  }
  return <LifePanel title="Hồ sơ lối sống">
    <form className={styles.form} onSubmit={submit} key={JSON.stringify(profile)}>
      {lifeFields.map(section => <fieldset key={section.title} disabled={busy}><legend>{section.title}</legend>
        <div className={styles.fields}>
          {section.fields.map(field => {
            const value = profile?.[field.key];
            const current = typeof value === 'string' || typeof value === 'number' ? value : '';
            return <label key={field.key}>{field.label}
              {field.options ? <select name={field.key} defaultValue={current}>
                <option value="">{field.key === 'timeZone' ? 'Việt Nam (mặc định)' : 'Chưa chọn'}</option>
                {field.key === 'timeZone' && current && !field.options.some(([key]) => key === current) && <option value={current}>{current}</option>}
                {field.options.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select> : <input name={field.key} type={field.type ?? 'text'} min={field.min} max={field.max} step={field.step} maxLength={220} defaultValue={current} />}
            </label>;
          })}
        </div>
      </fieldset>)}
      {(['allergy', 'exclude'] as const).map(group => <fieldset key={group} disabled={busy}>
        <legend>{group === 'allergy' ? 'Dị ứng thực phẩm' : 'Thực phẩm tránh dùng'}</legend>
        <div className={styles.toggles}>{foodRestrictions.map(value => <label className={styles.toggle} key={value}>
          <input type="checkbox" name={group} value={value} defaultChecked={(group === 'allergy' ? profile?.allergies : profile?.excludes)?.includes(value)} />{foodLabels[value]}
        </label>)}</div>
      </fieldset>)}
      <label className={styles.toggle}><input type="checkbox" name="estimate" defaultChecked={profile?.energyEstimate} />
        Tôi là người trưởng thành khỏe mạnh và muốn xem ước tính năng lượng lúc nghỉ.</label>
      <div className={styles.actions}><GlassButton className="button-bright" type="submit" disabled={busy}>Lưu hồ sơ</GlassButton>
        <a className="glass-button" href="#bat-dau">Giờ làm, ăn và ngủ</a></div>
    </form>
    {output}
  </LifePanel>;
}

export function LifeCheckIn({ member, today }: { member: MemberState; today: string }) {
  const latest = member.life?.checkIns?.[today];
  const { busy, output, save } = useLifeAction();
  const fields: { key: keyof CheckInValues; label: string }[] = [
    { key: 'mood', label: 'Tâm trạng' }, { key: 'energy', label: 'Năng lượng' }, { key: 'stress', label: 'Căng thẳng' },
    { key: 'sleepQuality', label: 'Chất lượng ngủ' },
  ];
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const values = Object.fromEntries([...form].filter(([, value]) => value !== '').map(([name, value]) =>
      [name, name === 'sleepMinutes' ? Math.round(Number(value) * 60) : Number(value)]));
    if (Object.keys(values).length) void save({ type: 'check-in', day: today, values }, 'Đã lưu ghi nhận hôm nay.');
  }
  const meals = member.life?.meals?.[today] ?? [];
  const mealLabels: Record<MealKind, string> = { breakfast: 'Bữa sáng', lunch: 'Bữa trưa', dinner: 'Bữa tối', snack: 'Bữa phụ' };
  return <LifePanel title="Ghi nhận hôm nay">
    <form className={styles.form} onSubmit={submit} key={latest?.at ?? today}>
      <div className={styles.fields}>{fields.map(({ key, label }) => <label key={key}>{label}
        <select name={key} defaultValue={latest?.[key] ?? ''}>
          <option value="">Chưa ghi nhận</option>
          <option value="1">1 · Rất thấp</option><option value="2">2 · Thấp</option><option value="3">3 · Vừa</option>
          <option value="4">4 · Cao</option><option value="5">5 · Rất cao</option>
        </select>
      </label>)}
        <label>Thời lượng ngủ (giờ)<input name="sleepMinutes" type="number" min="0" max="24" step=".25" defaultValue={latest?.sleepMinutes === undefined ? '' : latest.sleepMinutes / 60} /></label>
      </div>
      <GlassButton type="submit" disabled={busy}>Lưu ghi nhận</GlassButton>
    </form>
    <details className={styles.more}>
      <summary>Bữa đã ăn <ChevronDown size={15} aria-hidden="true" /></summary>
      {meals.length > 0 && <ul className={styles.items}>{meals.map(meal => <li className={styles.item} key={meal.id}>
        <span><strong>{mealLabels[meal.kind]}</strong><small>{meal.text}</small></span>
        <div className={styles.actions}><GlassButton disabled={busy} aria-label={`Xóa ghi nhận ${mealLabels[meal.kind]}`}
          onClick={() => void save({ type: 'meal.delete', day: today, id: meal.id }, 'Đã xóa ghi nhận bữa ăn.')}><Trash2 size={14} aria-hidden="true" /></GlassButton></div>
      </li>)}</ul>}
      <form className={styles.form} onSubmit={async event => {
        event.preventDefault();
        const target = event.currentTarget;
        const form = new FormData(target);
        if (await save({ type: 'meal.save', day: today, kind: form.get('kind') as MealKind,
          text: String(form.get('text') ?? '').trim() }, 'Đã lưu bữa ăn.')) target.reset();
      }}>
        <div className={styles.fields}><label>Bữa<select name="kind" defaultValue="lunch">
          {mealKinds.map(kind => <option key={kind} value={kind}>{mealLabels[kind]}</option>)}</select></label>
          <label>Món đã ăn<input name="text" required maxLength={220} /></label></div>
        <GlassButton type="submit" disabled={busy}>Lưu bữa ăn</GlassButton>
      </form>
    </details>
    {output}
  </LifePanel>;
}

export function LifeSettings({ member, section }: { member: MemberState; section: 'ho-so' | 'bana' | 'chung' }) {
  const { busy, save, output } = useLifeAction();
  const [editing, setEditing] = useState<string>();
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const editingMemory = member.life?.memories?.find(item => item.id === editing);
  const preferences = member.life?.noticePreferences ?? defaultNoticePreferences;
  return <>
    {section === 'ho-so' && <ProfileEditor member={member} />}
    {section === 'bana' && <LifePanel title="Bộ nhớ và quyền sử dụng dữ liệu">
      <label>Phong cách giao tiếp<select aria-label="Phong cách giao tiếp"
        value={member.life?.communicationStyle ?? 'supportive'} disabled={busy}
        onChange={event => void save({ type: 'communication', style: event.target.value === 'concise' ? 'concise' : 'supportive' })}>
        <option value="supportive">Trò chuyện tự nhiên</option><option value="concise">Ngắn gọn</option>
      </select></label>
      <label className={styles.toggle}><input type="checkbox" checked={Boolean(member.profile?.shareAiContext)} disabled={busy}
        onChange={event => void save({ type: 'consent', enabled: event.target.checked })} />
        Cho phép gửi tin nhắn và ngữ cảnh lịch tối thiểu tới dịch vụ AI đã cấu hình.</label>
      <label className={styles.toggle}><input type="checkbox" checked={Boolean(member.life?.learnFromActivity)} disabled={busy}
        onChange={event => void save({ type: 'learning', enabled: event.target.checked })} />Dùng lịch sử thực hiện để gợi ý giờ tập</label>
      <ul className={styles.items}>{member.life?.memories?.map(item => <li className={styles.item} key={item.id}>
        <span><strong>{item.value}</strong><small>{kinds[item.kind]} · {item.active ? 'Đang dùng' : 'Đã tắt'}{item.until ? ` · Đến ${item.until}` : ''}</small></span>
        <div className={styles.actions}><GlassButton onClick={() => setEditing(item.id)}>Sửa</GlassButton>
          <GlassButton disabled={busy} aria-label={`Xóa ghi nhớ ${item.value}`} onClick={async () => {
            if (await save({ type: 'memory.delete', id: item.id }) && editing === item.id) setEditing(undefined);
          }}><Trash2 size={14} aria-hidden="true" /></GlassButton></div>
      </li>)}</ul>
      <form className={styles.form} key={editingMemory?.id ?? 'new'} onSubmit={async event => {
        event.preventDefault();
        const target = event.currentTarget;
        const data = new FormData(target);
        if (await save({ type: 'memory.save', id: editingMemory?.id, kind: data.get('kind') as keyof typeof kinds,
          value: String(data.get('value') ?? ''), scope: data.get('scope') as 'planning' | 'conversation',
          until: String(data.get('until') ?? '') || undefined, active: data.has('active') })) {
          target.reset(); setEditing(undefined);
        }
      }}>
        <div className={styles.fields}>
          <label>Điều cần nhớ<input required name="value" maxLength={220} defaultValue={editingMemory?.value} /></label>
          <label>Chủ đề<select name="kind" defaultValue={editingMemory?.kind ?? 'movement'}>
            {memoryKinds.map(kind => <option key={kind} value={kind}>{kinds[kind]}</option>)}</select></label>
          <label>Phạm vi<select name="scope" defaultValue={editingMemory?.scope ?? 'planning'}>
            <option value="planning">Lập kế hoạch</option><option value="conversation">Hội thoại</option></select></label>
          <label>Ngày hết hiệu lực<input name="until" type="date" defaultValue={editingMemory?.until} /></label>
        </div>
        <label className={styles.toggle}><input type="checkbox" name="active" defaultChecked={editingMemory?.active ?? true} />Đang dùng</label>
        <div className={styles.actions}><GlassButton type="submit" disabled={busy}>{editingMemory ? 'Lưu ghi nhớ' : 'Thêm ghi nhớ'}</GlassButton>
          {editingMemory && <GlassButton onClick={() => setEditing(undefined)}>Hủy</GlassButton>}</div>
      </form>
      {output}
    </LifePanel>}
    {section === 'chung' && <><LifePanel title="Thông báo">
      <form className={styles.form} onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const quietStart = minutesOf(String(data.get('quietStart') ?? ''));
        const quietEnd = minutesOf(String(data.get('quietEnd') ?? ''));
        if (quietStart !== undefined && quietEnd !== undefined) void save({ type: 'notices.preferences', enabled: data.has('enabled'),
          groups: noticeGroups.filter(value => data.getAll('group').includes(value)), quietStart, quietEnd });
      }}>
        <label className={styles.toggle}><input name="enabled" type="checkbox" defaultChecked={preferences.enabled} />Nhắc trong BFit Member</label>
        <div className={styles.toggles}>{noticeGroups.map(value => <label className={styles.toggle} key={value}>
          <input type="checkbox" name="group" value={value} defaultChecked={preferences.groups.includes(value)} />{noticeLabels[value]}
        </label>)}</div>
        <div className={styles.fields}>
          <label>Tắt nhắc từ<input type="time" name="quietStart" required defaultValue={clock(preferences.quietStart)} /></label>
          <label>Tắt nhắc đến<input type="time" name="quietEnd" required defaultValue={clock(preferences.quietEnd)} /></label>
        </div>
        <GlassButton type="submit" disabled={busy}>Lưu tùy chọn nhắc</GlassButton>
      </form>
      {output}
    </LifePanel>
    <LifePanel title="Xóa tài khoản">
      <form className={styles.form} onSubmit={async event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        if (!data.has('confirmed')) return;
        setDeleting(true);
        setDeleteError('');
        try {
          const issue = await deleteMemberAccount(String(data.get('password') ?? ''));
          if (issue) setDeleteError(issue);
          else navigateMember('tai-khoan');
        } catch { setDeleteError('Chưa xóa được tài khoản. Hãy kiểm tra kết nối và thử lại.'); }
        finally { setDeleting(false); }
      }}>
        <p>Thao tác này xóa tài khoản và dữ liệu cá nhân trong BFit Member.</p>
        <label>Mật khẩu<input type="password" name="password" autoComplete="current-password" required maxLength={128} /></label>
        <label className={styles.toggle}><input type="checkbox" name="confirmed" required />Tôi xác nhận xóa tài khoản.</label>
        <GlassButton type="submit" disabled={deleting}>Xác nhận xóa tài khoản</GlassButton>
        {deleteError && <p role="alert">{deleteError}</p>}
      </form>
    </LifePanel></>}
  </>;
}
