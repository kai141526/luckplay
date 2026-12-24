// Profile controls. Nickname edits stay inline, while avatar and email keep their own dialogs.
window.PV_MODALS_ACCOUNT = (() => {
  const D = window.PV_DATA, G = window.PV_GROWTH;
  const $ = id => document.getElementById(id);
  const copy = (lang, en, ms, simplified, traditional) =>
    window.PV_I18N.pick(lang, {en, ms, 'zh-Hans': simplified, 'zh-Hant': traditional});

  function openAvatarPickerModal(state, refresh) {
    const t = (...words) => copy(state.lang, ...words);
    const M = window.PV_MODALS;
    let url = state.avatarDataUrl || G.defaultAvatarUrl(state.userEmail);
    let id = state.avatarPresetId, uploadVersion = 0;
    const tiles = G.AVATAR_PRESETS.map(p => `<button type="button" class="px-avatar-tile" data-av-preset="${p.id}"
      aria-label="${p.name}" title="${p.name}" aria-pressed="${url === p.url}"><img src="${p.url}" alt=""></button>`).join('');
    M.open(t('Collector Avatar','Avatar Pengumpul','收藏家头像','收藏家頭像'), `
      <div class="identity-form" data-no-i18n="1">
        <div class="avatar-picker-head"><img class="px-avatar-img" id="av-preview" src="${D.esc(url)}" alt="Collector avatar">
          <strong data-user-handle dir="auto">${D.esc(state.userHandle)}</strong></div>
        <button type="button" class="btn-ghost" id="av-upload">${t('Upload Local Photo','Muat naik foto','上传本地照片','上傳本機照片')}</button>
        <input type="file" id="av-file-input" class="hidden" accept="image/png,image/jpeg,image/gif,image/webp">
        <div class="px-avatar-grid">${tiles}</div><p class="identity-error" id="av-error" role="alert"></p>
        <button type="button" class="btn-cobalt" id="av-done-btn">${t('Save & Apply','Simpan & gunakan','保存并应用','儲存並套用')}</button>
      </div>`);
    const input = $('av-file-input'), save = $('av-done-btn'), preview = $('av-preview');
    const buttons = Array.from(document.querySelectorAll('[data-av-preset]'));
    function select(nextUrl, nextId) {
      url = nextUrl; preview.src = nextUrl; id = nextId;
      buttons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.avPreset === id)));
      save.disabled = false; $('av-error').textContent = '';
    }
    buttons.forEach(b => b.onclick = () => {
      uploadVersion++;
      const pr = G.AVATAR_PRESETS.find(p => p.id === b.dataset.avPreset);
      select(pr.url, pr.id);
    });
    $('av-upload').onclick = () => input.click();
    input.onchange = async () => {
      const f = input.files[0];
      if (!f) return;
      const version = ++uploadVersion;
      save.disabled = true;
      try {
        if (!/^image\/(png|jpeg|webp|gif)$/.test(f.type)) throw Error();
        const bitmap = await createImageBitmap(f), side = Math.min(bitmap.width, bitmap.height);
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = Math.min(side, 320);
        canvas.getContext('2d').drawImage(bitmap, (bitmap.width-side)/2, (bitmap.height-side)/2, side, side, 0, 0, canvas.width, canvas.height);
        bitmap.close();
        if (version === uploadVersion && preview.isConnected) select(canvas.toDataURL('image/webp'), 'custom');
      } catch {
        if (version !== uploadVersion || !preview.isConnected) return;
        $('av-error').textContent = t('Choose a readable image.','Pilih imej yang boleh dibaca.','请选择有效的图片。','請選擇有效的圖片。');
        save.disabled = false;
      }
    };
    window.PV_UI_UX.onClick(save, () => {
      try { G.setAvatar(url, id, state); }
      catch { $('av-error').textContent = t('Browser storage is full.','Storan pelayar penuh.','浏览器存储空间不足。','瀏覽器儲存空間不足。'); return; }
      M.close(); window.PV_FEEDBACK.flash(state,t('Avatar updated.','Avatar dikemas kini.','头像已更新。','頭像已更新。')); refresh();
    });
  }

  function openChangeEmailModal(state, refresh) {
    const M = window.PV_MODALS, session = window.PV_ACCOUNT_SESSION;
    const t = (...words) => copy(state.lang, ...words);
    const title = t('Change Login Email','Tukar e-mel log masuk','更换登录邮箱','更換登入信箱');
    const original = state.userEmail.toLowerCase();
    const paused = () => [...D.SELLBACK_ROWS, ...(D.PAYOUTS || [])].some(row =>
      (row.uid ? row.uid === state.userUid : row.email?.toLowerCase() === original) &&
      /^(PENDING(?:_.*)?|DISPATCHING|ON_HOLD)$/.test(row.status));
    let currentVerified = false, nextEmail = '', timer;
    const stop = () => clearInterval(timer);
    function render() {
      stop();
      if (paused()) {
        M.open(title, `<div class="identity-form" data-no-i18n="1">
          <div class="identity-destination"><span class="acct-ico-badge" aria-hidden="true">${D.ICONS.lock}</span>
            <strong>${t('Email Change Paused','Penukaran e-mel ditangguhkan','暂不可更换邮箱','暫時無法更換信箱')}</strong></div>
          <p>${t('Your cashout is in progress. You can change your email once the payout is complete.',
            'Pengeluaran anda sedang diproses. Tukar e-mel selepas bayaran selesai.',
            '您的折现单正在处理中。打款完成后即可更换邮箱。','您的折現單正在處理中。打款完成後即可更換信箱。')}</p>
          <button class="btn-cobalt" id="chg-orders">${t('View cashout orders','Lihat pesanan pengeluaran','查看折现订单','查看折現訂單')}</button></div>`);
        $('chg-orders').onclick = () => { M.close(); state.view = 'account'; state.acctTab = 'activity'; state.activitySub = 'cashouts'; refresh(); };
        return;
      }
      const codeStep = !currentVerified || !!nextEmail;
      const verify = t('Verify code','Sahkan kod','验证验证码','驗證驗證碼');
      const send = t('Send code','Hantar kod','发送验证码','傳送驗證碼');
      const resend = t('Resend code','Hantar semula','重新发送','重新傳送');
      const email = currentVerified ? nextEmail : original;
      M.open(title, `<form class="identity-form" id="chg-form" data-no-i18n="1" novalidate>
        <ol class="chg-email-steps"><li ${!currentVerified ? 'aria-current="step"' : ''}>1. ${t('Verify Current Email','Sahkan e-mel semasa','验证当前邮箱','驗證目前信箱')}</li>
          <li ${currentVerified ? 'aria-current="step"' : ''}>2. ${t('Verify New Email','Sahkan e-mel baharu','验证新邮箱','驗證新信箱')}</li></ol>
        <div class="identity-destination"><span class="acct-ico-badge" aria-hidden="true">${D.ICONS.mail}</span>
          <strong>${codeStep ? D.esc(email) : t('New login email','E-mel log masuk baharu','新登录邮箱','新登入信箱')}</strong></div>
        <label for="chg-value">${codeStep ? t('Enter the 6-digit email code','Masukkan kod e-mel 6 digit','输入 6 位邮箱验证码','輸入 6 位信箱驗證碼') : t('Email address','Alamat e-mel','邮箱地址','電子郵件地址')}</label>
        <input class="field-input" id="chg-value" aria-describedby="chg-error" ${codeStep
          ? `inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="${t('6-digit code','Kod 6 digit','输入 6 位验证码','輸入 6 位驗證碼')}"`
          : 'type="email" autocomplete="email"'}>
        <p id="chg-error" class="identity-error" role="alert"></p>
        <button class="btn-cobalt identity-primary-action" type="submit">${codeStep ? verify : send}</button>
        ${codeStep ? '<button class="btn-ghost" type="button" id="chg-resend"></button>' : ''}
        </form>`, false, stop);
      const input = $('chg-value'), form = $('chg-form');
      input.focus();
      function error(message) { $('chg-error').textContent = message; input.setAttribute('aria-invalid','true'); input.focus(); }
      if (codeStep) {
        const button = $('chg-resend');
        function countdown() {
          stop();
          const until = Date.now() + 60000;
          function tick() {
            if (!form.isConnected) return stop();
            const sec = Math.max(0, Math.ceil((until - Date.now()) / 1000));
            button.textContent = sec ? resend + ' (' + sec + 's)' : resend;
            button.disabled = !!sec;
            if (!sec) stop();
          }
          tick(); timer = setInterval(tick, 500);
        }
        window.PV_UI_UX.onClick(button, render);
        countdown();
      }
      window.PV_UI_UX.onSubmit(form, () => {
        if (paused()) return render();
        const value = input.value.trim().toLowerCase();
        if (!codeStep) {
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) || value === original)
            return error(t('Enter a valid, different email.','Masukkan e-mel sah yang berbeza.','请输入与当前邮箱不同的有效地址。','請輸入與目前信箱不同的有效地址。'));
          nextEmail = value; return render();
        }
        if (!/^\d{6}$/.test(value) || value === '000000')
          return error(t('Check the six digits and try again.','Semak enam digit dan cuba lagi.','请检查六位验证码并重试。','請檢查六位驗證碼並重試。'));
        if (!currentVerified) { currentVerified = true; return render(); }
        try {
          if (!session.changeEmail(state, nextEmail)) {
            nextEmail = ''; render();
            $('chg-error').textContent = t('Choose another email address.','Pilih alamat e-mel lain.','请选择其他邮箱地址。','請選擇其他信箱地址。');
            return;
          }
        } catch { return error(t('Could not save. Try again.','Gagal disimpan. Cuba lagi.','保存失败，请重试。','儲存失敗，請重試。')); }
        M.close(); window.PV_FEEDBACK.flash(state,t('Login email updated.','E-mel log masuk dikemas kini.','登录邮箱已更新。','登入信箱已更新。')); refresh();
      });
    }
    render();
  }
  const session = window.PV_ACCOUNT_SESSION;
  const namePreview = new URLSearchParams(location.search).get('nickname');
  const nameCopy = {
    edit: ['Edit display name', 'Ubah nama paparan', '修改昵称', '修改暱稱'],
    hidden: ['Name hidden. Choose a new one.', 'Nama disembunyikan. Pilih nama baharu.', '昵称已屏蔽，请设置新昵称。', '暱稱已隱藏，請設定新暱稱。'],
    label: ['Public display name', 'Nama paparan awam', '公开昵称', '公開暱稱'],
    cancel: ['Cancel', 'Batal', '取消', '取消'],
    save: ['Save', 'Simpan', '保存', '儲存'],
    retry: ['Try again', 'Cuba lagi', '重试', '重試'],
    saved: ['Display name updated', 'Nama paparan dikemas kini', '昵称已更新', '暱稱已更新'],
    empty: ['Enter a name.', 'Masukkan nama.', '请输入昵称。', '請輸入暱稱。'],
    long: ['Use up to {max} characters.', 'Gunakan sehingga {max} aksara.', '最多输入 {max} 个字符。', '最多輸入 {max} 個字元。'],
    chars: ['Use letters, numbers, spaces or . _ -', 'Gunakan huruf, angka, ruang atau . _ -', '请使用文字、数字、空格或 . _ -', '請使用文字、數字、空格或 . _ -'],
    reserved: ['Choose a name that doesn’t suggest official status.', 'Elakkan nama yang menyerupai akaun rasmi.', '请换一个不会被误认为官方账号的昵称。', '請換一個不會被誤認為官方帳號的暱稱。'],
    sensitive: ['This name is unavailable. Try another.', 'Nama ini tidak dibenarkan. Pilih nama lain.', '该昵称不可用，请换一个。', '此暱稱無法使用，請換一個。'],
    locked: ['Unable to edit this account. Check your sign-in.', 'Semak akaun anda sebelum mengedit.', '当前账号无法修改，请检查登录状态。', '目前帳號無法修改，請檢查登入狀態。'],
    conflict: ['Name changed elsewhere. Check the latest name before saving.', 'Nama telah berubah. Semak nama terkini sebelum menyimpan.', '昵称已在别处更新，请核对后再保存。', '暱稱已在別處更新，請核對後再儲存。'],
    failed: ['Couldn’t save. Try again.', 'Gagal disimpan. Cuba lagi.', '保存失败，请重试。', '儲存失敗，請重試。'],
    limited: ['Too many attempts. Try again later.', 'Terlalu banyak cubaan. Cuba lagi nanti.', '操作太频繁，请稍后重试。', '操作太頻繁，請稍後重試。']
  };
  function nameText(state, key) {
    const [en, ms, hans, hant] = nameCopy[key];
    return window.PV_I18N.pick(state.lang, {en, ms, 'zh-Hans':hans, 'zh-Hant':hant})
      .replace('{max}', session.nicknameLimit);
  }
  function renderName(state) {
    const t = key => nameText(state, key);
    return `<div class="profile-name" data-no-i18n="1">
      <div class="profile-name-line">
        <h1 dir="auto" data-user-handle>${D.esc(state.userHandle)}</h1>
        <button type="button" id="acct-name-edit" aria-label="${t('edit')}" title="${t('edit')}">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" aria-hidden="true">
            <path d="m4 16-1 5 5-1L20 8a2.8 2.8 0 0 0-4-4zM14 6l4 4"/>
          </svg>
        </button>
      </div>
      ${state.handleHidden ? '<span class="profile-uid">' + t('hidden') + '</span>' : ''}
      <span class="profile-uid">UID ${D.esc(state.userUid)}</span>
    </div>`;
  }
  function bindName(mount, state, refresh) {
    const edit = mount.querySelector('#acct-name-edit');
    const hero = edit.closest('.acct-hero-row'), identity = edit.closest('.profile-name');
    const uid = state.userUid, t = key => nameText(state, key);
    function open(preview) {
      if (hero.classList.contains('is-editing-name')) return;
      hero.classList.add('is-editing-name');
      identity.hidden = true;
      hero.insertAdjacentHTML('beforeend', `<form class="profile-name-form" data-no-i18n="1" novalidate>
        <div class="profile-name-label"><label for="acct-name-input">${t('label')}</label><span class="num" id="acct-name-count"></span></div>
        <input class="field-input" id="acct-name-input" type="text" required autocomplete="nickname" dir="auto"
          autocapitalize="off" spellcheck="false" enterkeyhint="done" aria-describedby="acct-name-count acct-name-error">
        <p id="acct-name-error" role="alert"></p>
        <div class="profile-name-actions">
          <button class="btn-ghost" type="button" id="acct-name-cancel">${t('cancel')}</button>
          <button class="btn-cobalt" type="submit" id="acct-name-save">${t('save')}</button>
        </div>
      </form>`);
      const form = hero.querySelector('form'), input = form.querySelector('input');
      const save = form.querySelector('[type=submit]'), cancel = form.querySelector('[type=button]');
      const error = form.querySelector('[role=alert]'), count = form.querySelector('#acct-name-count');
      let version = state.handleVersion, composing = false;
      function close() {
        form.remove();
        hero.classList.remove('is-editing-name');
        identity.hidden = false;
        G.syncAllAvatars(state);
        if (state.handleHidden || identity.querySelectorAll('.profile-uid').length > 1) {
          identity.outerHTML = renderName(state);
          bindName(mount, state, refresh);
        }
        mount.querySelector('#acct-name-edit').focus({preventScroll:true});
      }
      function check(issue) {
        const value = session.cleanName(input.value), invalid = session.nameError(value);
        const reason = issue || invalid;
        const retry = ['failed', 'limited'].includes(reason);
        error.textContent = reason ? t(reason) + (reason === 'conflict' ? ' ' + state.userHandle : '') : '';
        input.setAttribute('aria-invalid', String(!!invalid));
        count.textContent = value.length + ' / ' + session.nicknameLimit;
        save.disabled = !!invalid || (!state.handleHidden && value === state.userHandle) || reason === 'locked';
        save.textContent = t(retry ? 'retry' : 'save');
        return value;
      }
      cancel.onclick = close;
      input.oncompositionstart = () => { composing = true; };
      input.oncompositionend = () => { composing = false; check(); };
      input.oninput = () => { if (!composing) check(); };
      form.onkeydown = e => {
        if (e.key === 'Escape' && !composing && !e.isComposing && !input.readOnly) { e.preventDefault(); close(); }
      };
      form.onsubmit = async e => {
        e.preventDefault();
        if (input.readOnly || composing || save.disabled) return;
        const value = session.cleanName(input.value);
        input.readOnly = cancel.disabled = true;
        const reason = await window.PV_UI_UX.withButtonWait(save, () => session.saveHandle(state, uid, version, value));
        if (!form.isConnected) return;
        input.readOnly = cancel.disabled = false;
        if (reason !== '') {
          if (reason === 'conflict') { version = state.handleVersion; G.syncAllAvatars(state); }
          check(reason || 'failed');
          input.focus();
          return;
        }
        close();
        window.PV_FEEDBACK.flash(state, t('saved'));
        refresh(true);
      };
      const issue = preview === 'error' ? 'failed' : preview === 'limited' ? 'limited' : '';
      input.value = issue ? (state.userHandle === 'Kuala Collector' ? 'Kolektor MY' : 'Kuala Collector') : state.handleHidden ? '' : state.userHandle;
      check(issue);
      input.focus({preventScroll:true});
      if (!issue) input.select();
    }
    edit.onclick = () => open();
    if (['edit','error','limited'].includes(namePreview) && !state.namePreviewShown) {
      state.namePreviewShown = true;
      open(namePreview);
    }
  }

  return {openAvatarPickerModal, openChangeEmailModal, renderName, bindName};
})();
