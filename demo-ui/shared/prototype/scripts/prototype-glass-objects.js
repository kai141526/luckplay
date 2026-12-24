// Luckplay V11.3 glass-object study. Geometry only: the host supplies g.frame()
// and g.solid(). All coordinates use +Y up and +Z toward the viewer.
window.PV_GLASS_OBJECTS = (() => {
  // Keep this palette in lockstep with the host's optical material table.
  const MATERIAL = Object.freeze({ smoke: 1, glacier: 2, gold: 3, sapphire: 4,
    crystal: 5, silver: 6, navy: 7 });
  const A = [0, 0, 0];

  function pack(g, material, trim = MATERIAL.gold, size = 1) {
    const p = g.frame(A, A, size);
    p.solid('foil', material, A, [.50, .76, .14], .055);
    p.solid('seal', trim, [0, -.77, 0], [.52, .075, .08], .021);
    p.solid('seal', trim, [0, .77, 0], [.52, .075, .08], .021);
    for(const side of [-1,1])p.solid('box',trim,[0,side*.63,.105],[.46,.019,.027],.013);
    const motif=material===MATERIAL.gold?MATERIAL.sapphire:MATERIAL.glacier;
    p.solid('disc', trim, [0, 0, .146], [.288, .288, .029], .024);
    p.solid('disc', material===MATERIAL.smoke?MATERIAL.sapphire:material, [0,0,.169],[.243,.243,.027],.021);
    p.solid('jewel',motif,[0, 0, .205], [.126,.179,.037],.009);
    p.solid('jewel',MATERIAL.crystal,[0,0,.238],[.054,.083,.017],.006);
    return p;
  }

  function coinStack(g, count, center = A, size = 1, material = MATERIAL.gold) {
    const stack = g.frame(center, [-90, 0, 0], size);
    for (let i = 0; i < count; i += 1) {
      const c = stack.frame([.015 * Math.sin(i * 1.8), 0, i * .171], A);
      const face = i % 3 === 1 ? MATERIAL.smoke : material;
      c.solid('minted', face, A, [.48, .48, .084], .031);
      // Only the top face needs inlays. Hidden coins share the milled rim.
      if(i===count-1) {
        c.solid('ring',MATERIAL.gold,[0,0,.078],[.406,.406,.022],.02);
        c.solid('disc',face===MATERIAL.gold?MATERIAL.sapphire:MATERIAL.smoke,[0,0,.079],[.267,.267,.02],.018);
        c.solid('jewel',MATERIAL.gold,[0,0,.107],[.142,.184,.026],.008);
      }
    }
    return stack;
  }

  function slab(g, center, angles, scale, rim, face) {
    const s = g.frame(center, angles, scale);
    s.solid('box', rim, A, [.43, .66, .08], .06);
    s.solid('box', MATERIAL.crystal, [0, 0, .06], [.395, .625, .055], .048);
    s.solid('box', face, [0, -.12, .11], [.32, .41, .026], .026);
    s.solid('jewel', rim, [0, -.15, .15], [.14, .23, .038], .012);
    s.solid('box', MATERIAL.silver, [0, .45, .115], [.30, .095, .022], .022);
    return s;
  }

  function openCase(g, center = [0, -.35, 0], scale = 1) {
    const c = g.frame(center, A, scale);
    c.solid('box', MATERIAL.sapphire, [-.72, 0, 0], [.06, .42, .48], .045);
    c.solid('box', MATERIAL.sapphire, [.72, 0, 0], [.06, .42, .48], .045);
    c.solid('box', MATERIAL.sapphire, [0, 0, -.45], [.78, .42, .06], .045);
    c.solid('box', MATERIAL.glacier, [0, .43, -.12], [.72, .05, .07], .025);
    c.solid('box', MATERIAL.smoke, [0,-.076,.443], [.78,.366,.068], .06);
    c.solid('box', MATERIAL.glacier, [0,.27,.46], [.78,.049,.071], .034);
    c.solid('box', MATERIAL.gold, [0,.27,.525], [.106,.106,.032], .025,[0,0,45]);
    c.solid('jewel', MATERIAL.sapphire, [0,.27,.562], [.093,.093,.017], .008);
    return c;
  }

  function parcel(g) {
    // Broad opposing nicks and an inlaid truck distinguish postage from a discount.
    const v=g.frame(A,[-6,-6,7]);
    const {gold,crystal,glacier,smoke,sapphire,navy}=MATERIAL;
    v.solid('ticket',glacier,A,[1.17,.71,.145],.102);
    v.solid('ticket',smoke,[0,0,.102],[1.127,.663,.092],.081);
    for (const sign of [-1,1]){
      v.solid('box',gold,[.866,sign*.464,.201],[.022,.092,.016],.012);
      v.solid('disc',gold,[.866,sign*.307,.20],[.023,.023,.017],.012);
    }
    const van=v.frame([-.035,.025,.19],A);
    van.solid('box',glacier,[-.176,.105,.055],[.406,.32,.066],.052);
    van.solid('box',gold,[.455,.006,.06],[.196,.245,.059],.046);
    van.solid('box',gold,[.55,-.095,.057],[.208,.143,.057],.049);
    van.solid('box',sapphire,[.48,.102,.118],[.12,.089,.018],.018);
    van.solid('box',crystal,[.709,-.127,.115],[.042,.033,.024],.014);
    van.solid('box',gold,[.08,-.215,.085],[.67,.044,.037],.024);
    for (const x of [-.35,.48]){
      van.solid('disc',navy,[x,-.285,.13],[.168,.168,.06],.032);
      van.solid('ring',crystal,[x,-.285,.184],[.141,.141,.025],.023);
      van.solid('disc',gold,[x,-.285,.20],[.065,.065,.029],.018);
    }
    van.solid('box',gold,[-.774,.269,.109],[.139,.029,.023],.018);
    van.solid('box',gold,[-.727,.15,.109],[.094,.029,.023],.018);
    van.solid('jewel',crystal,[-.17,.102,.127],[.136,.175,.032],.006);
  }

  function ticket(g) {
    const t = g.frame(A, [-7, -6, 9]);
    t.solid('ticket', MATERIAL.sapphire, A, [1.14, .66, .135], .11);
    t.solid('box', MATERIAL.gold, [-.77, 0, .15], [.016, .47, .018], .012);
    t.solid('box', MATERIAL.glacier, [.77, 0, .15], [.016, .47, .018], .012);
    for (const side of [-1, 1]) {
      t.solid('disc', MATERIAL.gold, [side * .98, -.43, .16], [.045, .045, .025], .016);
      t.solid('disc', MATERIAL.gold, [side * .98, .43, .16], [.045, .045, .025], .016);
    }
    // Two thick rings and a diagonal bar make a literal raised percent sign.
    t.solid('ring', MATERIAL.gold, [-.29, .18, .19], [.20, .20, .048], .045);
    t.solid('ring', MATERIAL.gold, [.32, -.20, .19], [.20, .20, .048], .045);
    t.solid('box', MATERIAL.gold, [0, -.01, .20], [.06, .52, .05], .035, [0, 0, -32]);
  }

  function keycard(g) {
    const card = g.frame(A, [-9, -8, 8]);
    card.solid('box', MATERIAL.smoke, A, [1.04, .63, .09], .08);
    card.solid('box', MATERIAL.glacier, [0, .40, .095], [1, .045, .023], .016);
    card.solid('box', MATERIAL.silver, [-.43, -.34, .098], [.22, .024, .012], .009);
    const key = card.frame([0, -.02, .20], [1, 3, -19]);
    key.solid('ring', MATERIAL.gold, [-.40, .06, 0], [.25, .25, .065], .055);
    key.solid('ring', MATERIAL.glacier, [-.40, .06, .055], [.21, .21, .028], .027);
    key.solid('box', MATERIAL.gold, [.16, .06, 0], [.40, .07, .06], .035);
    key.solid('box', MATERIAL.gold, [.32, -.04, 0], [.045, .12, .055], .032);
    key.solid('box', MATERIAL.gold, [.50, .04, 0], [.045, .10, .055], .032);
  }

  function heroFirst(g) {
    openCase(g, [0, -.40, 0], .94);
    pack(g.frame([-.38, .35, -.04], [-14, -13, 13], .83), MATERIAL.gold, MATERIAL.glacier);
    slab(g, [.40, .43, -.10], [-9, 8, -12], .88, MATERIAL.silver, MATERIAL.sapphire);
    g.solid('jewel', MATERIAL.gold, [-.02, .78, .20], [.10, .16, .035], .01);
  }

  function heroInvite(g) {
    pack(g.frame([-.54, .12, -.17], [-7, 8, -12], .95), MATERIAL.sapphire, MATERIAL.gold);
    pack(g.frame([.53, .05, .03], [-8, -10, 13], .88), MATERIAL.gold, MATERIAL.glacier);
    g.solid('ribbon', MATERIAL.gold, [0, -.30, .32], [1.22, .32, .38], .028, [0, -8, 6]);
    coinStack(g, 1, [-.33, -.78, .48], .64, MATERIAL.gold);
    coinStack(g, 1, [.31, -.80, .51], .64, MATERIAL.glacier);
  }

  function heroTopup(g) {
    const back = g.frame([.10, .34, -.58], [-16, 8, -9]);
    back.solid('ticket', MATERIAL.gold, A, [1.08, .62, .105], .09);
    back.solid('ticket', MATERIAL.glacier, [0, 0, .08], [1.04, .58, .065], .06);
    const front = g.frame([-.05, -.02, .07], [-11, -13, 11]);
    front.solid('ticket', MATERIAL.sapphire, A, [1.08, .64, .14], .10);
    front.solid('ring', MATERIAL.gold, [-.28, .18, .19], [.19, .19, .045], .042);
    front.solid('ring', MATERIAL.gold, [.30, -.19, .19], [.19, .19, .045], .042);
    front.solid('box', MATERIAL.gold, [0, 0, .20], [.055, .50, .045], .032, [0, 0, -32]);
    coinStack(g, 3, [.60, -.70, .35], .66, MATERIAL.gold);
  }

  function miniPack(g, center, angles, material, scale) {
    return pack(g.frame(center, angles, scale), material, MATERIAL.glacier);
  }

  function stepOpen(g) {
    g.solid('box', MATERIAL.smoke, [0, -.84, 0], [1.27, .13, .48], .09);
    miniPack(g, [-.60, .10, -.12], [-8, 8, 21], MATERIAL.sapphire, .90);
    miniPack(g, [.60, .10, -.14], [-8, -8, -21], MATERIAL.smoke, .90);
    miniPack(g, [0, .20, .14], [-7, 0, 0], MATERIAL.gold, 1.02);
  }

  function stepReveal(g) {
    const pouch = g.frame([-.06, -.40, .07], [-9, -7, -6]);
    pouch.solid('foil', MATERIAL.navy, A, [.58, .46, .12], .05);
    pouch.solid('seal', MATERIAL.glacier, [0, .43, .14], [.58, .055, .075], .022);
    pouch.solid('seal', MATERIAL.sapphire, [0, -.46, 0], [.59, .07, .16], .034);
    pouch.solid('jewel', MATERIAL.gold, [0, -.02, .25], [.12, .17, .035], .01);
    slab(g, [.03, .46, -.07], [-9, -8, 9], 1.05, MATERIAL.gold, MATERIAL.sapphire);
    g.solid('jewel', MATERIAL.crystal, [-.74, .72, .02], [.09, .16, .045], .008, [0, 0, -12]);
    g.solid('jewel', MATERIAL.crystal, [.75, .78, .02], [.10, .18, .045], .008, [0, 0, -12]);
  }

  function stepVault(g) {
    // A low display case, three distinct graded silhouettes and a small credit
    // stack read as “store”, not another pack-opening scene.
    g.solid('box', MATERIAL.smoke, [0, -.59, -.05], [1.25, .13, .50], .08);
    g.solid('box', MATERIAL.navy, [0, .10, -.43], [1.18, .66, .06], .05);
    g.solid('box', MATERIAL.crystal, [-1.15, .10, -.01], [.05, .65, .42], .035);
    g.solid('box', MATERIAL.crystal, [1.15, .10, -.01], [.05, .65, .42], .035);
    g.solid('box', MATERIAL.glacier, [0, .80, -.01], [1.23, .06, .04], .025);
    slab(g, [-.70, .05, -.05], [-8, 0, 0], .70, MATERIAL.silver, MATERIAL.smoke);
    slab(g, [.70, .05, -.05], [-8, 0, 0], .70, MATERIAL.glacier, MATERIAL.sapphire);
    slab(g, [0, .12, .11], [-8, 0, 0], .82, MATERIAL.gold, MATERIAL.glacier);
    coinStack(g, 5, [.88, -.62, .60], .62, MATERIAL.gold);
  }

  return {
    parcel,
    ticket,
    'coins-s': g => coinStack(g, 3, A, 1, MATERIAL.gold),
    'coins-m': g => {
      coinStack(g, 3, [-.436, 0, .16], .86, MATERIAL.gold);
      coinStack(g, 5, [.41, 0, -.16], .82, MATERIAL.glacier);
    },
    'coins-l': g => {
      coinStack(g, 4, [-.56, 0, .14], .78, MATERIAL.gold);
      coinStack(g, 7, [.52, 0, -.27], .72, MATERIAL.glacier);
      coinStack(g, 3, [.15, 0, .52], .66, MATERIAL.gold);
    },
    keycard,
    'pack-mini': g => miniPack(g, A, [-7, -6, -9], MATERIAL.smoke, 1),
    'hero-first': heroFirst,
    'hero-invite': heroInvite,
    'hero-topup': heroTopup,
    'step-open': stepOpen,
    'step-reveal': stepReveal,
    'step-vault': stepVault
  };
})();
