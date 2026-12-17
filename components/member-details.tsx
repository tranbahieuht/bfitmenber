import { Check, Circle, Download, Monitor, Moon, ShieldCheck, Sun } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';
import type { FormEvent } from 'react';
import type { Autonomy } from '../lib/member-data';
import { clock, minutesOf } from '../lib/plan';
import { Button, Card } from './ui';

export function TaskList({ tasks, onToggle }: {
  tasks: { id: string; title: string; completed: boolean; skipped?: boolean; time?: string }[];
  onToggle: (id: string) => void;
}) {
  return (
    <ul className="task-list">
      {tasks.map(task => (
        <li key={task.id}>
          <button type="button" aria-pressed={task.completed} disabled={task.skipped} onClick={() => onToggle(task.id)}>
            {task.completed ? <Check size={17} /> : <Circle size={17} />}<span>{task.title}</span>
            {task.skipped ? <small>Đã bỏ qua</small> : task.time && <small>{task.time}</small>}
          </button>
        </li>
      ))}
    </ul>
  );
}

interface SettingsProps {
  section: 'ho-so' | 'chung' | 'bana';
  name: string;
  mode: Autonomy;
  manualReview: boolean;
  protectedTime?: readonly [number, number];
  accountEmail?: string;
  onName: (name: string) => Promise<boolean>;
  onMode: (mode: Autonomy) => Promise<boolean>;
  onProtect: (time: readonly [number, number] | undefined) => Promise<boolean>;
  onExport: () => void;
}

const modes: { id: Autonomy; label: string; explanation: string }[] = [
  { id: 'manual', label: 'Luôn hỏi tôi', explanation: 'Bạn xác nhận mỗi đề xuất trước khi BANA áp dụng.' },
  { id: 'assisted', label: 'Hỗ trợ dời buổi tập', explanation: 'BANA có thể tự dời buổi tập tối đa 30 phút khi giữ nguyên thời lượng. Thay đổi khác cần xác nhận.' },
  { id: 'adaptive', label: 'Linh hoạt theo lịch', explanation: 'BANA có thể tự dời mục linh hoạt khi giữ nguyên thời lượng. Thêm lịch hoặc đổi thời lượng cần xác nhận.' },
];

export function MemberSettings({ section, name, mode, manualReview, protectedTime, accountEmail, onName, onMode, onProtect, onExport }: SettingsProps) {
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = new FormData(event.currentTarget).get('name')?.toString().trim();
    if (value) {
      setBusy(true);
      await onName(value);
      setBusy(false);
    }
  }
  async function saveTime(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const startValue = String(values.get('start') ?? '');
    const endValue = String(values.get('end') ?? '');
    const start = minutesOf(startValue);
    const end = minutesOf(endValue);
    if ((startValue || endValue) && (start === undefined || end === undefined || start === end)) {
      setIssue('Chọn hai mốc giờ khác nhau hoặc để trống cả hai.');
      return;
    }
    setIssue('');
    setBusy(true);
    await onProtect(start !== undefined && end !== undefined ? [start, end] : undefined);
    setBusy(false);
  }
  return (
    <div className="settings-grid">
      {section === 'ho-so' && <Card className="detail-card" aria-labelledby="profile-settings">
        <h2 id="profile-settings">Hồ sơ</h2>
        <form className="settings-form" onSubmit={save} key={name}>
          <label htmlFor="member-name">Tên hiển thị</label>
          <input id="member-name" name="name" required maxLength={40} defaultValue={name} />
          <Button type="submit" className="btn-primary" disabled={busy}>Lưu tên</Button>
        </form>
      </Card>}
      {section === 'bana' && <Card className="detail-card" aria-labelledby="bana-settings">
        <div className="detail-icon"><ShieldCheck size={22} /></div>
        <h2 id="bana-settings">Quyền điều chỉnh của BANA</h2>
        {manualReview && <p>Chương trình đang do người phụ trách quản lý. Mọi đề xuất điều chỉnh vẫn cần họ duyệt dù bạn chọn mức nào.</p>}
        <fieldset className="autonomy-options" disabled={busy}>
          <legend className="sr-only">Mức chủ động của BANA</legend>
          {modes.map(item => <label key={item.id}><input type="radio" name="autonomy" value={item.id} checked={mode === item.id} onChange={async () => {
            setBusy(true); await onMode(item.id); setBusy(false);
          }} /><span><strong>{item.label}</strong><small>{item.explanation}</small></span></label>)}
        </fieldset>
        <div className="settings-note">
          <h3>Khung giờ được bảo vệ</h3>
          <p>BANA giữ nguyên những hoạt động trong khung giờ này. Có thể đặt khung qua đêm.</p>
          <form className="settings-form protection-form" onSubmit={saveTime} key={protectedTime?.join('-') ?? 'none'}>
            <label>Từ<input name="start" type="time" defaultValue={protectedTime && clock(protectedTime[0])} /></label>
            <label>Đến<input name="end" type="time" defaultValue={protectedTime && clock(protectedTime[1])} /></label>
            <Button type="submit" disabled={busy}>Lưu khung giờ</Button>
          </form>
          {issue && <p className="form-error" role="alert">{issue}</p>}
        </div>
      </Card>}
      {section === 'chung' && <ThemeChoice />}
      {section === 'chung' && <Card className="detail-card" aria-labelledby="data-settings">
        <h2 id="data-settings">Tài khoản và dữ liệu</h2>
        <p>Lịch và hội thoại được lưu trong tài khoản {accountEmail}.</p>
        <div className="entry-actions">
          <a className="btn" href="#tai-khoan">{accountEmail ? 'Quản lý tài khoản' : 'Đăng nhập'}</a>
          {accountEmail && <a className="btn" href="#bat-dau">Cập nhật ưu tiên</a>}
          <Button onClick={onExport}><Download size={15} aria-hidden="true" />Tải dữ liệu</Button>
        </div>
      </Card>}
    </div>
  );
}

type Theme = 'auto' | 'light' | 'dark';
const themes: { id: Theme; label: string; icon: typeof Sun }[] = [
  { id: 'auto', label: 'Theo thiết bị', icon: Monitor }, { id: 'light', label: 'Sáng', icon: Sun }, { id: 'dark', label: 'Tối', icon: Moon },
];

// The root layout applies the saved theme to <html data-theme> before paint, so
// that attribute is the source of truth; the server always renders "auto".
function currentTheme(): Theme {
  const value = document.documentElement.dataset.theme;
  return value === 'light' || value === 'dark' ? value : 'auto';
}

function watchTheme(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
}

function applyTheme(value: Theme) {
  try {
    if (value === 'auto') localStorage.removeItem('bfit-theme'); else localStorage.setItem('bfit-theme', value);
  } catch { /* Storage may be unavailable in private mode; the choice still applies to this visit. */ }
  const root = document.documentElement;
  if (value === 'auto') delete root.dataset.theme; else root.dataset.theme = value;
}

function ThemeChoice() {
  const theme = useSyncExternalStore(watchTheme, currentTheme, () => 'auto' as Theme);
  const choose = applyTheme;
  return <Card className="detail-card" aria-labelledby="theme-settings">
    <h2 id="theme-settings">Giao diện</h2>
    <div className="segmented theme-choice" role="group" aria-label="Giao diện">
      {themes.map(({ id, label, icon: Icon }) => <button key={id} type="button" aria-pressed={theme === id} onClick={() => choose(id)}>
        <Icon size={15} aria-hidden="true" />{label}</button>)}
    </div>
  </Card>;
}
