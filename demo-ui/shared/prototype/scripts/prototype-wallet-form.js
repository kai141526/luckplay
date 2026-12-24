// Shared wallet editor. Preview-only data lives in memory for the active account.
window.PV_WALLET_FORM = (() => {
  'use strict';
  const D=window.PV_DATA, $=id=>document.getElementById(id);
  const choose = state => (...args)=>window.PV_VAULT_UI.pick(state,...args);
  function message(state,reason,def) {
    const t=choose(state);
    switch(reason) {
      case 'LIMIT':return t('Remove a wallet first. Limit 5.','Buang satu dompet dahulu. Had 5.','最多绑定 5 个地址，请先移除一个。','最多綁定 5 個地址，請先移除一個。');
      case 'IN_USE':return t('This address has a pending payout.','Bayaran ke alamat ini belum selesai.','该地址还有未完成的折现。','此地址還有未完成的折現。');
      case 'CHAIN':return t('Select a network.','Pilih rangkaian.','请选择网络。','請選擇網路。');
      case 'DUPLICATE':return t('Address already linked.','Alamat sudah dipautkan.','该地址已绑定。','此地址已綁定。');
      case 'TRC20':return t('Check the TRC20 address. It must start with T and have 34 characters.','Semak alamat TRC20. Mesti bermula dengan T dan ada 34 aksara.','请检查 TRC20 地址，应以 T 开头，共 34 位。','請檢查 TRC20 地址，應以 T 開頭，共 34 位。');
      case 'BEP20':return t('Check the BEP20 address. Use 0x and 40 hex digits.','Semak alamat BEP20. Gunakan 0x dan 40 digit heks.','请检查 BEP20 地址，应以 0x 开头，共 42 位。','請檢查 BEP20 地址，應以 0x 開頭，共 42 位。');
      case 'HOLDER':return t('Check the account holder.','Semak pemilik akaun.','请核对收款人。','請核對收款人。');
      default:return def;
    }
  }
  function fields(state,quick) {
    const t=choose(state),fx=D.FX_CONFIG, p=quick?'qusdt':'usdt-f';
    const addr=t('Wallet address','Alamat dompet','收款地址','收款地址');
    const network=t('Network','Rangkaian','网络','網路');
    const label=t('Name (optional)','Nama (pilihan)','备注（选填）','備註（選填）');
    const save=t('Link wallet','Paut dompet','绑定钱包','綁定錢包');
    const back=quick?t('Back','Kembali','返回','返回'):window.PV_VAULT_UI.cancel(state);
    return `<form class="vc-wallet" id="${p}-form" data-no-i18n="1" autocomplete="off">
      <div class="vc-network"><label for="${p}-chain">${network}</label>
        <select class="field-select" aria-label="${network}" id="${p}-chain">
          <option value="TRC20">TRC20 · Tron</option><option value="BEP20">BEP20 · BNB Chain</option>
        </select>
        <div class="vc-fee-small"><span>${t('Network fee','Caj rangkaian','网络费','網路費')}</span>
          <output class="num" id="${p}-fee">${fx.trc20FeeUsdt.toFixed(2)} USDT</output></div>
      </div>
      <div><label for="${p}-addr">${addr}</label>
        <input class="field-input mono" id="${p}-addr" aria-describedby="${p}-err" placeholder="T…" spellcheck="false" autocapitalize="none" autocomplete="off" maxlength="100">
        <p class="vc-error" role="alert" id="${p}-err"></p></div>
      <div><label for="${p}-${quick?'lbl':'label'}">${label}</label>
        <input class="field-input" id="${p}-${quick?'lbl':'label'}" maxlength="28"></div>
      <label class="vc-default"><input type="checkbox" id="${p}-def" ${window.PV_BANKS.getUsdtList().length?'':'checked disabled'}>
        ${t('Set as default','Jadikan lalai','设为默认','設為預設')}</label>
      <div class="vc-footer"><button class="vc-cancel" type="button" id="${p}-cancel">${back}</button>
        <button type="submit" class="btn-cobalt" id="${p}-save">${save}</button></div>
    </form>`;
  }
  function bind(state,quick,onBound,onBack) {
    const p=quick?'qusdt':'usdt-f', f=$(p+'-form'), uid=D.USER_WATERMARK.uid;
    if (!f) return;
    const chain=$(p+'-chain'),address=$(p+'-addr'),err=$(p+'-err'),fee=$(p+'-fee');
    const clear=()=>{err.textContent='';address.removeAttribute('aria-invalid');};
    address.oninput=clear;
    chain.onchange=()=>{
      clear();
      const tron=chain.value==='TRC20';
      address.placeholder=tron?'T…':'0x…';
      fee.value=(tron?D.FX_CONFIG.trc20FeeUsdt:D.FX_CONFIG.bep20FeeUsdt).toFixed(2)+' USDT';
    };
    $(p+'-cancel').onclick=onBack;
    window.PV_UI_UX.onSubmit(f,()=>{
      if (!state.isAuthenticated || uid!==D.USER_WATERMARK.uid || !f.isConnected) return;
      const result=window.PV_BANKS.addUsdt({chain:chain.value,address:address.value,
        label:$(p+(quick?'-lbl':'-label')).value.trim(),makeDefault:$(p+'-def').checked});
      if (!result.ok) {
        err.textContent=message(state,result.reason,result.msg);
        address.setAttribute('aria-invalid','true');address.focus();return;
      }
      onBound(result.wallet);
    });
  }
  function open(state,onBound,onBack) {
    const t=choose(state),M=window.PV_MODALS;
    M.open(t('Link USDT wallet','Paut dompet USDT','绑定 USDT 钱包','綁定 USDT 錢包'),
      `<section class="vc" data-no-i18n="1">${fields(state,true)}</section>`,false,onBack);
    bind(state,true,onBound,onBack || M.close);
  }
  return {fields,bind,open,message};
})();
