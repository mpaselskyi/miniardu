window.mavInspector=(()=>{
  const entries=new Map(), sources=new Set();
  let selected='', paused=false,signature='',fieldKey='',started=performance.now();
  const getters={float:'Float32',double:'Float64',int64_t:'BigInt64',uint64_t:'BigUint64',
    int32_t:'Int32',uint32_t:'Uint32',int16_t:'Int16',uint16_t:'Uint16',int8_t:'Int8',uint8_t:'Uint8'};
  function field(m,[name,type,offset,length,unit]) {
    if(type==='char') return textAt(m.payload.subarray(offset,offset+(length||1))) || '—';
    const size=Number(getters[type].match(/\d+/)[0])/8;
    let count=length||1;
    if(m.id===385 && name==='payload') count=Math.min(count,m.payload[4]);
    const values=Array.from({length:count},(_,i)=>{
      const n=m.data['get'+getters[type]](offset+i*size,true);
      return typeof n==='number' && !Number.isInteger(n) ? Number(n.toPrecision(7)) : String(n);
    });
    return values.join(', ')+(unit?' '+unit:'');
  }
  function receive(m) {
    if (!mavFields[m.id]) return;
    const source=m.sys+' / '+m.comp;
    const key=source+'#'+m.id;
    const now=performance.now();
    if (!entries.has(key)) {
      if (entries.size>=1024) return;
      entries.set(key,{key,source,name:mavFields[m.id][0],count:0,bins:new Map()});
      if (!sources.has(source)) {
        sources.add(source);
        $('mi-source').add(new Option(source,source));
      }
    }
    const e=entries.get(key);
    e.last=now; e.m=m; e.count++;
    const bin=Math.floor(now/250);
    e.bins.set(bin,(e.bins.get(bin)||0)+1);
    for(const t of e.bins.keys()) if(t<bin-20) e.bins.delete(t);
  }
  function paint() {
    if (page!=='inspector'||paused) return;
    const now=performance.now(), query=$('mi-query').value.trim().toUpperCase(),source=$('mi-source').value;
    const list=[...entries.values()].filter(e=>(!source||source===e.source)&&
      (!query||e.name.includes(query)||String(e.m.id)===query)).sort((a,b)=>a.m.id-b.m.id || a.source.localeCompare(b.source));
    if (!list.some(e=>e.key===selected)) selected=list[0]?.key || '';
    const key=list.map(e=>e.key).join(',');
    const body=$('mi-rows');
    if (signature!==key) {
      signature=key;
      body.replaceChildren();
      for(const e of list) {
        const row=tableRow(body,['',e.source,'','']);
        const button=document.createElement('button');
        button.textContent=e.m.id+' · '+e.name;
        row.cells[0].append(button);
        row.onclick=()=>{selected=e.key;paint();};
      }
    }
    let total=0;
    list.forEach((e,i)=>{
      const row=body.rows[i];
      let count=0;
      for(const [t,n] of e.bins) if(t>Math.floor(now/250)-20) count+=n;
      row.cells[2].textContent=(count/Math.max(1,Math.min(5,(now-started)/1000))).toFixed(1);
      row.cells[3].textContent=e.count;
      total+=e.count;
      row.classList.toggle('stale',now-e.last>5000);
      row.classList.toggle('current',selected===e.key);
      row.querySelector('button').setAttribute('aria-pressed',String(selected===e.key));
    });
    set('mi-count',(link?.online?'Підключено':'Немає HEARTBEAT')+' · Показано '+list.length+' з '+entries.size+' потоків · '+total+' пакетів RX');
    const e=entries.get(selected);
    const fields=$('mi-fields');
    if (!e) {
      fieldKey='';
      set('mi-name',entries.size?'Немає збігів':'Очікую пакети MAVLink');
      set('mi-detail','');
      fields.replaceChildren();
      return;
    }
    const m=e.m;
    set('mi-name',e.name+' · #'+m.id);
    set('mi-detail','SYS / COMP '+e.source+' · MAVLink '+(m.v2?2:1)+' · SEQ '+m.seq+' · '+m.length+' Б · '+((now-e.last)/1000).toFixed(1)+' с тому');
    const schema=mavFields[m.id][2];
    if (fieldKey!==selected) {
      fieldKey=selected;
      fields.replaceChildren();
      for(const [name,type,,len] of schema) tableRow(fields,[name,'',type+(len?'['+len+']':'')]);
      fields.closest('.mi-box').scrollTop=0;
    }
    schema.forEach((def,i)=>{
      const cell=fields.rows[i].cells[1],value=field(m,def);
      if(cell.textContent!==value) cell.textContent=value;
    });
  }
  function pause(value) {
    paused=value;
    $('mi-pause').setAttribute('aria-pressed',String(value));
    set('mi-pause',value?'Продовжити':'Пауза');
    $('mi-query').disabled=$('mi-source').disabled=value;
    $('mi-rows').inert=value;
    paint();
  }
  function clear() {
    started=performance.now();
    entries.clear(); sources.clear();
    selected=fieldKey=signature='';
    $('mi-rows').replaceChildren();
    $('mi-fields').replaceChildren();
    $('mi-source').length=1;
    $('mi-query').value='';
    pause(false);
  }
  $('mi-pause').onclick=()=>pause(!paused);
  $('mi-clear').onclick=clear;
  $('mi-query').oninput=$('mi-source').onchange=paint;
  setInterval(paint,300);
  return {receive,clear,paint};
})();
