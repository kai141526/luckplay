window.PV_ADMIN_STUDIO_DRAFTS = (function () {
  const D = window.PV_DATA;
  const isLive = pack => PV_PACKS.onSale(pack);
  const isPending = pack => !isLive(pack) || !!pack._draft;
  const isNew = pack => !isLive(pack) && pack.isNewDraft === true && !pack.everPublished;
  const canDelete = pack => isNew(pack) && !(pack.pulls > 0) && D.PACKS.length > 1;

  function select(ps, pack) {
    ps.packId = pack.id;
    ps.layerIdx = 0;
    ps.simResult = null;
    ps.confirmDeleteId = '';
  }

  function row(pack, ps) {
    const selected = pack.id === ps.packId;
    const config = isLive(pack) ? pack : (pack._draft || pack);
    const ip = cat => cat === 'op' ? '海贼王' : '宝可梦';
    const pending = isLive(pack) && pack._draft;
    const draftNote = text => `<small style="display:block;color:#92400e">草稿 ${D.esc(text)}</small>`;
    const nextTitle = pending && pending.title && pending.title !== config.title ? draftNote(pending.title) : '';
    const nextIP = pending && pending.cat !== config.cat ? draftNote(ip(pending.cat)) : '';
    const nextPrice = pending && pending.priceRM !== config.priceRM ? draftNote('THB ' + pending.priceRM) : '';
    const status = isLive(pack) ? '<span class="l-badge blue">上架中</span>' :
      pack.published!==false?'<span class="l-badge amber">暂停 · 核对图价或库存</span>':isNew(pack) ? '<span class="l-badge amber">新建草稿</span>' : '<span class="l-badge gray">已下架</span>';
    const edited = pack._draft && isLive(pack) ? ' <span class="l-badge amber">有未发布修改</span>' : '';
    const actions = [selected ? '<button type="button" class="l-badge blue" style="border:0" disabled>编辑中</button>' :
      '<button type="button" class="luka-btn sm" data-ps-action="edit">编辑</button>'];
    if (canDelete(pack)) {
      if (ps.confirmDeleteId === pack.id) {
        actions.push('<button type="button" class="luka-btn sm danger" data-ps-action="confirm">确认删除</button>',
          '<button type="button" class="luka-btn sm" data-ps-action="cancel">取消</button>');
      } else actions.push('<button type="button" class="luka-btn sm danger-ghost" data-ps-action="delete">删除草稿</button>');
    }
    if (!isNew(pack) && pack._draft) actions.push('<button type="button" class="luka-btn sm" data-ps-action="discard">放弃修改</button>');
    if (pack.pulls > 0) actions.push(`<button type="button" class="luka-btn sm" data-ps-action="toggle" title="已有开包审计记录，不可物理删除，可下架停抽">${pack.published!==false ? '下架停抽' : '重新上架'}</button>`);
    return `<tr data-ps-row="${D.esc(pack.id)}"><td><strong data-ps-name>${D.esc(config.title || D.packName(pack))}</strong>${nextTitle}</td>
      <td>${ip(config.cat)}${nextIP}</td><td>${status}${edited}</td>
      <td class="num" style="text-align:right;white-space:nowrap">THB ${D.esc(config.priceRM)}${nextPrice}</td>
      <td class="num" style="text-align:right">${Number(pack.pulls || 0).toLocaleString('en-US')}</td>
      <td><div class="promo-actions">${actions.join('')}</div></td></tr>`;
  }

  function render(ps) {
    const filter = ps.listFilter || 'all', packs = D.PACKS;
    const live = packs.filter(isLive), drafts = packs.filter(isPending);
    const visible = filter === 'live' ? live : filter === 'drafts' ? drafts : packs;
    function tab(key, label, count) {
      const badge = key === 'drafts' && count ? `<span class="l-badge amber">(${count})</span>` : `(${count})`;
      return `<button type="button" class="luka-btn sm" data-ps-filter="${key}" aria-pressed="${filter === key}">${label} ${badge}</button>`;
    }
    const empty = filter === 'drafts' ? '暂无草稿卡包，点击右上角「+ 新建纯 TCG 卡包」即可创建草稿。' : '暂无上架中的卡包。';
    return `<section class="luka-card" aria-labelledby="ps-list-title"><div class="promo-toolbar">
      <h2 id="ps-list-title" class="luka-card-title">卡包列表与草稿箱</h2>
      ${tab('all', '全部卡包', packs.length)}${tab('live', '上架中', live.length)}${tab('drafts', '草稿与待发布', drafts.length)}
      </div><div class="luka-table-wrap" id="ps-pack-list" style="max-height:238px;overflow:auto">
      <table class="luka-table" aria-labelledby="ps-list-title"><thead style="position:sticky;top:0"><tr>
      <th>卡包名称</th><th>IP</th><th>状态</th><th style="text-align:right">售价</th><th style="text-align:right">历史开包</th><th>操作</th>
      </tr></thead><tbody>${visible.length ? visible.map(pack => row(pack, ps)).join('') :
        `<tr><td colspan="6" style="padding:20px;text-align:center;color:#525252">${empty}</td></tr>`}</tbody></table></div></section>`;
  }

  function remove(pack, ps, state) {
    state.opsToastType = 'err';
    if (!canDelete(pack)) {
      state.opsToast = '仅允许删除从未发布且 0 抽历史的新建草稿卡包（审计防篡改）。';
      return;
    }
    if ((D.HOME_BANNERS || []).some(b => b.linkType === 'pack' && b.linkTarget === pack.id)) {
      state.opsToast = '该草稿正被首页轮播图引用，请先在「首页轮播图」更换跳转目标后再删除。';
      return;
    }
    D.PACKS.splice(D.PACKS.indexOf(pack), 1);
    if (state.activePackId === pack.id) state.activePackId = D.PACKS[0].id;
    if (ps.packId === pack.id) select(ps, D.PACKS[0]);
    state.opsToastType = 'info';
    state.opsToast = `已删除草稿卡包「${D.packName(pack)}」。`;
  }

  function discard(pack, ps) {
    delete pack._draft;
    ps.layerIdx = 0;
    ps.foilQuery = '';
    ps.uploadOpen = false;
    ps.uploadError = '';
    ps.lastRemovedTpl = null;
    ps._foilPackId = '';
    ps.simResult = null;
  }

  function bind(mount, ps, state, toggle, rerender) {
    const list = mount.querySelector('#ps-pack-list');
    if (!list) return;
    list.scrollTop = ps.listScroll || 0;
    list.addEventListener('scroll', () => { ps.listScroll = list.scrollTop; });
    mount.querySelectorAll('[data-ps-filter]').forEach(btn => btn.addEventListener('click', () => {
      ps.listFilter = btn.dataset.psFilter;
      ps.listScroll = 0;
      ps.confirmDeleteId = '';
      rerender();
      mount.querySelector('[data-ps-filter][aria-pressed="true"]').focus({ preventScroll: true });
    }));
    mount.querySelectorAll('[data-ps-action]').forEach(btn => btn.addEventListener('click', () => {
      const row = btn.closest('[data-ps-row]');
      const pack = D.PACKS.find(p => p.id === (row ? row.dataset.psRow : ps.packId));
      if (!pack) return;
      const action = btn.dataset.psAction;
      if (action === 'confirm' && ps.confirmDeleteId !== pack.id) return;
      ps.confirmDeleteId = '';
      switch (action) {
        case 'edit': select(ps, pack); break;
        case 'delete': if (canDelete(pack)) ps.confirmDeleteId = pack.id; break;
        case 'confirm': remove(pack, ps, state); break;
        case 'discard':
          discard(pack, ps);
          state.opsToastType = 'info';
          state.opsToast = `已放弃「${pack.title}」未发布的修改。`;
          break;
        case 'toggle': toggle(pack); break;
      }
      rerender();
      if (action === 'delete' || action === 'cancel') {
        const scope = row ? mount.querySelector(`[data-ps-row="${CSS.escape(pack.id)}"]`) : mount.querySelector('#ps-editor-actions');
        scope?.querySelector(`[data-ps-action="${action === 'delete' ? 'confirm' : 'delete'}"]`)?.focus({ preventScroll: true });
      }
    }));
  }

  return { render, bind, select, canDelete };
})();
