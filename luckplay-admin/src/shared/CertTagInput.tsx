import { useState, type KeyboardEvent, type ClipboardEvent } from 'react';
import { HelpTip } from './HelpTip';

interface CertTagInputProps {
  agency?: string;
  expectedCount: number;
  certs: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
  errorText?: string;
}

/**
 * Interactive tag/chip input for graded card certificate numbers.
 * Supports single entry (Enter or "+ 添加"), paste-to-split (newlines/commas/spaces/semicolons),
 * duplicate detection, one-click removal, and live count comparison against intake quantity.
 */
export function CertTagInput({
  agency,
  expectedCount,
  certs,
  onChange,
  disabled = false,
  errorText,
}: CertTagInputProps) {
  const [draft, setDraft] = useState('');
  const [localHint, setLocalHint] = useState<string | null>(null);

  function addRawTokens(raw: string) {
    const tokens = raw
      .split(/[\r\n,;\s]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (tokens.length === 0) return;

    const existing = new Set(certs.map((c) => c.toUpperCase()));
    const added: string[] = [];
    const dupes: string[] = [];

    for (const tok of tokens) {
      if (existing.has(tok)) {
        dupes.push(tok);
      } else {
        existing.add(tok);
        added.push(tok);
      }
    }

    if (added.length > 0) {
      onChange([...certs, ...added]);
    }
    if (dupes.length > 0) {
      setLocalHint(`已自动跳过重复证书号：${dupes.slice(0, 4).join('、')}${dupes.length > 4 ? ' 等' : ''}`);
    } else {
      setLocalHint(null);
    }
  }

  function commitDraft() {
    if (!draft.trim()) return;
    addRawTokens(draft);
    setDraft('');
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      commitDraft();
    } else if (e.key === 'Backspace' && !draft && certs.length > 0) {
      onChange(certs.slice(0, -1));
    }
  }

  function handlePaste(e: ClipboardEvent<HTMLInputElement>) {
    const text = e.clipboardData.getData('text');
    if (/[\r\n,;\s]/.test(text)) {
      e.preventDefault();
      addRawTokens(text);
    }
  }

  const matched = expectedCount > 0 && certs.length === expectedCount;
  const excess = expectedCount > 0 && certs.length > expectedCount;

  return (
    <div className={`luka-cert-box${errorText ? ' is-invalid' : ''}`}>
      <div className="luka-cert-head">
        <span className="luka-label-row">
          <span>
            评级证书编号列表{agency ? `（机构 ${agency}）` : ''}
          </span>
          <span className="luka-req">*</span>
          <HelpTip text="输入单个证书号后按回车或点「+ 添加」；也可直接从表格粘贴多行/逗号分隔的编号，系统会自动拆分为标签并拦截重复编号。评级证号仅仓管内部可见，绝不透出给玩家。" />
        </span>
        <div className="luka-cert-head-right">
          <span className={`l-badge ${matched ? 'green' : excess ? 'red' : 'amber'}`}>
            已录入 {certs.length} / {expectedCount} 个
            {matched ? ' · 数量一致' : excess ? ` · 超出 ${certs.length - expectedCount} 个` : ` · 还差 ${Math.max(0, expectedCount - certs.length)} 个`}
          </span>
          {certs.length > 0 && !disabled && (
            <button
              type="button"
              className="luka-btn sm danger-ghost"
              onClick={() => {
                onChange([]);
                setLocalHint(null);
              }}
            >
              清空全部
            </button>
          )}
        </div>
      </div>

      <div className="luka-cert-input-row">
        <input
          type="text"
          className="luka-input luka-mono"
          disabled={disabled}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            if (localHint) setLocalHint(null);
          }}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder="输入证书编号后按回车或点「+ 添加」，也支持粘贴多个编号自动拆分（如 99001122）"
        />
        <button
          type="button"
          className="luka-btn primary"
          disabled={disabled || !draft.trim()}
          onClick={commitDraft}
        >
          + 添加证书号
        </button>
      </div>

      {certs.length > 0 ? (
        <div className="luka-cert-chips" role="list">
          {certs.map((cert, idx) => (
            <span key={cert} className="luka-cert-chip" role="listitem">
              <span className="luka-cert-idx">#{idx + 1}</span>
              <span className="luka-mono">{cert}</span>
              {!disabled && (
                <button
                  type="button"
                  className="luka-cert-chip-del"
                  aria-label={`删除证书号 ${cert}`}
                  onClick={() => onChange(certs.filter((_, i) => i !== idx))}
                >
                  ✕
                </button>
              )}
            </span>
          ))}
        </div>
      ) : (
        <div className="luka-cert-empty">
          暂未录入证书编号：请输入后点击「+ 添加证书号」或直接按 Enter 键生成标签
        </div>
      )}

      {localHint && <div className="luka-field-hint" style={{ color: '#B45309' }}>{localHint}</div>}
      {errorText && <div className="luka-field-err">{errorText}</div>}
    </div>
  );
}
