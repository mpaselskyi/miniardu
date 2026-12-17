const paramCollator = new Intl.Collator('en',{numeric:true});
function openMask(name,original,preview=false) {
  const dialog = $('mask-editor');
  const param = configured.get(name);
  const bits = paramInfo(name).bits;
  const labels = Object.entries(bits);
  const known = labels.reduce((v,[bit]) => v | (1 << bit),0);
  const hex = v => '0x'+(v>>>0).toString(16).toUpperCase().padStart(8,'0');

  const input = $('bit-search'), only = $('bit-selected'), list = $('bit-list');
  const save = $('bit-save');
  const width = ({1:8,2:8,3:16,4:16})[param?.type] || 32;
  const unknown = (original & ~known & (0xffffffff >>> (32-width))) >>> 0;
  const signed = original < 0 || [2,4,6].includes(param?.type);
  const translations = {InvertRX:'Інверсія RX',InvertTX:'Інверсія TX',HalfDuplex:'Напівдуплекс',
    SwapTXRX:'Поміняти TX і RX місцями',DisableFIFO:'Вимкнути FIFO',RX_NoDMA:'RX без DMA',TX_NoDMA:'TX без DMA'};
  $('bit-help').open=false;
  let next = original;
  set('mask-title',name);
  set('mask-kind',preview ? 'Довідник · без запису' : 'Редагування бітової маски');
  set('mask-description',parameterDocs(name));
  set('mask-original','Було '+original);
  set('bit-cancel',preview?'Закрити':'Скасувати');
  input.value='';
  only.checked=false;
  save.hidden=preview;
  list.replaceChildren();
  const flags=labels.map(([bit,text])=>{
    const row=document.createElement('label');
    const box=document.createElement('input');
    box.type='checkbox';
    box.disabled=Number(bit)>=width;
    box.checked=box.defaultChecked=!box.disabled && Boolean(original & (1<<bit));
    const id=document.createElement('code');
    id.textContent='Біт '+bit;
    const title=document.createElement('span');
    title.textContent=translations[text] ? translations[text]+' · '+text : text;
    const value=document.createElement('small');
    value.textContent='+'+(2**bit);
    row.append(box,id,title,value);
    list.append(row);
    box.onchange=refresh;
    return {row,box,bit,search:(id.textContent+' '+title.textContent+' '+value.textContent).toLowerCase()};
  });
  const empty=document.createElement('p');
  empty.textContent='Немає прапорців за цим фільтром.';
  list.append(empty);
  function refresh() {
    let mask=unknown, selected=0, changed=0,visible=0;
    const query=input.value.trim().toLowerCase();
    for (const {row,box,bit,search} of flags) {
      if (box.checked) { mask |= 1<<bit; selected++; }
      const dirty = box.checked !== box.defaultChecked;
      if (dirty) changed++;
      row.classList.toggle('dirty',dirty);
      row.hidden=(only.checked && !box.checked) || !search.includes(query);
      if (!row.hidden) visible++;
    }
    empty.hidden=visible>0;
    next=signed ? (mask << (32-width)) >> (32-width) : mask>>>0;
    set('mask-next','→ '+next);
    set('mask-hex',hex(next));
    const valid=Number.isInteger(original) && original>=-2147483648 && original<=4294967295 && Math.fround(next)===next;
    const info=['Вибрано '+selected+' з '+flags.length,'Змінено '+changed];
    if (unknown) info.push('Невідомі біти '+hex(unknown)+' збережено');
    if (!valid) info.push('Неможливо передати без втрати точності');
    set('mask-status',info.join(' · '));
    save.disabled=!valid || !changed;
    $('bit-reset').disabled=!changed;
  }
  $('bit-reset').onclick=()=>{
    for (const {box} of flags) box.checked=box.defaultChecked;
    only.checked=false; input.value=''; refresh();
  };
  input.oninput=only.onchange=refresh;
  $('bit-cancel').onclick=()=>dialog.close('cancel');
  save.onclick=()=>dialog.close('save');
  refresh();
  dialog.returnValue='';
  dialog.showModal();
  list.scrollTop=0;
  input.focus();
  return new Promise(resolve=>{
    dialog.onclose=()=>resolve(!preview && dialog.returnValue==='save' && !save.disabled ? String(next) : null);
  });
}

