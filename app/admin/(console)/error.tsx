'use client';

import styles from '../../../components/admin/admin.module.css';

export default function AdminError({ reset }: { error: Error; reset: () => void }) {
  return <div className={`card ${styles.panel}`} role="alert">
    <h2>Chưa tải được dữ liệu</h2>
    <p className={styles.muted}>Dịch vụ lưu trữ có thể tạm thời chưa sẵn sàng. Không có thay đổi nào bị mất.</p>
    <div className={styles.actions}><button className="btn" type="button" onClick={reset}>Thử lại</button></div>
  </div>;
}
