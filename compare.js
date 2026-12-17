(() => {
  const dialog=$('batch'), body=$('batch-rows'), all=$('batch-all'), save=$('batch-write');
  const limits={1:[0,255],2:[-128,127],3:[0,65535],4:[-32768,32767],5:[0,4294967295],6:[-2147483648,2147483647]};
  let list=[], board, source, params, writing=false, stopped=false, uncertain=false;
  function problem(p,v) {
    if (!p) return 'Немає на борту';
    const span=limits[p.type];
    if (!Number.isFinite(v) || Math.fround(v)!==v) return 'Втрата точності';
    if (p.type===9) return '';
    if (!span || !Number.isInteger(v) || v<span[0] || v>span[1]) return 'Несумісний тип';
    return '';
  }
  function allowed() {
    return board && board===link && board.online && !(board.board.payload[6]&128) &&
      paramsComplete && params===configured && reference===source && performance.now()>=motorUntil && !uncertain;
  }
  const hide=$('batch-hide');
  const changes=()=>list.filter(i=>i.box.checked && !i.issue && !i.done && !i.row.hidden);
  function filterRows() {
    const query=$('batch-search').value.trim().toUpperCase();
    let count=0;
    for(const i of list) {
      const special=paramProtection.locked(i.name);
      if (special) count++;
      if (special && hide.checked) i.box.checked=false;
      i.row.hidden=(special && hide.checked) || !i.name.includes(query);
    }
    set('batch-hidden','· '+count);
    update();
  }
  function update() {
    if (writing) return;
    const eligible=list.filter(item=>!item.issue&&!item.done&&!item.row.hidden);
    const n=changes().length;
    all.checked=n>0 && n===eligible.length;
    all.indeterminate=n>0 && n<eligible.length;
    all.disabled=!eligible.length;
    save.disabled=!n||!allowed()||!!operation;
    save.textContent=(n && n===eligible.length && all.checked?'Записати всі видимі зміни':'Записати вибрані')+' · '+n;
    set('batch-status',!allowed()?'Потрібні зв’язок, роззброєний борт і повністю зчитані параметри.':
      n ? 'Вибрано '+n+' · Перед записом збережи копію параметрів.' :
      'Немає вибраних змін.');
  }
  function show() {
    board=link; params=configured; source=reference; uncertain=false;
    if (!board?.online || !paramsComplete || !source) return;
    list=[];body.replaceChildren();
    hide.disabled=false;hide.checked=$('hide-special').checked;
    $('batch-backup').disabled=false;
    $('batch-search').disabled=false;
    $('batch-search').value='';
    $('batch-progress').hidden=true;
    let same=0;
    for (const [name,value] of source) {
      const param=params.get(name);
      if (param?.value===value) { same++;continue; }
      const issue=paramProtection.locked(name)?'Лише читання':problem(param,value);
      const row=tableRow(body,['',param?describedValue(name,param.value):'—',describedValue(name,value),issue||'Відрізняється']);
      const label=document.createElement('label');
      const box=document.createElement('input');
      box.type='checkbox';box.checked=!issue;box.disabled=!!issue;
      box.onchange=update;
      label.append(box,' '+name);
      row.cells[0].append(label);
      row.dataset.state=issue?'warn':'';
      list.push({name,value,param,original:param?.value,row,box,issue});
    }
    const unavailable=list.filter(i=>i.issue).length;
    set('batch-file',($('file').files[0]?.name||'Еталон')+' · SYS '+board.board.sys+' · Збігів '+same+' · Змін '+(list.length-unavailable)+' · Пропущено '+unavailable+' · Лише на борту '+(params.size-same-list.filter(i=>i.param).length));
    filterRows();
    dialog.showModal();
    dialog.querySelector('.batch-list').scrollTop=0;
  }
  $('compare').onclick=async()=>{
    if (!paramsComplete) await readParams();
    if (paramsComplete && !operation) show();
  };
  $('batch-backup').onclick=()=>$('save-params').click();
  $('batch-close').onclick=()=>dialog.close();
  dialog.oncancel=e=>{if(writing)e.preventDefault();};
  all.onchange=()=>{for (const i of list) if(!i.box.disabled && !i.row.hidden)i.box.checked=all.checked;update();};
  hide.onchange=()=>{ $('hide-special').checked=hide.checked; drawParams(); filterRows(); };
  $('batch-search').oninput=filterRows;
  $('batch-stop').onclick=()=>{stopped=true;$('batch-stop').disabled=true;};
  function plan(entries) {
    const final=new Map(entries.map(i=>[i.name,i.value]));
    const output=servoFunctions().filter(p=>final.has(p.name));
    const owners=new Map();
    for(const pin of servoFunctions()) {
      const code=final.get(pin.name)??pin.value;
      if (!(code>=33&&code<=40 || code>=82&&code<=85)) continue;
      if (owners.has(code) && (final.has(pin.name)||final.has(owners.get(code))))
        throw new Error('Повторне призначення мотора · '+owners.get(code)+' і '+pin.name);
      owners.set(code,pin.name);
    }
    const release=output.filter(p=>owners.has(p.value)&&owners.get(p.value)!==p.name)
      .map(param=>({param,name:param.name,value:0,temporary:true}));
    return [...release,...entries];
  }
  save.onclick=async()=>{
    if (!allowed() || writing || operation) return;
    const entries=changes();
    if (document.querySelector('#outputs tr.selected, #modes .changed') &&
        !confirm('Запис скине незаписані зміни серв і режимів. Продовжити?')) return;
    if (!entries.length) return;
    let queue;
    try { queue=plan(entries); } catch(e) {set('batch-status',e.message);return;}
    if (entries.some(i=>i.original!==i.param.value)) return set('batch-status','Дані змінилися. Повтори порівняння.');
    const temporary=queue.length-entries.length;
    if (!confirm('Записати '+entries.length+' змін на SYS '+board.board.sys+'?'+
      (temporary?' Для обміну моторів тимчасово вимикаються виходи · '+queue.slice(0,temporary).map(i=>i.name).join(', ')+'.':'')+
      '\nЗапис послідовний. При перериванні підтверджені зміни залишаться на борту.')) return;
    writing=true; stopped=false;hide.disabled=true;
    for(const i of list)i.box.disabled=true;
    for(const id of ['batch-close','batch-write','batch-all','batch-backup','batch-search'])$(id).disabled=true;
    const bar=$('batch-progress');bar.hidden=false;bar.max=queue.length;bar.value=0;
    $('batch-stop').hidden=false;$('batch-stop').disabled=false;
    let done=0,reason='',inFlight;
    await run('batch',async()=>{
      try {
        for (const item of queue) {
          if (stopped) {reason='Зупинено користувачем.';break;}
          if (!allowed()) throw new Error('Змінився стан борта або зв’язку.');
          inFlight=item;
          set('batch-status','Запис '+item.name+' · '+bar.value+' / '+queue.length);
          const result=await board.setParam(item.param,item.value);
          item.param.value=result;
          if (result!==item.value) throw new Error(item.name+' · борт повернув '+result);
          bar.value++;
          if (!item.temporary) {
            item.done=true;item.box.checked=false;done++;
            item.row.dataset.state='ok';
            item.row.cells[3].textContent='Підтверджено';
          }
          inFlight=null;
        }
      } catch(e) {
        reason=e.message;
        if(inFlight?.row){inFlight.row.cells[3].textContent='Не підтверджено';inFlight.row.dataset.state='warn';}
      } finally {
        if (params===configured) {
          if (inFlight || (done<entries.length && temporary)) {
            uncertain=true; uncertainMap=configured;paramsComplete=false;
          }
          configured=new Map(configured);
          if (uncertain) uncertainMap=configured;
          drawParams();
        }
      }
    },'batch-status');
    writing=false;hide.disabled=false;
    $('batch-stop').hidden=true;
    $('batch-close').disabled=false;
    $('batch-search').disabled=false;
    set('batch-status','Підтверджено '+done+' із '+entries.length+'. '+reason+(uncertain?' Зчитай борт повторно.':''));
  };
})();
