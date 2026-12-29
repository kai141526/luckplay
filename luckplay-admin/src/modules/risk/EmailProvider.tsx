import { useEffect, useState } from 'react';
import { adminFetch } from '../../app/api';
import { useAdminFeedback } from '../../shared/ConfirmProvider';
import { providerCodes } from './providerRules';

type Settings = {
  sender_name?: string;
  from_address?: string;
  reply_to?: string;
  template_code?: string;
  timeout_ms?: number;
};
type Draft = { provider_code: string; version: number; config_json: Settings };
export function EmailProvider({ locale }: { locale: string }) {
  const t = (cn: string, tw: string, en: string) => (locale === 'en' ? en : locale === 'zh-Hant' ? tw : cn);
  const { notify } = useAdminFeedback();
  const [code, select] = useState(providerCodes[0]);
  const [draft, edit] = useState<Draft>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [revision, reload] = useState(0);
  const path = '/api/v1/admin/otp/providers/email?provider_code=' + code;
  useEffect(() => {
    let current = true;
    edit(undefined);
    setError('');
    adminFetch<Draft>(path)
      .then((d) => {
        if (current) edit(d);
      })
      .catch((e) => {
        if (current) setError(String(e));
      });
    return () => {
      current = false;
    };
  }, [path, revision]);
  const fields = [
    ['sender_name', t('发件人名称', '寄件人名稱', 'Sender name')],
    ['from_address', t('业务发件地址', '業務寄件地址', 'Business sender address')],
    ['reply_to', t('回复地址', '回覆地址', 'Reply address')],
    ['template_code', t('模板编码', '範本編碼', 'Template code')],
    ['timeout_ms', t('超时（毫秒）', '逾時（毫秒）', 'Timeout (ms)')],
  ] as const;
  async function save() {
    if (!draft || busy || draft.provider_code !== code) return;
    setBusy(true);
    setError('');
    try {
      edit(await adminFetch<Draft>(path, { method: 'PUT', body: JSON.stringify(draft) }));
      notify(
        'ok',
        t('已保存草稿，未启用投递', '已儲存草稿，未啟用投遞', 'Draft saved. Delivery remains disabled.'),
      );
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="luka-card otp-provider">
      <div className="otp-row">
        <strong>{t('邮箱供应商 · 全站共享', '郵箱供應商 · 全站共用', 'Global email providers')}</strong>
        <select
          className="luka-input"
          disabled={busy}
          aria-label={t('邮箱供应商', '郵箱供應商', 'Email provider')}
          value={code}
          onChange={(e) => {
            edit(undefined);
            select(e.target.value);
          }}
        >
          {providerCodes.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </div>
      <p>
        {t(
          '仅保存停用草稿，不切换当前通道。请使用业务邮箱，禁止填写密码或密钥。',
          '僅儲存停用草稿，不切換目前通道。請使用業務郵箱，禁止填寫密碼或金鑰。',
          'Disabled drafts only. Use business addresses. Never enter credentials.',
        )}
      </p>
      {error && <p role="alert">{error}</p>}
      {draft && draft.provider_code === code && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="otp-settings">
            {fields.map(([key, label]) => (
              <label key={key}>
                {label}
                <input
                  className="luka-input"
                  type={
                    key === 'timeout_ms'
                      ? 'number'
                      : key === 'reply_to' || key === 'from_address'
                        ? 'email'
                        : 'text'
                  }
                  disabled={busy}
                  min={1000}
                  max={5000}
                  maxLength={key === 'template_code' || key === 'sender_name' ? 64 : 254}
                  pattern={key === 'template_code' ? '[A-Za-z0-9_\\-]{1,64}' : undefined}
                  placeholder={key === 'timeout_ms' ? '1000–5000' : ''}
                  value={draft.config_json[key] ?? ''}
                  onChange={(e) =>
                    edit({
                      ...draft,
                      config_json: {
                        ...draft.config_json,
                        [key]:
                          key === 'timeout_ms'
                            ? e.target.value === ''
                              ? undefined
                              : Number(e.target.value)
                            : e.target.value,
                      },
                    })
                  }
                />
              </label>
            ))}
          </div>
          <div className="otp-row">
            <small>{draft.version ? 'v' + draft.version : t('尚未保存', '尚未儲存', 'Unsaved')}</small>
            <button type="submit" disabled={busy} className="luka-btn primary">
              {t('保存草稿', '儲存草稿', 'Save draft')}
            </button>
          </div>
        </form>
      )}
      {error && (
        <button className="luka-btn" disabled={busy} onClick={() => reload((v) => v + 1)}>
          {t('重新加载', '重新載入', 'Reload')}
        </button>
      )}
    </section>
  );
}