const paramTable=(()=>{
  const el=id=>document.getElementById(id);
  const viewport=el('param-scroll'), body=el('diff'), table=el('param-table');
  const height=74;
  let names=[], actual, differences, filter, first=-1, end=-1, frameId;
  const panel=el('params');
  const expand=el('param-expand');
  function sizeTable() {
    if (panel.hidden) return;
    const space=window.innerHeight-viewport.getBoundingClientRect().top-14;
    const available=Math.max(175,Math.floor(space));
    if (viewport.style.height!==available+'px') {
      const atEnd=viewport.scrollTop>0 && viewport.scrollHeight-viewport.scrollTop-viewport.clientHeight<=1;
      viewport.style.height=available+'px';
      if (atEnd) viewport.scrollTop=viewport.scrollHeight;
    }
    panel.style.setProperty('--table-height',available+'px');
  }
  function full(enabled) {
    panel.classList.toggle('expanded',enabled);
    expand.setAttribute('aria-pressed',String(enabled));
    expand.textContent=enabled?'⤢ Згорнути':'⛶ На весь екран';
    if (enabled) el('catalog').open=false;
    panel.scrollTop=0;
    sizeTable();
  }
  expand.onclick=()=>full(!panel.classList.contains('expanded'));
  function jump(last) {
    viewport.scrollTop=last?viewport.scrollHeight:0;
    paint();
    viewport.focus({preventScroll:true});
  }
  el('param-first').onclick=()=>jump(false);
  el('param-last').onclick=()=>jump(true);
  viewport.addEventListener('keydown',event=>{
    if (event.key==='End'||event.key==='Home') {
      event.preventDefault();
      jump(event.key==='End');
    }
  });
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape' && panel.classList.contains('expanded') &&
       el('param-help').hidden && !document.querySelector('dialog[open]')) full(false);
  });
  const resize=new ResizeObserver(sizeTable);
  for (const node of document.querySelectorAll('main > header,main > nav,.quick,#notice,#loading-params,#params > .panel > :not(#param-workspace),#param-help .controls')) resize.observe(node);
  const scheduleSize=()=>requestAnimationFrame(sizeTable);
  new MutationObserver(scheduleSize).observe(panel,{attributes:true,attributeFilter:['hidden']});
  window.addEventListener('resize',scheduleSize);
  window.addEventListener('scroll',scheduleSize,{passive:true});
  panel.addEventListener('scroll',scheduleSize,{passive:true});
  let picked='';
  function select(name,show) {
    picked=name;
    el('param-help').hidden=!show;
    scheduleSize();
    el('param-workspace').classList.toggle('with-help',show);
    for (const row of body.rows) row.classList.toggle('picked',row.dataset.key===picked);
    if (!show) return;
    describeParameter(name,el('help-body'));
    el('help-body').scrollTop=0;
    el('catalog-masks').checked=false;
    el('catalog-query').value=name;
    if (el('catalog').open) filterCatalog();
  }
  el('help-close').onclick=()=>select(picked,false);
  document.addEventListener('keydown',event=>{
    if (event.key==='Escape' && !el('param-help').hidden && !document.querySelector('dialog[open]')) select(picked,false);
  });
  function spacer(n) {
    const row=document.createElement('tr');
    row.setAttribute('aria-hidden','true');
    row.className='spacer';
    const cell=row.insertCell();
    cell.colSpan=reference?4:3;
    cell.style.height=(n*height)+'px';
    return row;
  }
  function action(text,handler,cls='') {
    const button=document.createElement('button');
    button.className=cls;
    button.textContent=text;
    button.onclick=handler;
    return button;
  }
  function createRow(i) {
    const name=names[i],current=actual.get(name),file=reference?.get(name);
    const mask=Boolean(paramInfo(name)?.bits);
    const row=document.createElement('tr');
    row.setAttribute('aria-rowindex',i+2);
    row.dataset.key=name;
    const key=row.insertCell();
    row.classList.toggle('picked',name===picked);
    const title=action(name,()=>select(name,true),'param-key');
    title.title='Показати довідку';
    row.onclick=event=>{
      if (!event.target.closest('button') && !window.getSelection().toString()) select(name,true);
    };
    key.append(favoriteStar(name),title);
    const desc=document.createElement('div');
    desc.className='param-description';
    desc.textContent=parameterDocs(name) || groups[groupOf(name)][0];
    desc.title=desc.textContent;
    key.append(desc);
    for (const v of [file,current]) {
      const cell=row.insertCell();
      cell.textContent=valueText(v);
      if (v===undefined) continue;
      const hint=document.createElement('small');
      hint.className='param-hint';
      hint.textContent=paramLabel(name,v);
      if (mask) {
        const count=Object.keys(paramInfo(name).bits).filter(bit=>v & (1<<bit)).length;
        hint.textContent='Прапорців · '+count+(hint.textContent?' · '+hint.textContent:'');
      }
      hint.title=hint.textContent;
      cell.append(hint);
    }
    const cell=row.insertCell();
    const status=document.createElement('small');
    const locked=paramProtection.locked(name);
    status.textContent=locked ? 'Лише читання' : differences.get(name) || '';
    if (current===undefined) status.textContent=!paramsComplete ? 'Ще не зчитано' : 'Відсутній на борту';
    if (status.textContent) cell.append(status);
    if (!locked && file!==undefined && current!==undefined && file!==current) {
      row.classList.add('different');
      cell.append(action('З файлу',()=>editParam(name,true),'edit-param'));
    }
    if (!locked && current!==undefined && configured.get(name)?.type) {
      const edit=action(mask?'Прапорці':'Змінити',()=>editParam(name),'edit-param'+(mask?' mask-action':''));
      edit.setAttribute('aria-label','Змінити '+name);
      cell.append(edit);
    } else if (mask && file!==undefined) {
      cell.append(action('Перегляд',()=>openMask(name,file,true),'edit-param'));
    }
    return row;
  }
  function paint(force=false) {
    const visible=Math.ceil((viewport.clientHeight||600)/height)+1;
    const start=Math.floor(viewport.scrollTop/height);
    const top=Math.min(Math.max(0,names.length-visible-8),Math.max(0,start-7));
    const stop=Math.min(names.length,top+visible+16);
    const bottom=Math.ceil((viewport.scrollTop+viewport.clientHeight-table.tHead.offsetHeight)/height);
    el('param-range').textContent=names.length ? (Math.min(names.length,start+1))+'–'+Math.min(names.length,Math.max(start+1,bottom))+' із '+names.length : '';
    el('param-first').disabled=viewport.scrollTop<1;
    el('param-last').disabled=!names.length || viewport.scrollHeight-viewport.clientHeight-viewport.scrollTop<1;
    if (!force && top===first && stop===end) return;
    first=top; end=stop;
    const focused=document.activeElement;
    const key=focused?.closest('#diff tr')?.dataset.key;
    const label=key && (focused.getAttribute('aria-label') || focused.textContent);
    const fragment=document.createDocumentFragment();
    if (first) fragment.append(spacer(first));
    for (let i=first;i<end;i++) fragment.append(createRow(i));
    if (end<names.length) fragment.append(spacer(names.length-end));
    body.replaceChildren(fragment);
    el('param-last').disabled=!names.length || viewport.scrollHeight-viewport.clientHeight-viewport.scrollTop<1;
    if (key) {
      const row=[...body.rows].find(r=>r.dataset.key===key);
      const button=row && [...row.querySelectorAll('button')].find(b=>(b.getAttribute('aria-label')||b.textContent)===label);
      (button || viewport).focus({preventScroll:true});
    }
  }
  viewport.addEventListener('scroll',()=>{
    if (frameId) return;
    frameId=requestAnimationFrame(()=>{frameId=0;paint();});
  },{passive:true});
  new ResizeObserver(()=>paint()).observe(viewport);
  return {select,update(keys,values,diff,mode) {
    if (picked && !keys.includes(picked)) select('',false);
    if (picked && !el('param-help').hidden && values.get(picked)!==actual?.get(picked)) describeParameter(picked,el('help-body'));
    if (mode!==filter) viewport.scrollTop=0;
    filter=mode; names=keys; actual=values; differences=diff;
    table.setAttribute('aria-rowcount',names.length+1);
    table.classList.toggle('no-file',!reference);
    paint(true);
  }};
})();
