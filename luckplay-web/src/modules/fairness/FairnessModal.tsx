import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { ApiError, formatMinorAmount, webApi, type SeedsResponse } from '../../app/api';
import { useApp } from '../../app/store';
import { t } from '../../i18n';
import { toFriendlyErrorMessage } from '../../shared/errorHandler';
import { normalizeOrderNo, validPersonalCode, verifyByNumber } from './orderProof';

interface Props {
  open: boolean;
  initialOrderNo?: string | null;
  sourceDrawId?: string | null;
  onClose: () => void;
}

export function FairnessModal({open, ...props}: Props) {
  const {user, accountEpoch} = useApp();
  if (!open) return null;
  return <Verifier key={[accountEpoch,user?.id,props.sourceDrawId,props.initialOrderNo].join(':')} {...props} />;
}

function Verifier({initialOrderNo, sourceDrawId, onClose}: Omit<Props,'open'>) {
  const {locale, user, openAuthModal, bootstrap} = useApp();
  const navigate = useNavigate();
  const tr = (key: string) => t(locale,'fairness.' + key);
  const [ref, setRef] = useState(initialOrderNo ?? '');
  const [seeds, setSeeds] = useState<SeedsResponse | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(Boolean(user));
  const [notice, setNotice] = useState('');
  const [result, setResult] = useState<Awaited<ReturnType<typeof verifyByNumber>>>(null);
  const [saved, setSaved] = useState('');
  const [rotated, setRotated] = useState<number | null>(null);
  const uid = user?.id;

  useEffect(() => {
    if (!uid) return;
    setBusy(true);
    let ignore = false;
    // The vault stores only a numeric reference. Resolve it without revealing any seed.
    Promise.all([webApi.getFairnessSeeds(), sourceDrawId ? webApi.getDrawFairness(sourceDrawId) : null])
      .then(([data, proof]) => {
        if (ignore) return;
        setSeeds(data);
        setCode(data.active.client_seed);
        if (proof) setRef(proof.order_no);
      })
      .catch(err => { if (!ignore) setNotice(toFriendlyErrorMessage(err,locale)); })
      .finally(() => { if (!ignore) setBusy(false); });
    return () => {ignore = true;};
  }, [uid,sourceDrawId,locale]);

  useEffect(() => {
    function escape(e: KeyboardEvent) { if (e.key === 'Escape') onClose(); }
    document.addEventListener('keydown',escape);
    return () => document.removeEventListener('keydown',escape);
  },[onClose]);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    setRotated(null);
    try {
      await action();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'SEED_CHANGED') {
        setNotice(tr('changed'));
        try {
          const fresh = await webApi.getFairnessSeeds();
          setSeeds(fresh);
          setCode(fresh.active.client_seed);
        } catch { setSeeds(null); }
      } else {
        setNotice(err instanceof ApiError && err.status === 404 ? tr('notFound') : toFriendlyErrorMessage(err, locale));
      }
    } finally { setBusy(false); }
  }

  async function rotate(expected: string) {
    const {active,revealed,algo_id} = await webApi.rotateFairnessSeed(expected);
    setSeeds(prev => ({active,algo_id,history:[revealed,...(prev?.history ?? []).filter(h=>h.id!==revealed.id)].slice(0,30)}));
    setRotated(revealed.next_nonce);
    return revealed;
  }

  async function check() {
    setResult(null);
    const no = normalizeOrderNo(ref);
    if (!no) { setNotice(tr('badOrder')); return; }
    setRef(no);
    const proof = await verifyByNumber(no, webApi.getDrawFairness, rotate);
    if (!proof) setNotice(tr('incomplete'));
    setResult(proof);
  }

  async function save() {
    if (!validPersonalCode(code)) { setSaved(tr('invalidCode')); return; }
    const active = await webApi.updateClientSeed(code.trim());
    setSeeds(prev => prev && {...prev,active});
    setCode(active.client_seed);
    setSaved(tr('clientSeedSaved'));
  }

  function changeRef(value: string) {
    setRef(value); setResult(null); setNotice(''); setRotated(null);
  }

  return <div className="lp-modal-backdrop lp-proof-backdrop" onClick={onClose}>
    <div className="lp-fairness-modal fv" role="dialog" aria-modal="true" aria-label={tr('title')} onClick={e=>e.stopPropagation()}>
      <header><span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg></span>
        <h3>{tr('title')}</h3><button className="lp-icon-btn" onClick={onClose} aria-label={t(locale,'common.close')}>✕</button>
      </header>
      {!user ? <><p>{tr('loginHint')}</p><button className="lp-btn lp-btn-primary" onClick={()=>{onClose();openAuthModal();}}>{t(locale,'auth.signIn')}</button></> :
      <>
        <form onSubmit={e=>{e.preventDefault();void run(check);}}>
          <div className="fv-label"><label htmlFor="fv-order">{tr('orderNo')}</label>
            <button type="button" className="fv-link" onClick={()=>{onClose();navigate('/orders?tab=pulls');}}>{tr('orders')} ↗</button>
          </div>
          <div className="fv-form"><input id="fv-order" autoComplete="off" spellCheck={false} maxLength={64} value={ref} disabled={busy}
            placeholder={tr('drawIdPlaceholder')} onChange={e=>changeRef(e.target.value)}/>
            <button type="button" disabled={busy} onClick={()=>changeRef('')}>{tr('clear')}</button></div>
          <p className="fv-note">{tr(ref.trim()?'rotateHint':'inputHint')}</p>
          <button className="lp-btn lp-btn-primary fv-main" disabled={busy || !ref.trim()}>{tr('verifyBtn')}</button>
        </form>
        {notice && <p role="alert" className="lp-banner is-err">{notice}</p>}
        {rotated !== null && <small role="status">{t(locale,'fairness.rotated',{count:rotated})}</small>}
        {result && <>
          <div role="status" className={'fv-status'+(result.ok?'':' fv-bad')}><strong>{result.ok?'✓ '+tr('matchOk'):tr('matchFail')}</strong>
            <small>{tr(result.ok?'consistent':'mismatch')}</small></div>
          <div className="fv-label">{result.order.pack_display_name} · v{result.order.pool_version_no}<small>{result.order.order_no}</small></div>
          {result.rows.map(({hit, ticket, match, ok})=><section className="fv-card" key={hit.draw_nonce}>
            <div className="fv-row">
              {hit.front_image_url && <img src={hit.front_image_url} alt="" />}
              <div className="fv-info"><strong>{hit.sku_name}</strong><small>{ok ? '✓' : tr('matchFail')} · {hit.item_no}</small></div>
              {hit.frozen_fmv_minor != null && <strong>{formatMinorAmount(hit.frozen_fmv_minor, bootstrap?.display_decimals ?? 2, bootstrap?.display_symbol ?? '',hit.currency)}</strong>}
            </div>
            <div className="fv-numbers"><span>{tr('recordedTicket')}<b>{hit.ticket_no.toLocaleString()}</b></span>
              <span>{tr('computedTicket')}<b>{ticket.toLocaleString()}</b></span></div>
            <details className="fv-tech"><summary>{tr('details')}</summary>
              <p>{tr('cardResult')}　{match?.sku_name ?? '—'}<br/>{tr('range')}　{match?.ticket_start.toLocaleString()} – {match?.ticket_end.toLocaleString()}<br/>
              Nonce　{hit.draw_nonce}</p>
              <p>{tr('originalCode')}</p><code>{result.order.client_seed}</code>
              {tr('serverPlain')}<code>{result.order.server_seed_plain}</code>
              SHA-256 · {tr(result.hashOK?'hashPass':'hashFail')}<code>{result.order.server_seed_hash}</code>
              {tr('poolVersion')} · v{result.order.pool_version_no}<code>{result.order.pool_hash}</code>
              <small>{result.order.algo_id}</small>
            </details>
          </section>)}
          <button className="lp-btn lp-btn-secondary fv-main" onClick={onClose}>{tr('done')}</button>
        </>}
        <details className="fv-fold"><summary>{tr('how')}</summary><p>{tr('explain')}</p></details>
        {seeds && <>
          <details className="fv-fold"><summary>{tr('history')} <small>{t(locale,'fairness.current',{count:seeds.active.next_nonce})}</small></summary>
            <p>{tr('rotateDesc')}</p>
            <div className="fv-seed-box"><strong>{tr('activeHash')}</strong><code>{seeds.active.server_seed_hash}</code>
              <button className="lp-btn lp-btn-secondary" disabled={busy} onClick={()=>void run(async()=>{ await rotate(seeds.active.id); })}>{tr('rotateBtn')}</button>
            </div>
            <p>{tr('revealedHistory')}</p>
            {seeds.history.map(h=><details className="fv-past" key={h.id}>
              <summary>{tr('totalNonces')} {h.next_nonce} <small>{h.revealed_at && new Date(h.revealed_at).toLocaleString(locale)}</small></summary>
              <small>{tr('serverPlain')}</small><code>{h.server_seed_plain}</code>SHA-256<code>{h.server_seed_hash}</code>
            </details>)}
          </details>
          <details className="fv-fold"><summary>{tr('advanced')}</summary><p>{tr('codeHint')}</p>
            <label htmlFor="fv-code">{tr('clientSeed')}</label>
            <div className="fv-form"><input id="fv-code" autoComplete="off" maxLength={64} value={code} disabled={busy} onChange={e=>{setCode(e.target.value);setSaved('');}}/>
              <button disabled={busy} onClick={()=>{setCode(Array.from(crypto.getRandomValues(new Uint8Array(12)),b=>b.toString(16).padStart(2,'0')).join(''));setSaved('');}}>{tr('random')}</button>
            </div>
            <button className="lp-btn lp-btn-secondary" disabled={busy || code===seeds.active.client_seed} onClick={()=>void run(save)}>{tr('saveClientSeed')}</button>
            <small role="status">{saved}</small>
          </details>
        </>}
      </>}
    </div>
  </div>;
}
