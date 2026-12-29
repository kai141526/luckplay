import { toFriendlyErrorMessage } from '../../shared/errorHandler';
import { useCallback, useEffect, useState } from 'react';
import { webApi, type PlayerAddressDTO } from '../../app/api';
import { useApp } from '../../app/store';
import { t } from '../../i18n';

interface Props {
  open: boolean;
  onClose: (selectedAddrId?: string) => void;
}

const EMPTY_FORM = {
  label: 'Home',
  postal_code: '',
  recipient_name: '',
  phone: '',
  address_line1: '',
  address_line2: '',
  city: '',
  state_province: '',
  is_default: false,
};

export function AddressBookModal({ open, onClose }: Props) {
  const { bootstrap, locale } = useApp();
  const siteCode = bootstrap?.site_code ?? 'TH';

  const [addresses, setAddresses] = useState<PlayerAddressDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await webApi.listAddresses();
      const list = res.addresses ?? [];
      setAddresses(list);
      if (list.length === 0) {
        setFormOpen(true);
        setEditingId(null);
        setForm({ ...EMPTY_FORM, is_default: true });
      }
    } catch (err) {
      setError(toFriendlyErrorMessage(err, locale));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      setFormOpen(false);
      setEditingId(null);
      void loadList();
    }
  }, [open, loadList]);

  if (!open) return null;

  const openCreate = () => {
    setEditingId(null);
    setForm({ ...EMPTY_FORM, is_default: addresses.length === 0 });
    setFormOpen(true);
    setError(null);
  };

  const openEdit = (addr: PlayerAddressDTO) => {
    setEditingId(addr.id);
    setForm({
      label: addr.label || 'Home',
      postal_code: addr.postal_code,
      recipient_name: addr.payload.recipient_name,
      phone: addr.payload.phone,
      address_line1: addr.payload.address_line1,
      address_line2: addr.payload.address_line2 ?? '',
      city: addr.payload.city,
      state_province: addr.payload.state_province,
      is_default: addr.is_default,
    });
    setFormOpen(true);
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = {
        postal_code: form.postal_code.trim(),
        label: form.label.trim() || 'Home',
        is_default: form.is_default,
        payload: {
          recipient_name: form.recipient_name.trim(),
          phone: form.phone.trim(),
          address_line1: form.address_line1.trim(),
          address_line2: form.address_line2.trim() || undefined,
          city: form.city.trim(),
          state_province: form.state_province.trim(),
          country_code: siteCode,
        },
      };
      const saved = editingId
        ? await webApi.updateAddress(editingId, payload)
        : await webApi.createAddress(payload);
      setFormOpen(false);
      setEditingId(null);
      await loadList();
      if (addresses.length === 0) {
        onClose(saved.id);
      }
    } catch (err) {
      setError(toFriendlyErrorMessage(err, locale));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    setSaving(true);
    setError(null);
    try {
      await webApi.deleteAddress(id);
      await loadList();
    } catch (err) {
      setError(toFriendlyErrorMessage(err, locale));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="lp-modal-backdrop" onClick={() => onClose()}>
      <div className="lp-fairness-modal" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
        <div className="lp-modal-head">
          <div>
            <h3>{t(locale, 'shipping.addrBookTitle')}</h3>
            <p className="lp-muted" style={{ margin: 0, fontSize: '0.82rem' }}>
              {t(locale, 'shipping.addrBookSub')}
            </p>
          </div>
          <button type="button" className="lp-icon-btn" onClick={() => onClose()}>
            ✕
          </button>
        </div>

        {error && <div className="lp-banner is-err">{error}</div>}

        {formOpen ? (
          <form onSubmit={(e) => void handleSubmit(e)} style={{ display: 'grid', gap: 10 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <label>
                <span className="lp-muted" style={{ fontSize: '0.8rem' }}>{t(locale, 'shipping.recipientName')}</span>
                <input
                  className="lp-input"
                  required
                  value={form.recipient_name}
                  onChange={(e) => setForm({ ...form, recipient_name: e.target.value })}
                />
              </label>
              <label>
                <span className="lp-muted" style={{ fontSize: '0.8rem' }}>{t(locale, 'shipping.phone')}</span>
                <input
                  className="lp-input mono"
                  required
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                />
              </label>
            </div>
            <label>
              <span className="lp-muted" style={{ fontSize: '0.8rem' }}>{t(locale, 'shipping.addressLine1')}</span>
              <input
                className="lp-input"
                required
                value={form.address_line1}
                onChange={(e) => setForm({ ...form, address_line1: e.target.value })}
              />
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
              <label>
                <span className="lp-muted" style={{ fontSize: '0.8rem' }}>{t(locale, 'shipping.city')}</span>
                <input
                  className="lp-input"
                  required
                  value={form.city}
                  onChange={(e) => setForm({ ...form, city: e.target.value })}
                />
              </label>
              <label>
                <span className="lp-muted" style={{ fontSize: '0.8rem' }}>{t(locale, 'shipping.stateProvince')}</span>
                <input
                  className="lp-input"
                  required
                  value={form.state_province}
                  onChange={(e) => setForm({ ...form, state_province: e.target.value })}
                />
              </label>
              <label>
                <span className="lp-muted" style={{ fontSize: '0.8rem' }}>{t(locale, 'shipping.postalCode')}</span>
                <input
                  className="lp-input mono"
                  required
                  placeholder="10110"
                  value={form.postal_code}
                  onChange={(e) => setForm({ ...form, postal_code: e.target.value })}
                />
              </label>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.85rem' }}>
                <input
                  type="checkbox"
                  checked={form.is_default}
                  onChange={(e) => setForm({ ...form, is_default: e.target.checked })}
                />
                <span>{t(locale, 'shipping.setDefault')}</span>
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.82rem' }}>
                <span>{t(locale, 'shipping.labelTag')}</span>
                <input
                  className="lp-input"
                  style={{ width: 100 }}
                  value={form.label}
                  onChange={(e) => setForm({ ...form, label: e.target.value })}
                />
              </label>
            </div>
            <div className="lp-summary-actions" style={{ marginTop: 8 }}>
              {addresses.length > 0 && (
                <button type="button" className="lp-btn lp-btn-secondary" onClick={() => setFormOpen(false)} disabled={saving}>
                  {t(locale, 'vault.cancelBtn')}
                </button>
              )}
              <button type="submit" className="lp-btn lp-btn-primary" disabled={saving}>
                {saving ? '...' : t(locale, 'shipping.saveAddressBtn')}
              </button>
            </div>
          </form>
        ) : (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <span className="lp-muted" style={{ fontSize: '0.84rem' }}>
                {addresses.length} / 10
              </span>
              {addresses.length < 10 && (
                <button type="button" className="lp-btn lp-btn-primary lp-btn-sm" onClick={openCreate}>
                  {t(locale, 'shipping.addAddressBtn')}
                </button>
              )}
            </div>
            {loading ? (
              <div className="lp-empty-box">Loading...</div>
            ) : (
              <div style={{ display: 'grid', gap: 10 }}>
                {addresses.map((a) => (
                  <div key={a.id} className="lp-field-card" style={{ display: 'grid', gap: 6 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                        <strong>{a.payload.recipient_name}</strong>
                        <span className="lp-micro-tag">{a.label}</span>
                        {a.is_default && <span className="lp-pill-ok">{t(locale, 'shipping.defaultTag')}</span>}
                        {a.shipping_supported ? (
                          <span className="lp-pill-ok">{t(locale, 'shipping.zoneSupported')}</span>
                        ) : (
                          <span className="lp-pill-warn">{t(locale, 'shipping.zoneUnsupportedTag')}</span>
                        )}
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button type="button" className="lp-btn lp-btn-secondary lp-btn-sm" onClick={() => openEdit(a)}>
                          {t(locale, 'shipping.editBtn')}
                        </button>
                        <button
                          type="button"
                          className="lp-btn lp-btn-secondary lp-btn-sm"
                          disabled={saving}
                          onClick={() => void handleDelete(a.id)}
                        >
                          {t(locale, 'shipping.deleteBtn')}
                        </button>
                      </div>
                    </div>
                    <div className="lp-muted" style={{ fontSize: '0.84rem' }}>
                      {a.payload.address_line1}, {a.payload.city}, {a.payload.state_province}{' '}
                      <strong className="mono">{a.postal_code}</strong>
                    </div>
                    <div className="lp-muted mono" style={{ fontSize: '0.8rem' }}>
                      {a.payload.phone}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
