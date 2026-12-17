import styles from '../../../components/admin/admin.module.css';

export default function Loading() {
  return <div className={`card ${styles.panel} ${styles.skeleton}`} role="status" aria-label="Đang tải"><i /><i /><i /></div>;
}
