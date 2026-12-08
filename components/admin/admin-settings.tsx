'use client';

import { useState, type FormEvent } from 'react';
import { GlassButton } from '../glass';
import { adminCall, formatTime } from './admin-client';
import styles from './admin.module.css';

interface AdminRow { id: string; email: string; role: 'owner' | 'coach'; status: string; created_at: number; members: number }

export function AdminSettings({ role, admins: initial }: { role: 'owner' | 'coach'; admins: AdminRow[] }) {
  const [admins, setAdmins] = useState(initial);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string }>();
  const [secret, setSecret] = useState<{ email: string; password: string; secret: string; uri: string }>();
  const [busy, setBusy] = useState(false);

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next = String(form.get('next') ?? '');
    if (next !== String(form.get('confirm') ?? '')) return setMessage({ tone: 'error', text: 'Mật khẩu xác nhận chưa khớp.' });
    setBusy(true);
    const result = await adminCall('/api/admin/session', 'POST', { action: 'password', current: String(form.get('current') ?? ''), next });
    setBusy(false);
    if (result.error) return setMessage({ tone: 'error', text: result.error });
    window.location.assign(new URL('/admin/login', window.location.origin));
  }

  async function createCoach(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = event.currentTarget;
    const email = String(new FormData(target).get('email') ?? '').trim().toLowerCase();
    setBusy(true);
    const result = await adminCall<{ id: string; password: string; secret: string; uri: string }>('/api/admin/admins', 'POST', { action: 'create', email });
    setBusy(false);
    if (!result.data) return setMessage({ tone: 'error', text: result.error ?? 'Chưa tạo được tài khoản.' });
    setSecret({ email, ...result.data });
    setAdmins(current => [...current, { id: result.data!.id, email, role: 'coach', status: 'active', created_at: Date.now(), members: 0 }]);
    target.reset();
  }

  async function toggle(row: AdminRow) {
    const status = row.status === 'active' ? 'disabled' : 'active';
    if (status === 'disabled' && !window.confirm(`Tắt tài khoản ${row.email}? Mọi phiên đăng nhập sẽ kết thúc.`)) return;
    const result = await adminCall('/api/admin/admins', 'POST', { action: 'status', id: row.id, status });
    if (result.error) return setMessage({ tone: 'error', text: result.error });
    setAdmins(current => current.map(item => item.id === row.id ? { ...item, status } : item));
  }

  return <div className={styles.grid2}>
    <form className={`glass-surface ${styles.panel} ${styles.form}`} onSubmit={changePassword}>
      <h2>Đổi mật khẩu quản trị</h2>
      <label>Mật khẩu hiện tại<input name="current" type="password" required autoComplete="current-password" maxLength={128} /></label>
      <label>Mật khẩu mới (tối thiểu 14 ký tự)<input name="next" type="password" required minLength={14} maxLength={128} autoComplete="new-password" /></label>
      <label>Nhập lại mật khẩu mới<input name="confirm" type="password" required minLength={14} maxLength={128} autoComplete="new-password" /></label>
      <p className={styles.muted}>Sau khi đổi, mọi phiên quản trị của bạn kết thúc. Xác thực hai bước (TOTP) luôn bắt buộc.</p>
      <div className={styles.actions}><GlassButton type="submit" className="button-bright" disabled={busy}>Đổi mật khẩu</GlassButton></div>
    </form>
    <section className={`glass-surface ${styles.panel}`}>
      <h2>Bảo mật và dữ liệu</h2>
      <ul className={styles.list}>
        <li>Phiên quản trị hết hạn sau 12 giờ, cookie riêng chỉ dùng cho /admin.</li>
        <li>Ảnh cơ thể lưu riêng tư trong cơ sở dữ liệu, xem qua liên kết ký hạn 5 phút và chỉ khi thành viên đồng ý chia sẻ.</li>
        <li>Ảnh được giữ đến khi thành viên xóa hoặc tài khoản bị xóa vĩnh viễn.</li>
        <li>Dữ liệu cá nhân và ảnh không được dùng để huấn luyện AI.</li>
        <li>Hội thoại riêng giữa thành viên và BANA không hiển thị trong khu vực quản trị.</li>
      </ul>
    </section>
    {role === 'owner' && <>
      <form className={`glass-surface ${styles.panel} ${styles.form}`} onSubmit={createCoach}>
        <h2>Thêm người phụ trách</h2>
        <label>Email<input name="email" type="email" required maxLength={254} /></label>
        <p className={styles.muted}>Mật khẩu tạm và khóa xác thực hai bước chỉ hiển thị một lần. Giao riêng cho người phụ trách; họ đổi mật khẩu sau lần đăng nhập đầu.</p>
        <div className={styles.actions}><GlassButton type="submit" className="button-bright" disabled={busy}>Tạo tài khoản</GlassButton></div>
        {secret && <div className={styles.secret} role="status">
          <strong>{secret.email}</strong>
          <span>Mật khẩu tạm: <code>{secret.password}</code></span>
          <span>Khóa TOTP: <code>{secret.secret}</code></span>
          <span>URI cho ứng dụng xác thực: <code>{secret.uri}</code></span>
          <GlassButton onClick={() => setSecret(undefined)}>Tôi đã lưu, ẩn thông tin</GlassButton>
        </div>}
      </form>
      <section className={`glass-surface ${styles.panel}`}>
        <h2>Tài khoản quản trị</h2>
        <div className={styles.scroll}><table className={styles.table}>
          <thead><tr><th>Email</th><th>Vai trò</th><th>Thành viên phụ trách</th><th>Tạo lúc</th><th /></tr></thead>
          <tbody>{admins.map(row => <tr key={row.id}><td>{row.email}</td><td>{row.role === 'owner' ? 'Quản trị viên chính' : 'Người phụ trách'}</td>
            <td>{row.role === 'owner' ? 'Tất cả' : row.members}</td><td>{formatTime(row.created_at)}</td>
            <td>{row.role === 'coach' && <GlassButton onClick={() => toggle(row)}>{row.status === 'active' ? 'Tắt' : 'Bật lại'}</GlassButton>}</td></tr>)}</tbody>
        </table></div>
        <p className={styles.muted}>Phân công thành viên cho người phụ trách trong tab Tổng quan của từng hồ sơ.</p>
      </section>
    </>}
    {message && <p className={message.tone === 'ok' ? styles.ok : styles.error} role="alert">{message.text}</p>}
  </div>;
}
