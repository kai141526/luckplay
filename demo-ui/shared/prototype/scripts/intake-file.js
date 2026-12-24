// Reuse S03 readBatch for both templates. The receipt header and numeric fields stay strict.
window.LP_FILE=(()=>{
function readBatch(input,headers) {
  const rows = []
  let line = 1, start = 1, quoted = false, finished = false, parts = [], value = ''
  const fail = msg => { throw Object.assign(Error(msg),{start}) }
  const push = () => {
    // Match the header, SKU, mode, quantity and prices exactly. Keep single-entry bin/cert normalization.
    const field = rows.length ? headers[parts.length] : null
    if (value.includes('\uFEFF')) fail('含有文件开头以外的字节顺序标记。')
    if(parts.length>headers.length)fail('columns')
    parts.push(field === 'bin' || field === 'cert' ? value.trim() : value)
    value = ''
    finished = false
  }
  // TextDecoder has already consumed the optional initial UTF-8 BOM.
  if (input.startsWith('\uFEFF')) throw Error('文件开头只能有一个 UTF-8 字节顺序标记。')
  const text = input.replace(/\r\n?/g, '\n')
  for (let i = 0; i <= text.length; i++) {
    const chr = text[i]
    if (quoted) {
      if (!chr) fail('的引号没有闭合。')
      if (chr === '"') {
        if (text[i+1] === '"') { value += '"'; i++ }
        else { quoted = false; finished = true }
      } else {
        if (chr === '\n') line++
        value += chr
      }
    } else if (chr === ',' || chr === '\n' || chr === undefined) {
      // A quoted empty field is a real one-column record. Only skip a physically empty line.
      const emptyLine = !parts.length && !finished && value === ''
      push()
      if (chr !== ',') {
        if (!emptyLine) rows.push({start, parts})
        if(rows.length>1001)throw Error('limit')
        start = ++line
        parts = []
      }
    } else if (finished) fail('的闭合引号后有多余字符。')
    else if (chr === '"') {
      if (value) fail('的双引号位置有误。')
      quoted = true
    } else value += chr
  }
  if (!rows.length || JSON.stringify(rows.shift().parts) !== JSON.stringify(headers)) {
    throw Error('表头不匹配。请按“文件格式”中的列名与顺序重新选择文件。')
  }
  if (!rows.length) throw Error('文件没有可预览的记录。')
  if (rows.length > 1000) throw Error('每批最多 1000 行数据，请分批导入')
  return rows.map(({start, parts}, i) => ({
    start, logical:i+1, badColumns:parts.length !== headers.length,
    ...Object.fromEntries(headers.map((h,k) => [h,parts[k] || '']))
  }))
}

  function mount({body,t,header,example,name,reason,receive,reset,suspend,cancel}) {
    let generation=0;
    const q=id=>body.querySelector('#lp-csv-'+id);
    const link='data:text/csv;charset=utf-8,'+encodeURIComponent('\uFEFF'+header+'\r\n'+example+'\r\n');
    body.querySelector('.csv-picker').innerHTML=`<input id="lp-csv-file" type="file" accept=".csv,text/csv" hidden>
      <button class="luka-btn" type="button" id="lp-csv-pick">${t('选择 CSV 文件','選擇 CSV 檔案','Choose CSV file')}</button>
      <button class="luka-btn" type="button" id="lp-csv-example">${t('试用示例','試用範例','Use example')}</button>
      <a download="${name}.csv" href="${link}">${t('下载模板','下載範本','Download template')}</a>`;
    const file=q('file'),panel=q('state'),dialog=document.getElementById('luka-dialog-backdrop');
    function clear(){
      ++generation;reset();panel.replaceChildren();panel.dataset.read='no';
    }
    q('pick').onclick=()=>{if(suspend){++generation;suspend()}else clear();file.value='';file.click()};
    file.addEventListener('cancel',()=>{if(cancel)cancel();else clear()});
    async function read(f){
      if(!f){if(cancel)cancel();else clear();return}
      clear();
      const ticket=generation;
      const current=()=>ticket===generation&&file.isConnected&&!dialog.classList.contains('hidden');
      panel.textContent=t('正在读取…','正在讀取…','Reading…');
      const limits=t('每次最多 1 MiB、1000 行，请拆成多个文件。','每次最多 1 MiB、1000 行，請拆成多個檔案。','Limit 1 MiB and 1,000 rows. Split this file.');
      try{
        if(f.size>1048576)throw Error('limit');
        const input=new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer());
        if(!current())return;
        const rows=readBatch(input,header.split(','));
        const bad=rows.find(x=>x.badColumns);
        if(bad)throw Object.assign(Error('columns'),{start:bad.start});
        receive(rows);
      }catch(e){
        if(!current())return;
        reset();
        const row=e.start?t('第 '+e.start+' 行','第 '+e.start+' 行','Line '+e.start)+' · ':'';
        panel.textContent=/limit|1000/.test(e.message)?limits:row+(e.start?
          t('请检查列数和双引号，再选一次文件。','請檢查欄數和雙引號，再選一次檔案。','Check columns and quotes, then select the file again.'):reason);
      }finally{if(current())panel.dataset.read='yes'}
    }
    q('example').onclick=()=>{file.value='';read(new Blob([header+'\r\n'+example]))};
    file.onchange=()=>read(file.files?.[0]);
  }
  return {mount,readBatch};
})();
