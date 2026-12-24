// Compact service scenes for the Vault prototype. Geometry only: the host
// supplies g.frame() and g.solid() in the shared +Y-up, +Z-front coordinate
// system. Keep these silhouettes legible when rendered at thumbnail size.
(() => {
  const M = Object.freeze({ smoke: 1, glacier: 2, gold: 3, sapphire: 4,
    crystal: 5, silver: 6, navy: 7 });
  const O = [0, 0, 0];

  function badge(g,center,size,base,accent,tilt=0) {
    const b=g.frame(center,[-6,tilt,tilt*.5],size);
    b.solid('disc',base,O,[.54,.54,.113],.075);
    b.solid('ring',accent,[0,0,.101],[.477,.477,.041],.032);
    b.solid('disc',accent,[0,.122,.157],[.152,.152,.061],.054);
    b.solid('box',accent,[0,-.152,.141],[.251,.106,.095],.086);
  }

  function arrow(g, center, angles, size, material = M.gold) {
    const a = g.frame(center, angles, size);
    a.solid('box', material, [-.28, 0, 0], [.44, .052, .034], .024);
    a.solid('box', material, [.13,.14,0],[.245,.058,.045],.029,[0,0,-45]);
    a.solid('box', material, [.13,-.14,0],[.245,.058,.045],.029,[0,0,45]);
    return a;
  }

  function invite(g) {
    badge(g,[-.46,.035,.08],1,M.sapphire,M.gold,-12);
    badge(g,[.49,.045,-.07],.98,M.smoke,M.glacier,8);
    const plus=g.frame([.025,-.283,.44],[-5,1,0]);
    plus.solid('disc',M.navy,O,[.267,.267,.071],.049);
    plus.solid('box',M.gold,[0,0,.076],[.176,.047,.037],.024);
    plus.solid('box',M.gold,[0,0,.076],[.047,.176,.037],.024);
  }

  function delivery(g) {
    const box = g.frame([0, -.08, 0], [-4, 13, 2]);
    box.solid('box', M.sapphire, O, [.94, .7,.65],.09);
    box.solid('box',M.gold,[0,.70,0],[.091,.022,.647],.018);
    box.solid('seal', M.gold, [0, .04, .662], [.12, .075, .026], .016);
    box.solid('box', M.gold, [0, .02, .669], [.035, .53, .018], .01);
    box.solid('box', M.crystal, [-.47, .12, .668], [.26, .19, .022], .018);
    box.solid('box', M.navy, [-.47, .20, .70], [.18, .018, .014], .006);
    box.solid('box', M.navy, [-.47, .08, .70], [.13, .018, .014], .006);
    box.solid('box', M.navy, [-.47, -.04, .70], [.17, .018, .014], .006);
    const tape = box.frame([0, 0, .662], [0, 0, 0]);
    tape.solid('seal', M.gold, O, [.09, .66, .018], .011);
    const label = box.frame([.35, -.14, .68], [0, 0, 0]);
    label.solid('box', M.crystal, O, [.23, .16, .018], .016);
    label.solid('box', M.navy, [0, .06, .024], [.16, .015, .008], .004);
    label.solid('box', M.navy, [0, -.02, .024], [.19, .015, .008], .004);
    label.solid('box', M.navy, [0, -.08, .024], [.12, .015, .008], .004);
    label.solid('box', M.navy, [.16, -.11, .024], [.035, .035, .008], .004);
    box.solid('box', M.glacier, [-.84, -.12, .676], [.025, .34, .018], .009);
    box.solid('box', M.glacier, [.84, -.12, .676], [.025, .34, .018], .009);
  }

  function address(g) {
    const map=g.frame([0,-.515,-.06],[13,-14,1]);
    for(const x of [-1,0,1]){
      const page=map.frame([.635*x,0,0],[0,0,x===0?10:-10]);
      page.solid('box',x===0?M.glacier:M.sapphire,O,[.335,.075,.56],.054);
      page.solid('box',M.crystal,[.04,.075,0],[.024,.015,.53],.013,[0,16*x,0]);
      page.solid('box',M.crystal,[0,.075,.15],[.32,.015,.025],.012);
    }
    const pin=g.frame([.085,.392,.12],[-8,-6,-6]);
    pin.solid('ring',M.gold,[0,.11,0],[.444,.444,.125],.109);
    pin.solid('disc',M.sapphire,[0,.11,.03],[.246,.246,.086],.058);
    pin.solid('jewel',M.crystal,[0,.11,.128],[.109,.132,.03],.005);
    for(const dir of [-1,1]) pin.solid('box',M.gold,[dir*.151,-.365,0],[.096,.344,.098],.072,[0,0,-dir*31]);
    pin.solid('disc',M.gold,[0,-.621,0],[.10,.10,.088],.069);
  }

  function wallet(g) {
    const w=g.frame(O,[-6,-9,7]);
    w.solid('box',M.smoke,[0,-.10,-.26],[.90,.54,.113],.11);
    for(const [i,mat] of [M.gold,M.glacier].entries()){
      const c=w.frame([-.08+.099*i,.23-.115*i,-.137+.12*i],[0,0,10-16*i]);
      c.solid('box',mat,O,[.73,.43,.058],.048);
      c.solid('box',M.navy,[0,.231,.058],[.69,.059,.011],.008);
    }
    w.solid('box',M.sapphire,[0,-.21,.18],[.948,.497,.149],.129);
    w.solid('box',M.glacier,[.65,-.208,.351],[.397,.179,.082],.079);
    w.solid('disc',M.gold,[.496,-.204,.449],[.102,.102,.04],.029);
    w.solid('jewel',M.gold,[-.576,-.36,.338],[.134,.168,.029],.008);
  }

  function bank(g) {
    const b = g.frame([0, -.16, 0], [-3, 0, 0]);
    b.solid('box', M.sapphire, [0, -.55, 0], [1.08, .10, .58], .05);
    b.solid('box', M.smoke, [0, .02, -.02], [1.00, .52, .50], .07);
    b.solid('jewel', M.gold, [0, .68, .02], [1.10, .15, .62], .045);
    for (const x of [-.70, -.24, .24, .70]) {
      b.solid('box', M.glacier, [x, -.04, .54], [.105, .41, .10], .042);
    }
    b.solid('box', M.crystal, [0, -.10, .54], [.22, .32, .025], .02);
    b.solid('box', M.gold, [0, .15, .676], [.07, .14, .025], .018);
    b.solid('box', M.gold, [-.76, .34, .55], [.08, .04, .022], .012);
    b.solid('box', M.gold, [.76, .34, .55], [.08, .04, .022], .012);
    b.solid('disc', M.glacier, [0, -.58, .60], [.11, .11, .028], .015, [90, 0, 0]);
    for (const x of [-.70, -.24, .24, .70]) {
      b.solid('box', M.navy, [x, -.12, .65], [.045, .17, .018], .01);
    }
  }

  function verify(g) {
    const med=g.frame([-.08,.05,0],[-6,-2,2]);
    med.solid('disc',M.sapphire,O,[.825,.825,.13],.114);
    med.solid('ring',M.glacier,[0,0,.117],[.747,.747,.081],.059);
    med.solid('box',M.gold,[-.259,-.128,.185],[.297,.089,.064],.055,[0,0,-42]);
    med.solid('box',M.gold,[.193,.004,.178],[.505,.089,.065],.055,[0,0,47]);
    const lens=g.frame([.572,-.344,.34],[-9,-10,9],.94);
    lens.solid('ring',M.gold,O,[.399,.399,.075],.054);
    lens.solid('disc',M.crystal,[0,0,-.014],[.295,.295,.045],.028);
    lens.solid('box',M.smoke,[.42,-.42,0],[.32,.1,.089],.064,[0,0,-45]);
  }

  function vouchers(g) {
    const sleeve = g.frame([.12, -.22, -.20], [-5, -6, 8]);
    sleeve.solid('ticket', M.smoke, O, [1.05, .63, .16], .08);
    sleeve.solid('seal', M.gold, [0, .50, .19], [.88, .055, .025], .016);
    const first = g.frame([-.35, .18, .20], [-8, -6, -10], .84);
    first.solid('ticket', M.sapphire, O, [.82, .48, .07], .07);
    first.solid('ring', M.gold, [-.30, .02, .085], [.16, .16, .022], .018);
    first.solid('box', M.gold, [.16, .02, .09], [.27, .03, .02], .012);
    first.solid('box', M.glacier, [0, -.24, .09], [.60, .025, .014], .008);
    const second = g.frame([.42, .20, .32], [-8, 8, 12], .78);
    second.solid('ticket', M.glacier, O, [.80, .46, .07], .07);
    second.solid('ring', M.sapphire, [-.25, .02, .085], [.14, .14, .02], .016);
    second.solid('box', M.sapphire, [.15, .02, .09], [.28, .03, .02], .012);
    second.solid('box', M.gold, [0, -.23, .09], [.58, .025, .014], .008);
    first.solid('disc', M.glacier, [.52, .32, .095], [.045, .045, .012], .009);
    first.solid('disc', M.glacier, [.52, -.32, .095], [.045, .045, .012], .009);
    second.solid('disc', M.gold, [-.52, .32, .095], [.045, .045, .012], .009);
    second.solid('disc', M.gold, [-.52, -.32, .095], [.045, .045, .012], .009);
    g.solid('jewel', M.gold, [.83, -.48, .15], [.10, .10, .025], .012);
  }

  function deposit(g) {
    const walletFrame = g.frame([.28, -.12, -.20], [-7, 8, -10], .88);
    walletFrame.solid('box', M.sapphire, O, [.82, .57, .15], .08);
    walletFrame.solid('box', M.glacier, [0, .37, .18], [.72, .04, .025], .015);
    walletFrame.solid('box', M.gold, [-.58, .02, .20], [.04, .40, .03], .018);
    walletFrame.solid('box', M.crystal, [0, -.36, .18], [.55, .025, .018], .008);
    const coin = g.frame([-.63, -.10, .25], [-10, -10, -7], .82);
    coin.solid('minted', M.gold, O, [.45, .45, .10], .035);
    coin.solid('ring', M.glacier, [0, 0, .10], [.36, .36, .025], .02);
    coin.solid('jewel', M.gold, [0, 0, .14], [.13, .17, .028], .009);
    coin.solid('minted', M.smoke, [0, 0, -.11], [.39, .39, .07], .028);
    coin.solid('ring', M.glacier, [0, 0, -.18], [.29, .29, .018], .014);
    arrow(g,[.36,.065,.36],[0,0,-90],.69,M.gold);
    const plus = g.frame([-.68,.474,.35], [0, 0, 0], .72);
    plus.solid('box', M.gold, O, [.19, .035, .03], .016);
    plus.solid('box', M.gold, O, [.035, .19, .03], .016);
  }

  function sellback(g) {
    const c = g.frame([-.38, -.10, .05], [-8, 7, -10], .88);
    c.solid('box', M.smoke, O, [.69, .48, .10], .07);
    c.solid('box', M.glacier, [0, .30, .13], [.59, .035, .02], .014);
    c.solid('box', M.silver, [-.25, -.24, .13], [.17, .022, .012], .008);
    c.solid('ring', M.gold, [.26, .06, .15], [.16, .16, .03], .022);
    c.solid('jewel', M.gold, [.26, .06, .19], [.06, .08, .02], .008);
    c.solid('box', M.glacier, [-.25, .08, .14], [.30, .018, .012], .006);
    const coin = g.frame([.72, -.22, .30], [-8, -5, 8], .72);
    coin.solid('minted', M.gold, O, [.40, .40, .085], .03);
    coin.solid('ring', M.glacier, [0, 0, .087], [.30, .30, .02], .016);
    coin.solid('jewel', M.gold, [0, 0, .12], [.10, .13, .022], .008);
    arrow(g,[.36,.46,.36],[0,0,-6],.88,M.gold);
    arrow(g,[.1,-.635,.36],[0,0,172],.83,M.sapphire);
  }

  window.PV_GLASS_SERVICE = { invite, delivery, address, wallet, bank, verify,
    vouchers, deposit, sellback };
})();
