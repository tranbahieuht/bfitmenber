'use client';

import { Camera, RefreshCw, Trash2 } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { photoLabels, type PhotoAngle } from '../lib/body';
import { GlassButton } from './glass';
import styles from './body.module.css';

// A dashed silhouette shows where to stand. Photos are optional and never need
// to be revealing: fitted training clothes are enough.
export function PoseGuide({ angle }: { angle: PhotoAngle }) {
  return <svg className={styles.guide} viewBox="0 0 120 200" aria-hidden="true">
    <circle cx="60" cy="28" r="14" />
    <path d={angle === 'front' ? 'M34 62 Q60 50 86 62 L92 116 M28 116 L34 62 M44 66 L44 120 L48 186 M76 66 L76 120 L72 186 M44 120 H76'
      : 'M34 62 Q60 54 86 62 L92 116 M28 116 L34 62 M44 66 L44 120 L48 186 M76 66 L76 120 L72 186 M60 60 V120'} />
    <line x1="10" y1="192" x2="110" y2="192" />
  </svg>;
}

export function PhotoSlot({ angle, url, onUpload, onDelete, disabled }: {
  angle: PhotoAngle; url?: string; disabled?: boolean;
  onUpload: (file: File) => Promise<string | undefined>; onDelete?: () => Promise<string | undefined>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [confirm, setConfirm] = useState(false);
  async function run(task: () => Promise<string | undefined>, done: string) {
    setBusy(true);
    setStatus('');
    try { setStatus((await task()) ?? done); } finally { setBusy(false); setConfirm(false); }
  }
  return <figure className={styles.slot} aria-busy={busy}>
    <div className={styles.frame}>
      {url ? <img src={url} alt={`Ảnh body ${photoLabels[angle].toLowerCase()}`} /> : <PoseGuide angle={angle} />}
      {busy && <span className={styles.shimmer} aria-hidden="true" />}
    </div>
    <figcaption>
      <strong>{photoLabels[angle]}</strong>
      <input ref={input} id={id} className="sr-only" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/*" capture="environment"
        disabled={disabled || busy} onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void run(() => onUpload(file), 'Đã lưu ảnh.');
        }} />
      <span className={styles.slotActions}>
        <GlassButton disabled={disabled || busy} onClick={() => input.current?.click()}>
          {url ? <RefreshCw size={14} aria-hidden="true" /> : <Camera size={14} aria-hidden="true" />}{url ? 'Thay ảnh' : 'Chụp hoặc chọn'}
        </GlassButton>
        {url && onDelete && (confirm
          ? <GlassButton disabled={busy} onClick={() => void run(onDelete, 'Đã xóa ảnh.')}>Xác nhận xóa</GlassButton>
          : <GlassButton disabled={busy} aria-label={`Xóa ảnh ${photoLabels[angle].toLowerCase()}`} onClick={() => setConfirm(true)}><Trash2 size={14} aria-hidden="true" /></GlassButton>)}
      </span>
      {status && <small role="status">{status}</small>}
    </figcaption>
  </figure>;
}

export function PhotoTips() {
  return <p className={styles.tips}>Đứng thẳng giữa khung, cách máy khoảng 2 m, ánh sáng đều. Mặc đồ tập gọn gàng — không cần ảnh nhạy cảm. Ảnh là tùy chọn; chỉ bạn xem được, trừ khi bạn bật chia sẻ với người phụ trách.</p>;
}
