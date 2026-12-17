window.guideView=(()=>{
  const seen=new Map(), rail=$('g-steps');
  let current='link', board, signature='', steps=[], backup=null;
  const fmt=v=>numeric.format(v);
  const read=id=>link?.online?fresh(live.get(id)):null;
  const names={0:'Лідар',1:'Ультразвук',2:'Інфрачервоний',3:'Радар',4:'Далекомір'};
  function build() {
    const items=window.diagnosticSnapshot();
    const plan=[];
    function step(key,title,note,rows,more) {
      const state=rows.some(r=>r.state==='warn')?'warn':rows.every(r=>r.state==='ok')?'ok':'none';
      plan.push({key,title,note,rows,state,more});
    }
    function metric(title,value,desc='',state='ok') {return {title,value,desc,state};}
    step('link','Підключення','Вибери USB або UDP у верхній панелі. Звір номер системи й дочекайся завершення зчитування параметрів.',[
      items[0],metric('Параметри',configured.size,paramsComplete?'Список зчитано':loadingParams?'Зчитування триває':'Немає повного списку',paramsComplete?'ok':'none')],'params');
    const status=read(1);
    const power=[items[2]];
    if (status) power.push(metric('Навантаження CPU',fmt(status.data.getUint16(12,true)/10)+' %','SYS_STATUS'));
    for (const [id,item] of batteries) {
      const msg=link?.online && fresh(item);
      if(!msg)continue;
      const temp=msg.data.getInt16(8,true), used=msg.data.getInt32(0,true);
      power.push(metric('Батарея '+(id+1),used>=0?used+' мА·год':'—',temp===32767?'Температура невідома':fmt(temp/100)+' °C',used>=0?'ok':'none'));
    }
    step('power','Живлення','Звір напругу з окремим вимірювачем. Відсутність струму в телеметрії може означати, що монітор передає лише напругу.',power,'diagnostics');
    const imu=items.slice(4,8);
    const att=read(30);
    if(att) for(const [i,name] of ['Крен','Тангаж','Курс'].entries()) {
      const deg=att.data.getFloat32(4+i*4,true)*180/Math.PI;
      if(Number.isFinite(deg)) imu.push(metric(name,fmt(i===2?(deg+360)%360:deg)+'°','ATTITUDE'));
    }
    step('imu','Орієнтація й датчики','На нерухомому стенді звір покази з фактичним положенням плати. Окремо переглянь повідомлення про помилки датчиків.',imu,'telemetry');
    const sensors=[];
    for (const [id,item] of ranging) {
      const m=item.message, age=performance.now()-item.time;
      const active=link?.online && age<3500;
      const legacy=m.id===173;
      const type=legacy?'Далекомір':names[m.payload[10]]||'Далекомір';
      const cm=legacy?m.data.getFloat32(0,true)*100:m.data.getUint16(8,true);
      const low=m.data.getUint16(4,true), high=m.data.getUint16(6,true), q=m.payload[38];
      const valid=Number.isFinite(cm)&&cm>0&&(legacy||cm>=low&&cm<=high&&q!==1);
      const stamp=fmt(age/1000)+' с тому';
      const measures=[metric('Відстань',active&&Number.isFinite(cm)?fmt(cm/100)+' м':'—',
        !active?'Дані застаріли · '+stamp:!valid?(q===1?'Недійсний сигнал':'Поза межами вимірювання'):fmt(cm)+' см · '+stamp,!active?'none':valid?'ok':'warn')];
      if (!legacy) {
        const orientation=m.payload[12];
        const side=({0:'Вперед',2:'Праворуч',4:'Назад',6:'Ліворуч',24:'Вгору',25:'Вниз'})[orientation];
        measures.push(metric('Межі',fmt(low/100)+' – '+fmt(high/100)+' м','За даними датчика'),
          metric('Якість сигналу',active&&q>1&&q<=100?q+' %':'—',!active?'Немає свіжих даних':q===1?'Недійсний сигнал':q>1&&q<=100?'DISTANCE_SENSOR':'Не передано',active&&q===1?'warn':active&&q>1&&q<=100?'ok':'none'),
          metric('Напрямок',side||'Код '+orientation,'ID '+id+' · орієнтація '+orientation));
      } else measures.push(metric('Напруга',active?fmt(m.data.getFloat32(4,true))+' В':'—','RANGEFINDER',active?'ok':'none'));
      sensors.push({key:'range'+id,title:type+(legacy?'':' №'+id),measures});
    }
    const enabled=[...configured.values()].filter(p=>/^RNGFND[0-9A-Z]?_TYPE$/.test(p.name)&&p.value>0);
    if (!sensors.length && (enabled.length || status?.data.getUint32(0,true)&256)) {
      const rows=enabled.map(p=>metric(p.name,describedValue(p.name,p.value),'У конфігурації','none'));
      rows.unshift(metric('Відстань','—','Очікую DISTANCE_SENSOR або RANGEFINDER','none'));
      sensors.push({key:'range-wait',title:'Далекомір',measures:rows});
    }
    for(const s of sensors) step(s.key,s.title,'Постав плоску мішень на відомій відстані в межах датчика. Зміни відстань і звір обидва покази з рулеткою.',s.measures,'inspector');
    if(live.has(100)||configured.get('FLOW_TYPE')?.value>0||status?.data.getUint32(0,true)&64) {
      const f=read(100);
      const rows=[items[9]];
      if(f) {
        const dist=f.data.getFloat32(16,true);
        rows.push(metric('Якість',f.payload[25]+' / 255','OPTICAL_FLOW',f.payload[25]?'ok':'warn'),
          metric('Потік X / Y',f.data.getInt16(20,true)+' / '+f.data.getInt16(22,true),'Сирі значення'),
          metric('До поверхні',dist>=0?fmt(dist)+' м':'—','Оцінка датчика',dist>=0?'ok':'none'));
      } else rows.push(metric('Потік X / Y','—','Немає свіжих OPTICAL_FLOW','none'));
      step('flow','Оптичний потік','Звір зміну X та Y за руху текстурованої поверхні перед датчиком. Перевір якість сигналу.',rows,'inspector');
    }
    const gps=read(24);
    if(live.has(24)||configured.get('GPS1_TYPE')?.value>0||status?.data.getUint32(0,true)&32) {
      const rows=[items[8]];
      if(gps) {
        const hdop=gps.data.getUint16(20,true);
        rows.push(metric('HDOP',hdop===65535?'—':fmt(hdop/100),'Горизонтальна точність геометрії',hdop===65535?'none':'ok'));
      }
      step('gps','GPS','Переглянь тип фіксації, кількість супутників і HDOP. У приміщенні сигнал може бути відсутнім.',rows,'diagnostics');
    }
    const rc=read(65), channels=[items[3]];
    if(rc)for(let i=0;i<Math.min(18,rc.payload[40]);i++) {
      const v=rc.data.getUint16(4+2*i,true);
      if(v&&v!==65535) channels.push(metric('CH'+(i+1),v+' мкс',window.channelView.roles(i+1).join(' · ')));
    }
    step('rc','Пульт і канали','Звір канали та їхні призначення з налаштуваннями пульта. Мінімальні й максимальні значення є у вкладці «Канали RC».',channels,'telemetry');
    step('checks','Стан PreArm','Переглянь останні повідомлення контролера. Якщо причини блокування немає, відкрий огляд і повтори перевірку PreArm.',[items[1]],'overview');
    return plan;
  }
  function clear() {seen.clear();current='link';signature='';backup=null;}
  function go(key) {current=key; signature='';render();}
  function navigate(name) {document.querySelector('nav [data-page="'+name+'"]').click();}
  function addButton(title,action,disabled=false) {
    const b=document.createElement('button');b.textContent=title;b.onclick=action;b.disabled=disabled;$('g-actions').append(b);
  }
  function render() {
    if (board!==link) {board=link;clear();}
    if (page!=='guide') return;
    steps=build();
    if (current==='range-wait'&&!steps.some(s=>s.key===current)) current=steps.find(s=>s.key.startsWith('range'))?.key||'imu';
    const done=steps.filter(s=>seen.get(s.key)==='read').length;
    const rows=steps.map(s=>({title:s.title,value:seen.get(s.key)==='read'?'Переглянуто':seen.has(s.key)?'Пропущено':'Не переглянуто',
      state:s.state,desc:s.state==='warn'?'Є попередження':s.state==='ok'?'Є дані':'Бракує даних'}));
    steps.push({key:'end',title:'Підсумок',rows,state:rows.some(r=>r.state==='warn')?'warn':'none',note:'Позначки показують, які кроки ти переглянув. Звіт містить останні покази та попередження. Це не підтвердження готовності до польоту.'});
    if(!steps.some(s=>s.key===current)) current='link';
    const i=steps.findIndex(s=>s.key===current),s=steps[i],last=i===steps.length-1;
    const key=JSON.stringify([current,steps.map(x=>[x.key,x.title,x.state,seen.get(x.key)]),paramsComplete,$('transport').value,!!operation,!!link,!!link?.online,opening,backup===configured]);
    if(signature!==key) {
      signature=key;rail.replaceChildren();
      steps.forEach((x,j)=>{
        const btn=document.createElement('button');
        btn.dataset.stage=x.key; btn.setAttribute('aria-current',j===i?'step':'false');
        const badge=document.createElement('b');
        badge.textContent=seen.get(x.key)==='read'?'✓':seen.has(x.key)?'–':String(j+1).padStart(2,'0');
        btn.append(badge,x.title);
        if(x.state==='warn')btn.append(' ⚠');
        btn.onclick=()=>go(x.key);
        rail.append(btn);
      });
      const active=rail.querySelector('[aria-current="step"]');
      if(active && rail.scrollWidth>rail.clientWidth) rail.scrollLeft=active.offsetLeft-rail.firstElementChild.offsetLeft;
      $('g-actions').replaceChildren();
      if(current==='link') {
        if(!link)addButton('Підключити '+$('transport').value,()=>$('connect').click(),$('connect').disabled);
        else addButton(backup===configured?'Копію запитано ✓':'Зберегти копію .param',()=>{$('save-params').click();backup=configured;render();},!paramsComplete||!!operation);
      }
      if(s.more)addButton('Відкрити «'+document.querySelector('nav [data-page="'+s.more+'"]').textContent+'» ↗',()=>navigate(s.more));
      $('g-back').disabled=!i;
      $('g-skip').hidden=last;
      set('g-next',last?'Зберегти звіт ↓':'Переглянуто →');
      set('g-title',s.title);set('g-note',s.note);
    }
    $('g-next').disabled=last?!link?.board:!link?.online;
    set('g-number','КРОК '+(i+1)+' / '+steps.length);
    set('g-state',s.state==='warn'?'Є попередження':s.state==='ok'?'Є дані':last?'Огляд перевірок':'Дані неповні');
    $('g-state').dataset.state=s.state;
    $('g-progress').max=steps.length-1;$('g-progress').value=done;
    set('g-count','Переглянуто '+done+' із '+(steps.length-1));
    const grid=$('g-values');
    while(grid.children.length>s.rows.length) grid.lastChild.remove();
    s.rows.forEach((row,n)=>{
      let card=grid.children[n];
      if(!card){card=document.createElement('div');card.innerHTML='<small></small><strong></strong><p></p>';grid.append(card);}
      card.dataset.state=row.state;
      [row.title,row.value,row.desc].forEach((v,k)=>{if(card.children[k].textContent!==String(v))card.children[k].textContent=v;});
    });
  }
  $('g-start').onclick=()=>navigate('guide');
  $('g-reset').onclick=()=>{clear();render();};
  $('g-back').onclick=()=>go(steps[steps.findIndex(s=>s.key===current)-1].key);
  function advance(mark) {
    if(current==='end') { window.renderDiagnostics(); return $('diag-export').click(); }
    seen.set(current,mark);
    go(steps[steps.findIndex(s=>s.key===current)+1].key);
  }
  $('g-next').onclick=()=>advance('read');
  $('g-skip').onclick=()=>advance('skip');
  setInterval(()=>{if(page==='guide') render();},300);
  return {render,report:()=>build().flatMap(s=>[s.title+' · '+(seen.get(s.key)==='read'?'Переглянуто':seen.has(s.key)?'Пропущено':'Не переглянуто'),...s.rows.map(r=>'  '+r.title+' · '+r.value+' · '+r.desc)])};
})();
