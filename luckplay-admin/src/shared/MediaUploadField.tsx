import { useId, useRef, type ChangeEvent } from 'react';
import { HelpTip } from './HelpTip';

export interface MediaUploadItem {
  key: string;
  previewUrl: string;
  label?: string;
}

interface MediaUploadFieldProps {
  label: string;
  helpText?: string;
  required?: boolean;
  accept?: string;
  formatHint?: string;
  maxCount?: number;
  items: MediaUploadItem[];
  uploading?: boolean;
  disabled?: boolean;
  errorText?: string;
  onSelectFile: (file: File) => void | Promise<void>;
  onRemoveAt: (index: number) => void;
}

/**
 * Unified styled image/media uploader replacing raw native `<input type="file">`.
 * Shows live upload count (`current / maxCount`), disables uploading once limit is reached,
 * and provides thumbnail preview + one-click delete for every uploaded item.
 */
export function MediaUploadField({
  label,
  helpText,
  required = false,
  accept = 'image/png,image/jpeg,image/webp',
  formatHint = '支持 JPG / PNG',
  maxCount = 1,
  items,
  uploading = false,
  disabled = false,
  errorText,
  onSelectFile,
  onRemoveAt,
}: MediaUploadFieldProps) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const reachedLimit = items.length >= maxCount;
  const uploadBlocked = disabled || uploading || reachedLimit;

  function handleChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || uploadBlocked) return;
    void onSelectFile(file);
  }

  return (
    <div className={`luka-upload-field${errorText ? ' is-invalid' : ''}`}>
      <div className="luka-upload-head">
        <span className="luka-label-row">
          <span>{label}</span>
          {required && <span className="luka-req">*</span>}
          {helpText && <HelpTip text={helpText} />}
        </span>
        <span className={`luka-upload-quota${reachedLimit ? ' is-full' : ''}`}>
          已上传 {items.length} / {maxCount} 张
        </span>
      </div>

      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept={accept}
        className="luka-sr-file-input"
        disabled={uploadBlocked}
        onChange={handleChange}
      />

      <div className="luka-upload-grid">
        {items.map((item, idx) => (
          <div key={`${item.key}-${idx}`} className="luka-upload-thumb-card">
            {item.previewUrl ? (
              <img src={item.previewUrl} alt={item.label || label} className="luka-upload-thumb-img" />
            ) : (
              <div className="luka-upload-thumb-fallback">已上传</div>
            )}
            <div className="luka-upload-thumb-meta">
              <div className="luka-upload-thumb-name" title={item.key}>
                {item.label || item.key.split('/').pop() || '已上传图片'}
              </div>
              <button
                type="button"
                className="luka-upload-remove-btn"
                disabled={disabled || uploading}
                onClick={() => onRemoveAt(idx)}
                title="移除此图片"
              >
                ✕ 删除
              </button>
            </div>
          </div>
        ))}

        <button
          type="button"
          className={`luka-upload-trigger${reachedLimit ? ' is-limit' : ''}`}
          disabled={uploadBlocked}
          onClick={() => inputRef.current?.click()}
        >
          <span className="luka-upload-plus" aria-hidden="true">
            {uploading ? '⏳' : reachedLimit ? '✓' : '+'}
          </span>
          <span className="luka-upload-trigger-title">
            {uploading
              ? '正在上传处理...'
              : reachedLimit
                ? `已达上限（最多 ${maxCount} 张）`
                : '点击选择图片上传'}
          </span>
          <span className="luka-upload-trigger-sub">
            {reachedLimit ? '如需更换请先点击右侧「删除」' : `${formatHint} · 最多 ${maxCount} 张`}
          </span>
        </button>
      </div>

      {errorText && <div className="luka-field-err">{errorText}</div>}
    </div>
  );
}
