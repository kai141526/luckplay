// Only the offline prototype uses these sample values. Both pages share them on the same origin.
window.inviteDemo = {
  read() {
    try { return JSON.parse(localStorage.getItem('lp.demo.invite.v1')) || this.sample; }
    catch { return this.sample; }
  },
  sample: { enabled:true, bonus:true, rate:5, cap:200, min:100, rebate:1, code:'DEM23456' },
  save(value) { localStorage.setItem('lp.demo.invite.v1', JSON.stringify(value)); }
};
