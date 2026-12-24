window.PV_BUDGET_LANGUAGE = (function () {
  // UX51. Match whole labels and messages only. Never translate the captured order IDs,
  // amounts, approval reasons or payment references inside a message.
  function budgetText(text, lang) {
    const column = {'zh-Hant':1, en:2, ms:3}[lang]
    if (!column || !text) return text
    if (!budgetText.labels) {
      const labels = new Map(), messages = []
      const copy = `采购报价与购前授权|採購報價與購前授權|Quote and purchase authorization|Sebut harga dan kebenaran pembelian
采购详情|採購詳情|Purchase details|Butiran pembelian
查看采购详情|查看採購詳情|View purchase|Lihat pembelian
报价与采购授权|報價與採購授權|Quote and authorization|Sebut harga dan kebenaran
‹ 返回采购清单|‹ 返回採購清單|‹ Purchases|‹ Senarai pembelian
采购核验|採購核驗|Purchase check|Semakan pembelian
演练身份|演練身分|Test role|Peranan ujian
买手 · 林|買手 · 林|Buyer · Lin|Pembeli · Lin
财务 · 周|財務 · 周|Finance · Zhou|Kewangan · Zhou
风控 · 陈|風控 · 陳|Risk · Chen|Risiko · Chen
买手兼财务 · 林|買手兼財務 · 林|Buyer + Finance · Lin|Pembeli + Kewangan · Lin
财务兼风控 · 周（以风控处理）|財務兼風控 · 周（以風控處理）|Finance + Risk · Zhou (as Risk)|Kewangan + Risiko · Zhou (sebagai Risiko)
无采购权限|無採購權限|No purchase access|Tiada akses pembelian
演练条件|演練條件|Test scenario|Senario ujian
正常|正常|Normal|Biasa
原担保少 THB 5|原擔保少 THB 5|Guarantee THB 5 below cap|Jaminan THB 5 di bawah had
担保高于上限 THB 5|擔保高於上限 THB 5|Guarantee THB 5 above cap|Jaminan THB 5 melebihi had
审批人已撤权|審批人權限已撤銷|Approver access revoked|Akses pelulus ditarik balik
预留不足|預留不足|Insufficient reserves|Rizab tidak cukup
覆盖率不足|覆蓋率不足|Low coverage|Liputan rendah
响应丢失|回應遺失|Response lost|Respons hilang
任务版本已变|任務版本已變|Task version changed|Versi tugas berubah
采购超时|採購逾時|Purchase timed out|Masa pembelian tamat
模拟数据仅在本页生效。切换身份接力操作，刷新页面可重新开始。|模擬資料僅在本頁生效。切換身分接力操作，重新載入可重新開始。|Test data stays on this page. Switch roles to continue or reload to start over.|Data ujian hanya di halaman ini. Tukar peranan untuk meneruskan atau muat semula untuk bermula semula.
驳回原因|駁回原因|Reason for rejection|Sebab penolakan
取消|取消|Cancel|Batal
确认|確認|Confirm|Sahkan
买手林|買手林|Buyer Lin|Pembeli Lin
财务周|財務周|Finance · Zhou|Kewangan · Zhou
风控周|風控周|Risk · Zhou|Risiko · Zhou
风控陈|風控陳|Risk · Chen|Risiko · Chen
财务核算中|財務核算中|In reconciliation|Dalam penyelarasan
异常待核|異常待核|Exception under review|Kes luar biasa disemak
待报价|待報價|Awaiting quote|Menunggu sebut harga
审批中|審批中|Awaiting approval|Menunggu kelulusan
已驳回|已駁回|Rejected|Ditolak
待重验|待重驗|Recheck needed|Perlu semakan semula
可采购|可採購|Authorized to buy|Pembelian dibenarkan
待采购|待採購|Awaiting purchase|Menunggu pembelian
待到仓|待到倉|Awaiting delivery|Menunggu ketibaan
缺货待处理|缺貨待處理|Stockout pending|Kehabisan stok belum selesai
待核对|待核對|Review needed|Perlu semakan
已超时|已逾時|Expired|Tamat tempoh
结果待核|結果待核|Result unknown|Keputusan belum pasti
待玩家选择|待玩家選擇|Awaiting player choice|Menunggu pilihan pemain
待核对替代|待核對替代|Review replacement|Semak pengganti
已登记缺货|已登記缺貨|Stockout recorded|Kehabisan stok direkodkan
已验收入仓|已驗收入倉|Received and checked|Diterima dan disemak
已完成|已完成|Complete|Selesai
供应商最新报价，含到仓费用。|供應商最新報價，含到倉費用。|Latest supplier quote including delivery to the warehouse.|Sebut harga terkini pembekal termasuk penghantaran ke gudang.
没有可查看的采购任务|沒有可查看的採購任務|No purchases to display|Tiada tugas pembelian
当前身份无采购权限。|目前身分無採購權限。|This role has no purchase access.|Peranan ini tiada akses pembelian.
采购时限已过|採購時限已過|Deadline passed|Masa tamat
剩余 {1} 小时|剩餘 {1} 小時|{1} h left|Baki {1} jam
原单上限|原單上限|Original cap|Had asal
本次报价|本次報價|Quote|Sebut harga
超出上限|超出上限|Over cap|Lebihan
上次请求的响应丢失。结果待核，禁止购买或重复提交。请查询原单。|上次請求的回應遺失。結果待核，禁止購買或重複提交。請查詢原單。|The last response was lost. Check the original order before taking any action. Do not buy or resubmit.|Respons terakhir hilang. Semak pesanan asal. Jangan beli atau hantar semula selagi keputusan belum pasti.
查询原单|查詢原單|Check original order|Semak pesanan asal
申请已驳回 · {1}。调整报价或说明后重新提交。|申請已駁回 · {1}。調整報價或說明後重新提交。|Request rejected · {1}. Revise the quote or explanation and resubmit.|Permohonan ditolak · {1}. Ubah sebut harga atau sebab dan hantar semula.
购前报价|購前報價|Purchase quote|Sebut harga pembelian
供应商报价（THB）|供應商報價（THB）|Supplier quote (THB)|Sebut harga pembekal (THB)
追加原因|追加原因|Reason for increase|Sebab penambahan
填写超出原上限的原因|填寫超出原上限的原因|Why does the quote exceed the cap?|Mengapa sebut harga melebihi had?
登记缺货|登記缺貨|Report stockout|Laporkan kehabisan stok
申请追加|申請追加|Request increase|Mohon tambahan
买手尚未提交申请。|買手尚未提交申請。|The buyer has not submitted a request.|Pembeli belum menghantar permohonan.
已驳回 · {1}|已駁回 · {1}|Rejected · {1}|Ditolak · {1}
撤回申请|撤回申請|Withdraw request|Tarik balik permohonan
你是这笔申请的买手，不能参与审批。请由其他财务人员处理。|你是這筆申請的買手，不能參與審批。請由其他財務人員處理。|As the buyer, you cannot approve this request. Ask another Finance officer to review it.|Sebagai pembeli, anda tidak boleh meluluskan permohonan ini. Minta pegawai Kewangan lain menyemaknya.
等待财务和风控审批。暂不可采购。|等待財務和風控審批。暫不可採購。|Waiting for Finance and Risk. Do not buy yet.|Menunggu kelulusan Kewangan dan Risiko. Jangan beli dulu.
等待财务审批。暂不可采购。|等待財務審批。暫不可採購。|Waiting for Finance. Do not buy yet.|Menunggu kelulusan Kewangan. Jangan beli dulu.
等待风控审批。暂不可采购。|等待風控審批。暫不可採購。|Waiting for Risk. Do not buy yet.|Menunggu kelulusan Risiko. Jangan beli dulu.
同一人不能同时批准财务和风控。请换另一位审批人。|同一人不能同時批准財務和風控。請換另一位審批人。|Finance and Risk must approve separately. Choose a different approver.|Kewangan dan Risiko memerlukan dua pelulus berbeza. Pilih pelulus lain.
你已批准。仍需另一位审批人处理，本单尚未取得购买授权。|你已批准。仍需另一位審批人處理，本單尚未取得購買授權。|You approved this request. A second approval is still needed. Purchase is not authorized yet.|Anda sudah meluluskan permohonan ini. Kelulusan kedua masih diperlukan. Pembelian belum dibenarkan.
核对原预留和本次差额。独立泰铢采购款可用 THB {1}。 签署仅对本次报价有效。|核對原預留和本次差額。獨立泰銖採購款可用 THB {1}。簽署僅對本次報價有效。|Check the original reserve and the difference. Pre-funded THB procurement balance THB {1}. Your signature covers only this quote.|Semak rizab asal dan perbezaan. Dana perolehan THB berasingan tersedia THB {1}. Tandatangan hanya sah untuk sebut harga ini.
核对原供给修订及成本上界。预估全站覆盖率 128.2%，法币 131.2%，门槛 110%。 签署仅对本次报价有效。|核對原供給修訂及成本上限。預估全站覆蓋率 128.2%，法幣 131.2%，門檻 110%。簽署僅對本次報價有效。|Check the original supply revision and cost cap. Estimated coverage is 128.2% overall and 131.2% for fiat. Minimum 110%. Your signature covers only this quote.|Semak versi bekalan asal dan had kos. Anggaran liputan keseluruhan 128.2%, fiat 131.2%, minimum 110%. Tandatangan hanya sah untuk sebut harga ini.
驳回|駁回|Reject|Tolak
财务批准|財務批准|Approve as Finance|Lulus sebagai Kewangan
风控批准|風控批准|Approve as Risk|Lulus sebagai Risiko
更换报价|更換報價|Change quote|Tukar sebut harga
重新核验|重新核驗|Recheck|Semak semula
已完成预留及重验，本单最多可按 THB {1} 购买。实际购入后再登记成本。|已完成預留及重驗，本單最多可按 THB {1} 購買。實際購入後再登記成本。|Funds reserved and checks passed. You may spend up to THB {1}. Record the cost after purchase.|Dana telah dirizabkan dan semakan lulus. Had pembelian THB {1}. Rekod kos selepas membeli.
实采成本（THB）|實採成本（THB）|Actual cost (THB)|Kos sebenar (THB)
实际买到后填写|實際買到後填寫|Enter after purchase|Isi selepas membeli
已花款异常核对|已付款異常核對|Report payment issue|Laporkan masalah bayaran
付款结果不明|付款結果不明|Payment status unknown|Status bayaran tidak pasti
确认已买|確認已買|Confirm purchase|Sahkan pembelian
已冻结|已凍結|Frozen|Dibekukan
已记录实采 THB {1}，等待仓库独立验货。返回采购清单核验到仓，验收前不能发货。|已記錄實採 THB {1}，等待倉庫獨立驗貨。返回採購清單核驗到倉，驗收前不能出貨。|Purchase of THB {1} recorded. Return to Purchases to verify delivery. Shipping is blocked until the warehouse independently inspects the item.|Pembelian THB {1} direkodkan. Kembali ke senarai pembelian untuk mengesahkan ketibaan. Penghantaran disekat sehingga gudang menjalankan pemeriksaan bebas.
申报异常实采 THB {1}|申報異常實採 THB {1}|Reported payment issue · THB {1}|Masalah bayaran dilaporkan · THB {1}
本单与预留已冻结，禁止重复购买、换价或转缺货。|本單與預留已凍結，禁止重複購買、換價或轉缺貨。|Order and reserves frozen. Do not buy again, change the quote or report a stockout.|Pesanan dan rizab dibekukan. Jangan beli semula, tukar harga atau laporkan kehabisan stok.
财务已确认支出，待人工核算差异。|財務已確認支出，待人工核算差異。|Finance confirmed payment. Manual reconciliation pending.|Kewangan mengesahkan bayaran. Menunggu penyelarasan manual.
等待财务核对原始凭证。|等待財務核對原始憑證。|Waiting for Finance to check the original evidence.|Menunggu Kewangan menyemak bukti asal.
确认未支出且无在途|確認未支出且無在途|Confirm no payment made or pending|Sahkan tiada bayaran dibuat atau tertunda
确认已支出，转核算|確認已支出，轉核算|Confirm payment and reconcile|Sahkan bayaran untuk penyelarasan
已转缺货处理，等待原有流程处理。没有发起退款或采购。|已轉缺貨處理，等待原有流程處理。沒有發起退款或採購。|Sent for standard stockout handling. No refund or purchase initiated.|Dihantar untuk proses kehabisan stok biasa. Tiada bayaran balik atau pembelian dimulakan.
采购时间已过，原申请已失效。按原单进入超时核对。|採購時間已過，原申請已失效。按原單進入逾時核對。|The deadline passed and the request expired. Review the timeout on the original order.|Tempoh pembelian dan permohonan tamat. Semak pesanan asal.
订单版本变化或审批人已撤权，原审批已失效。请先刷新，再重新核对报价。|訂單版本變更或審批人權限已撤銷，原審批已失效。請先重新整理，再核對報價。|The order changed or an approver lost access. Prior approvals are void. Reload and check the quote again.|Pesanan berubah atau akses pelulus ditarik balik. Kelulusan lama terbatal. Muat semula dan semak sebut harga.
刷新原单|重新整理原單|Reload order|Muat semula pesanan
申请 #{1}　·　买手林|申請 #{1}　·　買手林|Request #{1} · Buyer Lin|Permohonan #{1} · Pembeli Lin
原供给修订 R3|原供給修訂 R3|Original supply R3|Bekalan asal R3
原担保 THB {1}　已补预留 THB {2}|原擔保 THB {1}　已補預留 THB {2}|Original guarantee THB {1} · Added reserve THB {2}|Jaminan asal THB {1} · Rizab ditambah THB {2}
原担保 THB {1}　须补预留 THB {2}|原擔保 THB {1}　須補預留 THB {2}|Original guarantee THB {1} · Extra reserve needed THB {2}|Jaminan asal THB {1} · Rizab tambahan diperlukan THB {2}
财务审批|財務審批|Finance approval|Kelulusan Kewangan
风控审批|風控審批|Risk approval|Kelulusan Risiko
周 · 已批准|周 · 已批准|Zhou · Approved|Zhou · Diluluskan
陈 · 已批准|陳 · 已批准|Chen · Approved|Chen · Diluluskan
待处理|待處理|Pending|Menunggu
已停止|已停止|Stopped|Dihentikan
预留与重验|預留與重驗|Reserve and recheck|Rizab dan semak semula
已通过|已通過|Passed|Lulus
未通过|未通過|Failed|Gagal
未执行|未執行|Not run|Belum dijalankan
操作记录 · {1}|操作紀錄 · {1}|Activity · {1}|Aktiviti · {1}
尚未提交报价。实采成本未登记。|尚未提交報價。實採成本未登記。|No quote submitted or cost recorded.|Belum ada sebut harga atau rekod kos.
输入大于零的金额，最多两位小数。|輸入大於零的金額，最多兩位小數。|Enter a positive amount with up to two decimal places.|Masukkan amaun positif dengan maksimum dua tempat perpuluhan.
超出原上限 THB {1}，已担保 THB {2}，须补预留 THB {3}。财务和风控分别批准，补足预留并重验后才可采购。|超出原上限 THB {1}，已擔保 THB {2}，須補預留 THB {3}。財務和風控分別批准，補足預留並重驗後才可採購。|THB {1} over cap. Guaranteed THB {2}. Extra reserve required THB {3}. Buy only after separate Finance and Risk approvals, full funding and a successful recheck.|THB {1} melebihi had. Jaminan THB {2}. Rizab tambahan THB {3}. Beli hanya selepas kelulusan berasingan Kewangan dan Risiko, rizab cukup dan semakan semula lulus.
未超上限，原担保不足，已担保 THB {1}，须补预留 THB {2}。财务和风控分别批准，补足预留并重验后才可采购。|未超上限，原擔保不足，已擔保 THB {1}，須補預留 THB {2}。財務和風控分別批准，補足預留並重驗後才可採購。|Within cap but the guarantee of THB {1} falls short. Extra reserve required THB {2}. Buy only after separate Finance and Risk approvals, full funding and a successful recheck.|Dalam had tetapi jaminan THB {1} tidak cukup. Rizab tambahan THB {2}. Beli hanya selepas kelulusan berasingan Kewangan dan Risiko, rizab cukup dan semakan semula lulus.
报价在原上限内，可直接核验购前授权。|報價在原上限內，可直接核驗購前授權。|Within the original cap. Check purchase authorization now.|Dalam had asal. Semak kebenaran pembelian sekarang.
申请追加预算|申請追加預算|Request budget increase|Mohon tambahan bajet
核验购前授权|核驗購前授權|Check authorization|Semak kebenaran
独立采购款预留不足|獨立採購款預留不足|Insufficient THB procurement funds|Dana rizab tidak cukup
模拟重验覆盖率 109.9%，低于 110%|模擬重驗覆蓋率 109.9%，低於 110%|Test coverage 109.9%, below 110%|Liputan ujian 109.9%, di bawah 110%
，本次未占用资金|，本次未占用資金|. No funds reserved|. Tiada dana dirizabkan
。未增加预留，不可购买。请在条件恢复后重新核验。|。未增加預留，不可購買。請在條件恢復後重新核驗。|. No extra funds reserved. Do not buy. Recheck when conditions recover.|. Tiada rizab ditambah. Jangan beli. Semak semula apabila keadaan pulih.
核验通过 · 新增预留 THB {1} · 购前授权 THB {2}|核驗通過 · 新增預留 THB {1} · 購前授權 THB {2}|Passed · Reserve added THB {1} · Authorized THB {2}|Lulus · Rizab ditambah THB {1} · Had dibenarkan THB {2}
结果待核，请查询原单|結果待核，請查詢原單|Result unknown. Check the original order.|Keputusan belum pasti. Semak pesanan asal.
原单已查回，|已查回原單，|Order retrieved.|Pesanan ditemui.
确认已支出|確認已支出|Confirm payment|Sahkan bayaran
核实未支出且无在途|核實未支出且無在途|Verify no payment made or pending|Semak tiada bayaran dibuat atau tertunda
只转交差异核算，保留冻结，不补款或追认。|只轉交差異核算，保留凍結，不補款或追認。|Send for reconciliation only. Keep the freeze. No extra payment or retroactive approval.|Hantar untuk penyelarasan sahaja. Kekalkan pembekuan. Tiada bayaran tambahan atau kelulusan retrospektif.
请确认财务流水和供应商均已核实，无扣款且无在途。作废原授权，释放未用追加预留。|請確認財務流水和供應商均已核實，無扣款且無在途。作廢原授權，釋放未用追加預留。|Check the ledger and supplier for charges or pending payments. Confirming none voids authorization and releases unused extra reserves.|Semak lejar dan pembekal. Sahkan tiada caj atau bayaran tertunda untuk membatalkan kebenaran dan melepaskan baki rizab tambahan.
登记财务核对|登記財務核對|Record finance review|Rekod semakan kewangan
财务周 · 确认已支出，转差异核算 · {1}|財務周 · 確認已支出，轉差異核算 · {1}|Finance · Zhou confirmed payment for reconciliation · {1}|Kewangan · Zhou sahkan bayaran untuk penyelarasan · {1}
财务周 · 核实未支付，作废授权 · {1}|財務周 · 核實未支付，作廢授權 · {1}|Finance · Zhou verified no payment and voided authorization · {1}|Kewangan · Zhou sahkan tiada bayaran dan batalkan kebenaran · {1}
核对凭证编号|核對憑證編號|Verification reference|Rujukan semakan
冻结采购单|凍結採購單|Freeze purchase order|Bekukan pesanan
结果未知，保留预留并交财务核查。禁止重买或转缺货。|結果未知，保留預留並交財務核查。禁止重買或轉缺貨。|Payment unknown. Keep reserves for Finance review. Do not buy again or report a stockout.|Bayaran belum pasti. Kekalkan rizab untuk semakan Kewangan. Jangan beli semula atau laporkan kehabisan stok.
登记并冻结|登記並凍結|Record and freeze|Rekod dan bekukan
付款结果待核 · {1}|付款結果待核 · {1}|Payment under review · {1}|Bayaran dalam semakan · {1}
付款凭证或核查线索|付款憑證或核查線索|Payment evidence or leads|Bukti atau petunjuk bayaran
请先填写已实际支付的金额。|請先填寫已實際支付的金額。|Enter the amount paid first.|Masukkan amaun yang dibayar dahulu.
登记异常实采|登記異常實採|Report payment exception|Laporkan bayaran luar biasa
保留当前预留，交人工核对 THB {1} 的实采事实。不会追认授权或自动付款。|保留目前預留，交人工核對 THB {1} 的實採事實。不會追認授權或自動付款。|Keep reserves and send the THB {1} purchase for manual review. No retroactive approval or automatic payment.|Kekalkan rizab untuk semakan manual pembelian THB {1}. Tiada kelulusan retrospektif atau bayaran automatik.
模拟登记异常|模擬登記異常|Simulate report|Simulasikan laporan
异常待核 · 买手林申报 THB {1} · {2}|異常待核 · 買手林申報 THB {1} · {2}|Under review · Buyer Lin reported THB {1} · {2}|Dalam semakan · Pembeli Lin melaporkan THB {1} · {2}
付款凭证编号|付款憑證編號|Payment reference|Rujukan bayaran
原任务失效，不能继续采购|原任務失效，不能繼續採購|Task invalid. Stop purchasing.|Tugas tidak sah. Hentikan pembelian.
请核对报价。|請核對報價。|Check the quote.|Semak sebut harga.
请填写追加原因。|請填寫追加原因。|Enter the reason for the increase.|Masukkan sebab penambahan.
买手林提交 #{1} · 报价 THB {2}，超额 THB {3}，须补预留 THB {4}|買手林提交 #{1} · 報價 THB {2}，超額 THB {3}，須補預留 THB {4}|Buyer Lin submitted #{1} · Quote THB {2}, over cap THB {3}, extra reserve needed THB {4}|Pembeli Lin menghantar #{1} · Sebut harga THB {2}, lebihan THB {3}, rizab tambahan THB {4}
先确认尚未购买。更换将作废这笔购前授权和原审批，释放未使用的追加预留。|先確認尚未購買。更換將作廢這筆購前授權和原審批，釋放未使用的追加預留。|Confirm you have not purchased yet. Changing the quote voids authorization and approvals and releases unused extra reserves.|Sahkan anda belum membeli. Penukaran membatalkan kebenaran dan kelulusan serta melepaskan baki rizab tambahan.
作废并重新报价|作廢並重新報價|Void and requote|Batal dan ubah harga
原报价及授权已失效，释放未用追加预留|原報價及授權已失效，釋放未用追加預留|Quote and authorization voided. Unused extra reserves released.|Sebut harga dan kebenaran terbatal. Baki rizab tambahan dilepaskan.
买手林撤回申请，原审批失效|買手林撤回申請，原審批失效|Buyer Lin withdrew the request. Approvals voided.|Pembeli Lin menarik balik permohonan. Kelulusan terbatal.
当前身份不能签署此申请。|目前身分不能簽署此申請。|This role cannot sign this request.|Peranan ini tidak boleh menandatangani permohonan ini.
驳回追加申请|駁回追加申請|Reject budget increase|Tolak tambahan bajet
确认财务审批|確認財務審批|Confirm Finance approval|Sahkan kelulusan Kewangan
确认风控审批|確認風控審批|Confirm Risk approval|Sahkan kelulusan Risiko
{1} · 申请 #{2}。报价 THB {3}，超出原上限 THB {4}，须补足 THB {5}。驳回不影响原单。|{1} · 申請 #{2}。報價 THB {3}，超出原上限 THB {4}，須補足 THB {5}。駁回不影響原單。|{1} · Request #{2}. Quote THB {3}, over cap THB {4}, extra reserve THB {5}. Rejection leaves the original order unchanged.|{1} · Permohonan #{2}. Sebut harga THB {3}, lebihan THB {4}, rizab tambahan THB {5}. Penolakan tidak menjejaskan pesanan asal.
{1} · 申请 #{2}。报价 THB {3}，超出原上限 THB {4}，须补足 THB {5}。正式操作须使用已登记的硬件凭据。|{1} · 申請 #{2}。報價 THB {3}，超出原上限 THB {4}，須補足 THB {5}。正式操作須使用已登記的硬體憑證。|{1} · Request #{2}. Quote THB {3}, over cap THB {4}, extra reserve THB {5}. Live approvals require a registered hardware credential.|{1} · Permohonan #{2}. Sebut harga THB {3}, lebihan THB {4}, rizab tambahan THB {5}. Kelulusan sebenar memerlukan kelayakan perkakasan berdaftar.
确认驳回|確認駁回|Confirm rejection|Sahkan penolakan
模拟签署|模擬簽署|Simulate signature|Simulasikan tandatangan
实采须大于零且不超过 THB {1}。已花款请登记异常，禁止换价追认。|實採須大於零且不超過 THB {1}。已付款請登記異常，禁止換價追認。|Enter a positive cost up to THB {1}. If already paid, report an exception. Do not change the quote to cover it.|Masukkan kos positif hingga THB {1}. Jika sudah bayar, laporkan masalah. Jangan tukar harga untuk menampung bayaran.
实采成本 THB {1}。登记后进入待到仓，仍需仓库验收。|實採成本 THB {1}。登記後進入待到倉，仍需倉庫驗收。|Actual cost THB {1}. Once recorded, the order awaits delivery and warehouse inspection.|Kos sebenar THB {1}. Selepas direkodkan, pesanan menunggu ketibaan dan pemeriksaan gudang.
记录模拟采购|記錄模擬採購|Record test purchase|Rekod pembelian ujian
买手林登记实采 THB {1} · 未用额度 THB {2}|買手林登記實採 THB {1} · 未用額度 THB {2}|Buyer Lin recorded THB {1} · Unused THB {2}|Pembeli Lin merekodkan THB {1} · Baki THB {2}
仅在初始报价时可设置担保。|僅在初始報價時可設定擔保。|Set the guarantee with the initial quote only.|Tetapkan jaminan semasa sebut harga awal sahaja.
冻结持续，原单禁止重买|凍結持續，原單禁止重買|Order still frozen. Do not buy again.|Pesanan masih dibekukan. Jangan beli semula.
授权失效，先核对是否已经支出|授權失效，先核對是否已經支出|Authorization expired. Check for payment first.|Kebenaran tamat. Semak bayaran dahulu.
审批人失权，原决定已失效|審批人失去權限，原決定已失效|Approver access revoked. Decision voided.|Akses pelulus ditarik balik. Keputusan terbatal.`
      for (const line of copy.split('\n')) {
        const row = line.split('|')
        if (!row[0].includes('{1}')) labels.set(row[0], row)
        else {
          const parts = row[0].split(/\{\d+\}/).map(s => s.replaceAll('.', '\\.'))
          messages.push([new RegExp('^' + parts.join('([\\s\\S]+?)') + '$'), row])
        }
      }
      budgetText.labels = labels
      budgetText.messages = messages
    }
    const s = text.replaceAll('\u00a0', ' ')
    const label = budgetText.labels.get(s)
    if (label) return label[column]
    const t = part => budgetText(part, lang)
    if (s.startsWith('请填写') && s.endsWith('。')) {
      const field = t(s.slice(3, -1))
      return ['', '請填寫'+field+'。', 'Required field — '+field+'.', 'Medan wajib — '+field+'.'][column]
    }
    for (const who of ['财务周','风控陈','风控周']) {
      for (const action of ['驳回 · ','批准申请 #']) {
        if (s.startsWith(who+action)) return t(who)+(action[0]==='驳'
          ? ['', '駁回 · ', ' rejected · ', ' menolak · ']
          : ['', '批准申請 #', ' approved request #', ' meluluskan permohonan #'])[column]+text.slice(who.length+action.length)
      }
    }
    for (const prefix of ['原单已查回，','独立采购款预留不足','模拟重验覆盖率 109.9%，低于 110%']) {
      if (s.startsWith(prefix)) return t(prefix)+(column!==1 && prefix==='原单已查回，'?' ':'')+t(text.slice(prefix.length))
    }
    const freeze = '本单与预留已冻结，禁止重复购买、换价或转缺货。'
    if (/^(付款结果不明|申报异常实采 THB [\d,.]+)。本单与预留/.test(s)) {
      const [report, status] = text.split('。'+freeze)
      if (status) return t(report)+(column===1?'。':'. ')+t(freeze)+(column===1?'':' ')+t(status)
    }
    for (const [pattern, row] of budgetText.messages) {
      const fields = pattern.exec(text) || pattern.exec(s)
      if (fields) return row[column].replace(/\{(\d+)\}/g, (_, i) => fields[i])
    }
    return text
  }

  function localizeBudget(root, lang) {
    if (!root) return
    const cache = localizeBudget.cache || (localizeBudget.cache = new WeakMap())
    function set(node, key, value) {
      if (!value) return
      let entries = cache.get(node)
      if (!entries) cache.set(node, entries = new Map())
      const prev = entries.get(key)
      const source = prev && prev.output === value ? prev.source : value
      const output = budgetText(source, lang)
      entries.set(key, {source, output})
      if (output === value) return
      if (key === 'textContent') node.textContent = output
      else node.setAttribute(key, output)
    }
    const attrs = el => {
      if (!el?.getAttribute) return
      for (const key of ['aria-label','placeholder']) set(el, key, el.getAttribute(key))
    }
    attrs(root.host?.closest('[data-purchase-detail]'))
    attrs(root)
    for (const el of root.querySelectorAll('[aria-label],[placeholder]')) attrs(el)
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement
      if (!el || el.closest('style,script,textarea,[contenteditable],#heading,[translate="no"]')) continue
      if (el.matches('p.muted') && el.previousElementSibling?.querySelector('h3')) continue
      set(n, 'textContent', n.textContent)
    }
  }

  return { budgetText, localizeBudget };
})();
