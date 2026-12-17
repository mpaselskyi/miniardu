(() => {
  const compact = $('compact');
  function density(enabled) {
    document.documentElement.classList.toggle('compact',enabled);
    compact.setAttribute('aria-pressed',String(enabled));
    compact.textContent = enabled ? '✓ Компактно' : 'Компактно';
  }
  density(document.documentElement.classList.contains('compact'));
  compact.onclick = () => {
    const enable = compact.getAttribute('aria-pressed') !== 'true';
    density(enable);
    if (enable) showTheme(true);
    try {
      localStorage.setItem('miniardu.compact',String(enable));
      if (enable) localStorage.setItem('miniardu.theme','dark');
    } catch {}
  };

  const titles = ['MAVLink','PreArm','Живлення','Пульт RC','Гіроскоп','Акселерометр','Компас','Барометр','GPS','Оптичний потік','Далекомір','Телеметрія ESC'];
  const states = {ok:'Є дані',warn:'Увага',off:'Вимкнено',none:'Немає даних'};
  const cards = titles.map(title => {
    const card = document.createElement('article');
    card.innerHTML = '<header><h3></h3><span></span></header><strong></strong><p></p>';
    card.querySelector('h3').textContent = title;
    $('diag-cards').append(card);
    return card;
  });
  function snapshot() {
    const online = Boolean(link?.online);
    const packet = id => online ? fresh(live.get(id)) : undefined;
    const sys = packet(1)?.data;
    const result = [];
    function add(state,value,desc) {
      result.push({title:titles[result.length],state,value,desc});
    }
    function missing(source) {
      add('none','—', online ? 'Немає свіжих даних '+source : 'Немає зв’язку з бортом');
    }
    if (online) add('ok','SYS '+link.board.sys+' · '+$('transport').value,
      'MAVLink '+(link.board.v2 ? '2' : '1')+' · HEARTBEAT '+Math.round(performance.now()-link.heartbeat)+' мс тому');
    else if (link?.board) add('warn','Зв’язок втрачено','HEARTBEAT перестав надходити.');
    else add('none','Очікування','Підключи контролер через USB або UDP.');
    if (!online) missing('SYS_STATUS');
    else if (!$('blocks').hidden) add('warn','Є блокування',$('blocks').textContent);
    else if (link.board.payload[6] & 128) add('none','ARMED','Борт уже озброєний. Стан PreArm не оцінюється.');
    else if (sys && $('precheck').dataset.state === 'ok') add('ok','Пройдено','Контролер підтвердив перевірку PreArm.');
    else add('none','Не підтверджено','Немає результату PreArm від контролера.');
    if (!sys) missing('SYS_STATUS');
    else add($('battery').dataset.state || 'none',$('battery').textContent,$('battery-detail').textContent);
    const rc = packet(65);
    if (rc) {
      let count = 0;
      for (let i=0;i<Math.min(rc.payload[40],18);i++) {
        const v = rc.data.getUint16(4+i*2,true);
        if (v && v !== 65535) count++;
      }
      add(count ? 'ok':'none',count+' каналів',count ? (rc.payload[41] === 255 ? 'RSSI не передано' : 'RSSI '+rc.payload[41]+'/254') : 'Кадр RC без значень каналів.');
    } else missing('RC_CHANNELS');
    function sensor(bit,measurement,problem) {
      if (!sys) return missing('SYS_STATUS');
      if (!(sys.getUint32(0,true)&bit)) return add('none','Не заявлено','Борт не позначив датчик як наявний.');
      if (!(sys.getUint32(4,true)&bit)) return add('off','Неактивний','Датчик є, але контролер його не використовує.');
      if (!(sys.getUint32(8,true)&bit)) return add('warn','Помилка',problem);
      add('ok','Справний',measurement || 'Борт підтверджує справність.');
    }
    sensor(1,$('gyro-detail').textContent,'Борт повідомляє про збій вимірювання кутової швидкості.');
    sensor(2,$('accel-detail').textContent,'Борт не підтвердив справність датчика прискорення.');
    sensor(4,'','Контролер позначив дані магнітометра як несправні.');
    sensor(8,'','Контролер повідомляє про помилку датчика тиску.');
    const gps = packet(24);
    if (!gps) missing('GPS_RAW_INT');
    else {
      const fix = gps.payload[28];
      add(fix >= 3 ? 'ok':'warn',$('gps').textContent,[$('gps-detail').textContent,
        fix === 0 ? 'Приймач не виявлено.' : fix < 3 ? 'Немає тривимірної позиції.' : ''].filter(Boolean).join(' · '));
    }
    sensor(64,'','Борт повідомляє про помилку датчика оптичного потоку.');
    const ranges = online ? [...ranging.values()].map(v=>fresh(v)).filter(Boolean) : [];
    if (!ranges.length) missing('дистанції');
    else {
      const distances = ranges.map(m => {
        if (m.id===173) return m.data.getFloat32(0,true);
        const cm=m.data.getUint16(8,true);
        return cm>=m.data.getUint16(4,true) && cm<=m.data.getUint16(6,true) && m.payload[38]!==1 ? cm/100 : NaN;
      }).filter(v=>Number.isFinite(v) && v>0);
      add(distances.length===ranges.length?'ok':'warn',distances.map(v=>numeric.format(v)+' м').join(' · ') || 'Поза діапазоном',
        distances.length===ranges.length?'Надходять виміри.':'Є виміри без достовірної дистанції.');
    }
    const devices = online ? [...esc.values()].filter(e=>performance.now()-e.time<3500) : [];
    if (!devices.length) missing('ESC');
    else add('ok',devices.length+' ESC','Є телеметрія від ESC № '+devices.map(e=>e.values[0]).join(', '));
    return result;
  }
  function summary(items) {
    const count = state => items.filter(i=>i.state===state).length;
    return 'Є дані '+count('ok')+' · Увага '+count('warn')+' · Без даних '+count('none')+' · Вимкнено '+count('off');
  }
  function paint() {
    const items = snapshot();
    set('diag-total',summary(items));
    items.forEach(({state,value,desc},i)=>{
      const card = cards[i];
      card.dataset.state=state;
      card.querySelector('span').textContent=states[state];
      card.querySelector('strong').textContent=value;
      card.querySelector('p').textContent=desc;
    });
    const warnings = log.filter(e=>e.severity<=4);
    const events = $('diag-events');
    events.replaceChildren();
    for (const e of warnings.slice(0,5)) {
      const row = document.createElement('div');
      row.textContent=e.stamp+' · '+e.text;
      events.append(row);
    }
    if (!warnings.length) events.textContent='У журналі немає попереджень.';
    $('diag-export').disabled=!link?.board;
    return items;
  }
  $('diag-export').onclick = () => {
    render();
    const items = paint();
    const date = new Date();
    const lines = ['MiniArdu · Діагностика',date.toLocaleString('uk-UA')+' · '+Intl.DateTimeFormat().resolvedOptions().timeZone,
      $('link').textContent+' · '+$('transport').value,summary(items),'',
      ...items.map(i=>i.title+' | '+states[i.state]+' | '+i.value+' | '+i.desc),
      '',...(page==='guide' ? window.guideView.report() : []),
      '','Журнал поточного сеансу · останні '+log.length+' повідомлень',
      ...log.map(e=>e.stamp+' · MAV_SEVERITY '+e.severity+' · '+e.text),
      '','Звіт відображає отриману телеметрію. Відсутність даних не підтверджує несправність.'];
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob(['\uFEFF'+lines.join('\r\n')],{type:'text/plain;charset=utf-8'}));
    a.download='MiniArdu-SYS'+link.board.sys+'-'+date.toISOString().replace(/[:.]/g,'-')+'.txt';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  };
  window.diagnosticSnapshot = snapshot;
  window.renderDiagnostics = paint;
})();
