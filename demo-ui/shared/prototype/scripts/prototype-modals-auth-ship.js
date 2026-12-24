// Email OTP entry and 15-slot shipping checkout.
window.PV_AUTH_SHIP = (function () {
  const D = window.PV_DATA, I = window.PV_I18N, L = window.PV_LEDGER, G = window.PV_GROWTH;
  const r2 = function (v) { return Math.round((Number(v) || 0) * 100) / 100; };
  let otpResendTimer = null;
  function clearOtpTimer() { if (otpResendTimer) { clearInterval(otpResendTimer); otpResendTimer = null; } }
  function openModal(title, html, wide, modalClass, onClose) {
    clearOtpTimer();
    if (!window.PV_MODALS) return;
    window.PV_MODALS.open(title, html, wide, onClose);
    const card = document.getElementById('pv-modal-card');
    if (card) { card.classList.remove('is-auth-split'); if (modalClass) card.classList.add(modalClass); }
  }
  function closeModal() {
    clearOtpTimer();
    const card = document.getElementById('pv-modal-card');
    if (card) card.classList.remove('is-auth-split');
    if (window.PV_MODALS) window.PV_MODALS.close();
  }
  const quoteShipping = (...args) => window.PV_SHIPPING_REFUNDS.quoteShipping(...args);

  function openAuthBindModal(state, refresh, opts = {}) {
    let step = 'email', emailVal = state.isAuthenticated ? state.userEmail : '', errMsg = '', invErr = '', resendSec = 60;
    const canBindInvite = function () { return D.REFERRAL_CONFIG.enabled===true&&LP_RULES.canInvite(); };
    let inviteVal = canBindInvite() ? (state.pendingUrlRef || '') : '';
    let showInvite = canBindInvite() && !!inviteVal;
    let pausedAfterEntry = false;
    function hideUnavailableInvite() {
      if (signup && showInvite && inviteVal && D.REFERRAL_CONFIG.enabled === false) pausedAfterEntry = true;
      showInvite = false; inviteVal = ''; invErr = '';
    }
    const params = new URLSearchParams(location.search);
    const demo = params.get('authDemo');
    let signup = opts.mode === 'signup' || (!opts.mode && (showInvite || params.get('authMode') === 'signup'));
    let failOtp = demo === 'otp-error';
    const desktop = matchMedia('(min-width: 961px)');
    const still = matchMedia('(prefers-reduced-motion: reduce)');
    const viewport = window.visualViewport;
    const backdrop = document.getElementById('pv-modal-backdrop');
    const lang = state.lang || 'en';
    const t = (en, ms, zh, traditional) => I.pick(lang, {en, ms, 'zh-Hans':zh, 'zh-Hant':traditional});
    const asset = url => window.previewAsset?.(url) || url;
    const pane = document.createElement('div');
    pane.className = 'auth-film';
    let film, control, paused = false, denied = demo === 'denied', closed = false;

    function syncViewport() {
      const h = viewport?.height || window.innerHeight;
      backdrop.style.setProperty('--auth-height', h + 'px');
      backdrop.style.setProperty('--auth-top', (viewport?.offsetTop || 0) + 'px');
      backdrop.classList.toggle('auth-short', h < 540);
      if (h < 540 && document.activeElement?.matches('.auth-form-pane input')) {
        document.activeElement.scrollIntoView({block:'nearest', behavior:'instant'});
      }
    }
    function buttonState(playing) {
      if (!control) return;
      const label = playing
        ? t('Pause video','Jeda video','暂停影片','暫停影片')
        : t('Play video','Mainkan video','播放影片','播放影片');
      control.setAttribute('aria-label', label);
      control.title = label;
      const drawing = playing ? 'M6 4h4v16H6z M14 4h4v16h-4z' : 'M6 3l14 9-14 9z';
      control.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="' + drawing + '"/></svg>';
    }
    function unload() {
      if (film) {
        film.onplaying = film.onpause = film.onerror = null;
        film.pause();
        film.removeAttribute('src');
        film.load();
        film.remove();
        control.remove();
        film = control = null;
      }
    }
    function resume() {
      if (!film || paused || closed || document.hidden || !film.paused) return;
      const current = film;
      current.play().catch(err => {
        if (film !== current || err.name === 'AbortError') return;
        paused = true;
        current.hidden = true;
        buttonState(false);
      });
    }
    function updateMedia() {
      if (closed) return;
      const grid = backdrop.querySelector('.auth-split-grid');
      if (!grid || !desktop.matches) {
        unload();
        pane.replaceChildren();
        pane.remove();
        return;
      }
      if (pane.parentElement !== grid) grid.append(pane);
      if (!pane.firstChild) {
        const poster = new Image();
        poster.alt = '';
        poster.src = asset('./assets/brand-film/prism.jpg');
        pane.append(poster);
      }
      if (still.matches) { unload(); return; }
      if (!film) {
        film = document.createElement('video');
        film.setAttribute('aria-hidden', 'true');
        film.muted = film.defaultMuted = film.loop = film.playsInline = true;
        film.preload = 'none';
        film.poster = pane.firstChild.src;
        film.hidden = true;
        film.src = asset('./assets/brand-film/prism.mp4');
        control = document.createElement('button');
        control.type = 'button';
        control.className = 'auth-playback';
        buttonState(false);
        film.onplaying = () => { film.hidden = false; buttonState(true); };
        film.onpause = () => buttonState(false);
        film.onerror = () => { film.hidden = true; control.hidden = true; };
        control.onclick = () => {
          paused = !film.paused;
          if (paused) film.pause();
          else resume();
        };
        pane.append(film, control);
        if (denied) { denied = false; paused = true; }
      }
      if (document.hidden) film.pause();
      else resume();
    }
    function cleanup() {
      closed = true;
      clearOtpTimer();
      unload();
      pane.replaceChildren();
      pane.remove();
      desktop.removeEventListener('change', updateMedia);
      still.removeEventListener('change', updateMedia);
      document.removeEventListener('visibilitychange', updateMedia);
      viewport?.removeEventListener('resize', syncViewport);
      viewport?.removeEventListener('scroll', syncViewport);
      backdrop.style.removeProperty('--auth-height');
      backdrop.style.removeProperty('--auth-top');
      backdrop.classList.remove('auth-short');
    }
    desktop.addEventListener('change', updateMedia);
    still.addEventListener('change', updateMedia);
    document.addEventListener('visibilitychange', updateMedia);
    viewport?.addEventListener('resize', syncViewport);
    viewport?.addEventListener('scroll', syncViewport);

    function renderBody() {
      clearOtpTimer();
      const lang = state.lang || 'en', rc = D.REFERRAL_CONFIG;
      const referral = window.PV_CASHIER_DETAIL && typeof window.PV_CASHIER_DETAIL.referralRules === 'function' ? window.PV_CASHIER_DETAIL.referralRules() : {enabled:canBindInvite(),inviteeBonusPct:rc.inviteeBonusPct};
      const referralOpen = signup && referral.enabled !== false && canBindInvite();
      if (referral.enabled === false || !canBindInvite()) hideUnavailableInvite();
      const inviteBonus = Number.isFinite(referral.inviteeBonusPct) ? `+${referral.inviteeBonusPct}%` : '';
      const threshold = I.qualifyingDeposit(lang,D.SITES[state.site]);
      const heading = step === 'email'
        ? I.t(lang, signup ? 'guestSignup' : 'guestLogin')
        : I.pick(lang, { en: 'Enter 6-Digit Code', ms: 'Masukkan Kod 6 Digit', 'zh-Hans': '输入 6 位邮箱验证码', 'zh-Hant': '輸入 6 位電子郵件驗證碼' });
      const subTxt = step === 'email'
        ? (signup
          ? t('Verify your email to join Luckplay.', 'Sahkan e-mel untuk menyertai Luckplay.', '验证邮箱，创建 Luckplay 账户。', '驗證信箱，建立 Luckplay 帳戶。')
          : t('New email? Verification creates your account.', 'E-mel baharu? Pengesahan membuka akaun.', '验证码登录，新邮箱自动注册。', '驗證碼登入，新信箱自動註冊。'))
        : I.pick(lang, { en: `Code sent to ${emailVal}`, ms: `Kod dihantar ke ${emailVal}`, 'zh-Hans': `验证码已发送至 ${emailVal}`, 'zh-Hant': `驗證碼已發送至 ${emailVal}` });

      const formHtml = step === 'email' ? `
        <form id="auth-email-form" novalidate>
          ${signup && state.firstTopupPromoOn !== false && LP_RULES.firstReady() ?
            `<p>${D.esc(I.pick(lang,{en:`A first deposit of ${threshold} covers base shipping on one box.`,
              ms:`Deposit pertama ${threshold} menanggung pos asas satu kotak.`,'zh-Hans':`首充满 ${threshold}，可免一箱基础运费。`,
              'zh-Hant':`首儲滿 ${threshold}，可免一箱基本運費。`}))}</p>` : ''}
          <div class="auth-input-wrap">
            <label for="auth-email-in" class="dep-field-lbl">${D.esc(I.pick(lang, { en: 'Email', ms: 'E-mel', 'zh-Hans': '邮箱', 'zh-Hant': '信箱' }))}</label>
            <input type="email" class="field-input auth-email-input ${errMsg ? 'is-err' : ''}" id="auth-email-in" aria-invalid="${errMsg ? 'true' : 'false'}"${errMsg ? ' aria-describedby="auth-email-err"' : ''} autocomplete="email" autocapitalize="none" spellcheck="false" inputmode="email" enterkeyhint="send" placeholder="${D.esc(I.pick(lang, { en: 'name@example.com', ms: 'nama@contoh.com', 'zh-Hans': '输入邮箱地址', 'zh-Hant': '輸入信箱地址' }))}" value="${D.esc(emailVal)}" required>
            ${errMsg ? `<div class="dep-field-err" id="auth-email-err" role="alert">${D.esc(errMsg)}</div>` : ''}
          </div>
          ${referralOpen && showInvite ? `<div class="auth-input-wrap"><label for="auth-invite-in" class="dep-field-lbl">${D.esc(I.pick(lang, { en: `Friend Invite Code${inviteBonus ? ` (${inviteBonus} First Top-Up)` : ''}`, ms: `Kod Jemputan${inviteBonus ? ` (${inviteBonus})` : ''}`, 'zh-Hans': `好友邀请码${inviteBonus ? `（选填，首充 ${inviteBonus}）` : ''}`, 'zh-Hant': `好友邀請碼${inviteBonus ? `（選填，首儲 ${inviteBonus}）` : ''}` }))}</label><input type="text" class="field-input mono ${invErr ? 'is-err' : ''}" id="auth-invite-in" aria-invalid="${invErr ? 'true' : 'false'}"${invErr ? ' aria-describedby="auth-invite-err"' : ''} style="width:100%" placeholder="LP-7K2A" value="${D.esc(inviteVal)}">${invErr ? `<div class="dep-field-err" id="auth-invite-err" role="alert">${D.esc(invErr)}</div>` : `<div style="font-size:var(--ui-caption, 12px);color:var(--ink-muted);margin-top:4px">${D.esc(I.pick(lang, { en: 'Bind at sign up only. The rate, window and per-friend cap lock when bound.', ms: 'Ikat semasa daftar sahaja. Kadar, tempoh dan had setiap rakan dikunci semasa ikatan.', 'zh-Hans': '仅限注册时绑定；绑定后锁定比例、期限和单人上限。', 'zh-Hant': '僅限註冊時綁定；綁定後鎖定比例、期限和單人上限。' }))}</div>`}</div>` : ''}
          <button type="submit" class="btn-cobalt" id="auth-send-otp-btn" ${(errMsg || invErr) ? 'disabled' : ''} style="width:100%;min-height:46px;font-size:0.92rem">${D.esc(I.pick(lang, { en: 'Get Email Code', ms: 'Dapatkan Kod E-mel', 'zh-Hans': '获取邮箱验证码', 'zh-Hant': '獲取信箱驗證碼' }))}</button>
        </form>
        ${referralOpen ? `<button type="button" class="auth-invite-toggle" id="auth-toggle-inv" aria-expanded="${showInvite}">${D.esc(showInvite ? I.pick(lang, { en: 'Hide invite code', ms: 'Sembunyikan kod', 'zh-Hans': '收起邀请码', 'zh-Hant': '收起邀請碼' }) : I.pick(lang, { en: `Have a friend's invite code${inviteBonus ? `? (${inviteBonus} bonus)` : '?'}`, ms: `Ada kod jemputan${inviteBonus ? `? (${inviteBonus})` : '?'}`, 'zh-Hans': `有好友邀请码？${inviteBonus ? `（首充 ${inviteBonus}）` : ''}`, 'zh-Hant': `有好友邀請碼？${inviteBonus ? `（首儲 ${inviteBonus}）` : ''}` }))}</button>` : ''}
      ` : `
        <form id="auth-otp-form" novalidate>
          <div style="text-align:center;margin-bottom:4px"><button type="button" class="auth-invite-toggle" id="auth-edit-email" style="margin:0">${D.esc(I.pick(lang, { en: 'Change email', ms: 'Tukar e-mel', 'zh-Hans': '更换邮箱', 'zh-Hant': '更換信箱' }))}</button></div>
          <input class="auth-otp-digit ${errMsg ? 'is-err' : ''}" id="auth-otp-in" type="text" inputmode="numeric"
            autocomplete="one-time-code" maxlength="6" enterkeyhint="done" required
            aria-label="${D.esc(heading)}" aria-invalid="${!!errMsg}"${errMsg ? ' aria-describedby="auth-otp-err"' : ''}>
          ${errMsg ? `<div class="dep-field-err" id="auth-otp-err" role="alert" style="text-align:center;margin:-4px 0 12px">${D.esc(errMsg)}</div>` : ''}
          <button type="submit" class="btn-cobalt" id="auth-verify-otp-btn" disabled style="width:100%;min-height:46px;font-size:0.92rem">${D.esc(I.pick(lang, { en: 'Verify and continue', ms: 'Sahkan & Masuk', 'zh-Hans': '验证并登录', 'zh-Hant': '驗證並登入' }))}</button>
          <div id="auth-otp-status" role="status" style="text-align:center"></div>
          <div style="text-align:center;margin-top:10px"><button type="button" class="auth-invite-toggle" id="auth-resend-btn" ${resendSec > 0 ? 'disabled' : ''} style="margin:0;${resendSec > 0 ? 'color:var(--ink-secondary);opacity:1;cursor:default' : ''}">${resendSec > 0 ? D.esc(I.pick(lang, { en: `Resend code in ${resendSec}s`, ms: `Hantar semula ${resendSec}s`, 'zh-Hans': `${resendSec} 秒后可重新发送`, 'zh-Hant': `${resendSec} 秒後可重新發送` })) : D.esc(I.pick(lang, { en: 'Resend code', ms: 'Hantar semula kod', 'zh-Hans': '重新发送验证码', 'zh-Hant': '重新發送驗證碼' }))}</button></div>
        </form>
      `;

      const tLbl = I.pick(lang, { th:'ข้อกำหนดของ Luckplay', en: 'Terms', ms: 'Terma', 'zh-Hans': '服务条款', 'zh-Hant': '服務條款' });
      const pLbl = I.pick(lang, { th:'นโยบายความเป็นส่วนตัว', en: 'Privacy Policy', ms: 'Dasar Privasi', 'zh-Hans': '隐私政策', 'zh-Hant': '隱私權政策' });
      const legalHtml = I.pick(lang, {
        th: `เมื่อดำเนินการต่อ คุณยอมรับ<span class="auth-policies"><button type="button" class="auth-legal-link" aria-expanded="false" aria-controls="auth-legal-preview" data-auth-legal="terms">${D.esc(tLbl)}</button> และ <button type="button" class="auth-legal-link" aria-expanded="false" aria-controls="auth-legal-preview" data-auth-legal="privacy">${D.esc(pLbl)}</button></span>`,
        en: `By continuing, you agree to Luckplay <span class="auth-policies"><button type="button" class="auth-legal-link" aria-expanded="false" aria-controls="auth-legal-preview" data-auth-legal="terms">${D.esc(tLbl)}</button> &amp; <button type="button" class="auth-legal-link" aria-expanded="false" aria-controls="auth-legal-preview" data-auth-legal="privacy">${D.esc(pLbl)}</button></span>`,
        ms: `Dengan meneruskan, anda bersetuju dengan <span class="auth-policies"><button type="button" class="auth-legal-link" aria-expanded="false" aria-controls="auth-legal-preview" data-auth-legal="terms">${D.esc(tLbl)}</button> &amp; <button type="button" class="auth-legal-link" aria-expanded="false" aria-controls="auth-legal-preview" data-auth-legal="privacy">${D.esc(pLbl)}</button></span> Luckplay`,
        'zh-Hans': `继续即表示同意 Luckplay <span class="auth-policies"><button type="button" class="auth-legal-link" aria-expanded="false" aria-controls="auth-legal-preview" data-auth-legal="terms">${D.esc(tLbl)}</button>与<button type="button" class="auth-legal-link" aria-expanded="false" aria-controls="auth-legal-preview" data-auth-legal="privacy">${D.esc(pLbl)}</button></span>`,
        'zh-Hant': `繼續即表示同意 Luckplay <span class="auth-policies"><button type="button" class="auth-legal-link" aria-expanded="false" aria-controls="auth-legal-preview" data-auth-legal="terms">${D.esc(tLbl)}</button>與<button type="button" class="auth-legal-link" aria-expanded="false" aria-controls="auth-legal-preview" data-auth-legal="privacy">${D.esc(pLbl)}</button></span>`
      });
      openModal(heading, `
        <div class="auth-split-grid ${step === 'otp' ? 'is-otp-step' : ''} ${errMsg ? 'is-has-err' : ''}">
          <button type="button" class="auth-close-float" id="auth-close-x" aria-label="${I.pick(lang,{en:'Close',ms:'Tutup','zh-Hans':'关闭','zh-Hant':'關閉'})}">${D.ICONS.close}</button>
          <div class="auth-form-pane">
            <div class="auth-brand-center">
              ${(window.PV_BRAND_ICONS && window.PV_BRAND_ICONS.renderLuckplayMark) ? window.PV_BRAND_ICONS.renderLuckplayMark(38) : ''}
              <h2>${D.esc(heading)}</h2><p>${D.esc(subTxt)}</p>
            </div>
            ${formHtml}
            ${step === 'email' ? `<button type="button" class="auth-invite-toggle auth-switch" id="auth-switch">${D.esc(signup
              ? t('Already a member? Log in','Sudah ada akaun? Log masuk','已有账户？登录','已有帳戶？登入')
              : t('New here? Sign up','Belum ada akaun? Daftar','没有账户？注册','沒有帳戶？註冊'))}</button>` : ''}
            <div class="auth-legal-note">${legalHtml}<div class="auth-legal-preview hidden" id="auth-legal-preview"></div></div>
          </div>
        </div>
      `, true, 'is-auth-split', cleanup);
      syncViewport();
      updateMedia();
      document.getElementById('auth-switch')?.addEventListener('click', () => {
        signup = !signup; pausedAfterEntry = false;
        errMsg = invErr = '';
        renderBody();
      });

      const closeX = document.getElementById('auth-close-x');
      if (closeX) closeX.addEventListener('click', closeModal);
      document.querySelectorAll('[data-auth-legal]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          const box = document.getElementById('auth-legal-preview'); if (!box) return;
          btn.focus({preventScroll:true});
          if (btn.getAttribute('aria-expanded')==='true') {
            btn.setAttribute('aria-expanded','false');
            box.classList.add('hidden');
            box.textContent='';
            return;
          }
          const kind = btn.getAttribute('data-auth-legal');
          const msg = kind === 'terms'
            ? I.pick(lang, { th:'เงื่อนไข Luckplay ไทย สำหรับผู้สะสมอายุ 18 ปีขึ้นไป สินค้าโปเกมอนและวันพีซเป็นของจริงทั้งหมด ตรวจสอบโอกาสได้จาก 100 ล้านหมายเลข ขายคืน 93% และถอนเงิน 85% ตามสิทธิ์', en: 'Luckplay TH Terms: 100% physical Pokémon & One Piece TCG, 18+ collector accounts, verifiable 1e8 draw odds, 93% Sell Back / 85% Cashout.', ms: 'Terma Luckplay TH: 100% TCG fizikal, akaun 18+, cabutan adil 1e8, jual balik 93% / cashout 85%.', 'zh-Hans': '服务条款摘要：100% 实体宝可梦与海贼王 TCG，仅限 18 岁以上用户，公开 1e8 可验证概率，支持 93% 卖回与 85% 折现。', 'zh-Hant': '服務條款摘要：100% 實體寶可夢與航海王 TCG，僅限 18 歲以上用戶，公開 1e8 可驗證機率，支援 93% 賣回與 85% 折現。' })
            : I.pick(lang,{en:'Use your email to sign in. No ID upload is required. Saved addresses are used to arrange shipping.',th:'เข้าสู่ระบบด้วยอีเมล ไม่ต้องอัปโหลดบัตรประจำตัว ใช้ที่อยู่ที่บันทึกไว้เพื่อจัดส่งเท่านั้น','zh-Hans':'使用邮箱验证码登录，无需上传身份证件。收件地址仅用于发货。','zh-Hant':'使用信箱驗證碼登入，無需上傳身分證件。收件地址僅用於出貨。'});
          document.querySelectorAll('[data-auth-legal]').forEach(function (link) { link.setAttribute('aria-expanded', String(link === btn)); });
          box.setAttribute('role','region');
          box.setAttribute('aria-label',btn.textContent.trim());
          box.setAttribute('aria-live','polite');
          box.textContent=msg;
          box.classList.remove('hidden');
          box.scrollTop=0;
          box.tabIndex=box.scrollHeight>box.clientHeight ? 0 : -1;
          box.scrollIntoView({block:'nearest'});
        });
      });
      if (step === 'email') {
        const emIn = document.getElementById('auth-email-in'), invIn = document.getElementById('auth-invite-in'), sendBtn = document.getElementById('auth-send-otp-btn');
        if (emIn) {
          if (!invErr) emIn.focus();
          emIn.addEventListener('input', function () {
            const cur = (emIn.value || '').trim();
            emailVal = cur;
            const ok = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cur);
            if (errMsg && ok) { errMsg = ''; emIn.classList.remove('is-err'); emIn.setAttribute('aria-invalid', 'false'); emIn.removeAttribute('aria-describedby'); const eEl = document.getElementById('auth-email-err'); if (eEl) eEl.remove(); }
            if (sendBtn) sendBtn.disabled = (!!errMsg && !ok) || !!invErr;
          });
        }
        if (invIn) {
          if (invErr) invIn.focus();
          invIn.addEventListener('input', function () {
            inviteVal = (invIn.value || '').trim(); pausedAfterEntry = false;
            if (invErr) { invErr = ''; invIn.classList.remove('is-err'); invIn.setAttribute('aria-invalid', 'false'); invIn.removeAttribute('aria-describedby'); const ie = document.getElementById('auth-invite-err'); if (ie) ie.remove(); }
            if (sendBtn) sendBtn.disabled = !!errMsg;
          });
        }
        const togInv = document.getElementById('auth-toggle-inv');
        if (togInv) togInv.addEventListener('click', function () { emailVal = (emIn && emIn.value || '').trim(); showInvite = !showInvite; invErr = ''; renderBody(); document.getElementById(showInvite ? 'auth-invite-in' : 'auth-toggle-inv')?.focus(); });
        window.PV_UI_UX.onSubmit(document.getElementById('auth-email-form'), function () {
          const v = (emIn ? emIn.value : '').trim().toLowerCase();
          emailVal = v;
          if (!v || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) {
            errMsg = !v ? I.pick(lang, { en: 'Please enter your email address.', ms: 'Sila masukkan alamat e-mel.', 'zh-Hans': '请输入邮箱地址。', 'zh-Hant': '請輸入信箱地址。' }) : I.pick(lang, { en: 'Please enter a valid email address.', ms: 'Masukkan alamat e-mel yang sah.', 'zh-Hans': '请输入有效的邮箱地址。', 'zh-Hant': '請輸入有效的電子郵件地址。' });
            renderBody(); return;
          }
          if (window.PV_ACCOUNT_SESSION.isRetired(v)) {
            errMsg = I.pick(lang,{en:'Use your updated login email.',ms:'Gunakan e-mel log masuk baharu.','zh-Hans':'请使用更新后的登录邮箱。','zh-Hant':'請使用更新後的登入信箱。'});
            renderBody(); return;
          }
          const invEl = document.getElementById('auth-invite-in');
          if (invEl) inviteVal = invEl.value.trim();
          if (!canBindInvite()) hideUnavailableInvite();
          // Before verification the registry still points to the previous (or sample) UID.
          // Only validate syntax here. bindReferralCode checks ownership after syncAccountSession.
          if (signup && showInvite && inviteVal && canBindInvite()) {
            inviteVal = inviteVal.toUpperCase();
            if (!/^LP-[A-Z0-9]{4}$/.test(inviteVal)) {
              invErr = t('Use LP- and four letters or digits, e.g. LP-7K2A.',
                'Gunakan LP- dan empat huruf atau digit, misalnya LP-7K2A.',
                '请输入 LP- 加 4 位字母或数字，例如 LP-7K2A。',
                '請輸入 LP- 加 4 位字母或數字，例如 LP-7K2A。');
              renderBody(); return;
            }
          }
          emailVal = v; errMsg = ''; invErr = ''; step = 'otp'; resendSec = 60; renderBody();
        });
      } else {
        const input = document.getElementById('auth-otp-in');
        const verify = document.getElementById('auth-verify-otp-btn');
        input.focus();
        input.addEventListener('input', () => {
          input.value = input.value.replace(/[^0-9]/g, '').slice(0,6);
          verify.disabled = input.value.length !== 6;
          if (!errMsg) return;
          errMsg = '';
          input.classList.remove('is-err');
          input.setAttribute('aria-invalid','false');
          input.removeAttribute('aria-describedby');
          document.getElementById('auth-otp-err')?.remove();
        });
        input.addEventListener('paste', event => {
          const digits = event.clipboardData?.getData('text').replace(/[^0-9]/g,'');
          if (digits?.length !== 6) return;
          event.preventDefault();
          input.value = digits;
          input.dispatchEvent(new Event('input'));
        });
        otpResendTimer = setInterval(function () {
          resendSec = Math.max(0, resendSec - 1);
          const rb = document.getElementById('auth-resend-btn');
          if (!rb) { clearOtpTimer(); return; }
          if (resendSec <= 0) { clearOtpTimer(); rb.disabled = false; rb.style.color = ''; rb.style.cursor = 'pointer'; rb.style.opacity = '1'; rb.textContent = I.pick(lang, { en: 'Resend code', ms: 'Hantar semula kod', 'zh-Hans': '重新发送验证码', 'zh-Hant': '重新發送驗證碼' }); }
          else rb.textContent = I.pick(lang, { en: `Resend code in ${resendSec}s`, ms: `Hantar semula ${resendSec}s`, 'zh-Hans': `${resendSec} 秒后可重新发送`, 'zh-Hant': `${resendSec} 秒後可重新發送` });
        }, 1000);
        const editBtn = document.getElementById('auth-edit-email');
        if (editBtn) editBtn.addEventListener('click', function () { step = 'email'; errMsg = ''; renderBody(); });
        const resendBtn = document.getElementById('auth-resend-btn');
        if (resendBtn) window.PV_UI_UX.onClick(resendBtn, function () {
          if(resendSec>0)return;
          resendSec=60; errMsg=''; renderBody();
          const status=document.getElementById('auth-otp-status');
          if(status){
            status.textContent=I.pick(lang,{en:'Code sent again',ms:'Kod dihantar semula','zh-Hans':'验证码已重新发送','zh-Hant':'驗證碼已重新發送'});
            setTimeout(()=>{status.textContent='';},3000);
          }
        });
        window.PV_UI_UX.onSubmit(document.getElementById('auth-otp-form'), async function () {
          const code = input.value;
          if (failOtp) {
            failOtp = false;
            errMsg = t('Incorrect code. Try again.', 'Kod salah. Cuba lagi.', '验证码有误，请重新输入。', '驗證碼有誤，請重新輸入。');
            renderBody(); return;
          }
          if (!/^\d{6}$/.test(code)) {
            errMsg = I.pick(lang, { en: 'Please enter the 6-digit verification code.', ms: 'Sila masukkan kod 6 digit.', 'zh-Hans': '请输入完整的 6 位数字验证码。', 'zh-Hant': '請輸入完整的 6 位數字驗證碼。' });
            renderBody(); return;
          }
          state.userEmail = emailVal;
          state.freshGuestLogin=!state.isAuthenticated;
          state.isAuthenticated = true;
          const sess = (G && G.syncAccountSession) ? G.syncAccountSession(state) : { isNew: false };
          state.freshGuestLogin=false;
          let msg=I.pick(lang, {en:'Signed in',ms:'Log masuk berjaya','zh-Hans':'已登录','zh-Hant':'已登入'}), needsReview=false;
          if (signup && sess.isNew && !D.REFERRAL_CONFIG.boundCode &&
              (pausedAfterEntry || (showInvite && inviteVal && D.REFERRAL_CONFIG.enabled === false))) {
            msg=I.pick(lang,{en:'Registration complete. Invitations are paused. Invite code not applied.',
              th:'สมัครสมาชิกสำเร็จ กิจกรรมเชิญเพื่อนหยุดชั่วคราว จึงไม่ได้ผูกรหัสเชิญ',
              'zh-Hans':'注册成功，邀请活动已暂停，邀请码未绑定。','zh-Hant':'註冊成功，邀請活動已暫停，邀請碼未綁定。'});
            needsReview=true;
          } else if (signup && showInvite && inviteVal && canBindInvite() && !D.REFERRAL_CONFIG.boundCode) {
            const res = G.bindReferralCode(inviteVal, 'Email OTP Sign Up', state), boundPct = res.rates && res.rates.inviteeBonusPct;
            const boundMsg = I.pick(lang, { en: `Code ${res.code} bound · +${boundPct}% bonus ready on your first deposit.`, ms: `Kod ${res.code} diikat · bonus +${boundPct}% tersedia pada deposit pertama anda.`, 'zh-Hans': `邀请码 ${res.code} 已绑定 · 首充可获得 +${boundPct}% 加赠。`, 'zh-Hant': `邀請碼 ${res.code} 已綁定 · 首儲可獲得 +${boundPct}% 加贈。` });
            const why = res.msg === 'You cannot bind your own invite code.'
              ? t('You can’t use your own code.', 'Anda tidak boleh menggunakan kod sendiri.', '不能绑定自己的邀请码。', '不能綁定自己的邀請碼。')
              : t('Invite code not applied.', 'Kod jemputan tidak digunakan.', '邀请码未绑定。', '邀請碼未綁定。');
            needsReview = !res.ok;
            msg = res.ok ? boundMsg : `${msg} · ${why}`;
          }
          if (sess.isNew && state.pendingUrlRef) state.pendingUrlRef = '';
          window.PV_ACCOUNT_SESSION.rememberEmail(emailVal);
          window.PV_ACCOUNT_SESSION.setGuest(false);
          G.loadSavedAvatar(state);
          await sess.voucherReady;
          if (closed) return;
          closeModal(); if(needsReview)state.toast=msg; else window.PV_FEEDBACK.flash(state,msg); refresh();
          opts.onSuccess?.();
        });
      }
    }
    renderBody();
  }

  const {openAvatarPickerModal, openChangeEmailModal} = window.PV_MODALS_ACCOUNT;
  function openShippingCheckoutModal(items, state, refresh) {
    if (window.PV_VAULT_SHIPPING && typeof window.PV_VAULT_SHIPPING.open === 'function') {
      return window.PV_VAULT_SHIPPING.open(items, state, refresh, { openModal, closeModal, quoteShipping, r2 });
    }
    state.toast = I.pick(state.lang || 'en', { en: 'Shipping preview is unavailable. Please refresh.', ms: 'Pratonton penghantaran tidak tersedia. Muat semula.', 'zh-Hans': '发货预览暂不可用，请刷新。', 'zh-Hant': '發貨預覽暫不可用，請重新整理。' });
    if (refresh) refresh(true);
  }

  return { quoteShipping, openAuthBindModal, openAvatarPickerModal, openChangeEmailModal, openShippingCheckoutModal };
})();
