window.channelView = (() => {
  const outputs = new Map();
  const limits = new Map();
  let snapshot = null;
  const channels = Array.from({length: 18}, (_, i) => {
    const node = document.createElement('article');
    node.innerHTML = '<strong></strong>CH' + (i + 1) + '<div class="track"></div><div class="rc-roles"></div><small></small>';
    $('rc-grid').append(node);
    return node;
  });

  function rcValue(message, i) {
    if (!message || i >= message.payload[40]) return null;
    const value = message.data.getUint16(4 + 2 * i, true);
    return value && value !== 65535 ? value : null;
  }

  function receive(message, time) {
    if (message.id === 65) {
      channels.forEach((_, index) => {
        const value = rcValue(message, index);
        if (!value) return;
        const [min, max] = limits.get(index) || [value, value];
        limits.set(index, [Math.min(min, value), Math.max(max, value)]);
      });
    }
    if (message.id === 36) {
      const bank = message.payload[20];
      if (bank > 1) return;
      for (let i = 0; i < (message.v2 ? 16 : 8); i++) {
        const offset = 4 + 2 * i + (i >= 8 ? 1 : 0);
        const value = message.data.getUint16(offset, true);
        outputs.set(bank * 16 + i + 1, {time, value});
      }
    }
  }

  const axes = {ROLL:'Крен (Roll)',PITCH:'Тангаж (Pitch)',THROTTLE:'Газ',YAW:'Рискання (Yaw)'};
  const options = {81:'DISARM · роззброєння',153:'ARM / DISARM',154:'ARM / DISARM + AirMode',
    165:'ARM / аварійна зупинка моторів',212:'Підвіс 1 · крен',213:'Підвіс 1 · нахил',214:'Підвіс 1 · поворот',
    215:'Підвіс 2 · крен',216:'Підвіс 2 · нахил',217:'Підвіс 2 · поворот'};
  function roles(n) {
    const result = [];
    const get = key => configured.get(key)?.value;
    for (const [key,text] of Object.entries(axes)) if (get('RCMAP_'+key) === n) result.push(text);
    if (get('FLTMODE_CH') === n) result.push('Перемикач режимів');
    const opt = get('RC'+n+'_OPTION');
    if (opt) result.push(options[opt] || paramLabel('RC5_OPTION',opt) || 'RC'+n+'_OPTION = '+opt);
    for (let i=1;i<=32;i++) {
      const fn = get('SERVO'+i+'_FUNCTION');
      if ((fn === 1 && n === i) || (n <= 16 && (fn === 50+n || fn === 139+n)))
        result.push('→ SERVO'+i+(fn >= 140 ? ' · масштабований' : ' · напряму'));
    }
    return result;
  }

  function telemetry(rc) {
    let valid = 0;
    channels.forEach((node, index) => {
      const value = rcValue(rc, index);
      if (value) valid++;
      const bounds = limits.get(index);
      const assignments = roles(index+1);
      const box = node.children[2];
      const modes = configured.get('FLTMODE_CH')?.value === index+1 ?
        Array.from({length:6},(_,i) => {
          const v = configured.get('FLTMODE'+(i+1))?.value;
          return (i+1) + ' · ' + (v === 3 ? 'Auto' : paramLabel('FLTMODE1',v) || (v ?? '—'));
        }).join('   /   ') : '';
      const empty = paramsComplete ? 'Без призначень' : 'Очікую параметри';
      const key = JSON.stringify([assignments,modes,empty]);
      if (box.dataset.key !== key) {
        box.dataset.key = key;
        box.replaceChildren();
        box.classList.toggle('unassigned',!assignments.length);
        if (!assignments.length) box.textContent = empty;
        for (const text of assignments) {
          const tag = document.createElement('span');
          tag.textContent = text;
          tag.className = text.startsWith('→') ? 'output' : text.includes('ARM') ? 'arm' : '';
          box.append(tag);
        }
        if (modes) {
          const line = document.createElement('div');
          line.textContent = modes;
          box.append(line);
        }
      }
      node.firstChild.textContent = value ? value + ' мкс' : '—';
      node.children[1].style.setProperty('--position', Math.max(0, Math.min(100, (value - 1000) / 10)) + '%');
      node.lastChild.textContent = bounds ? 'Мін. ' + bounds[0] + '   ·   Макс. ' + bounds[1] : 'Без вимірів';
    });
    set('rc-state', valid ? valid + ' з даними' : 'Немає свіжих каналів');
    $('rc-state').dataset.state = valid ? 'ok' : '';
    const rssi = rc?.payload[41];
    set('rc-info', rc ? (rc.raw ? 'RC_CHANNELS_RAW' : 'RC_CHANNELS') + ' · RSSI ' + (rssi === 255 ? 'невідомий' : rssi + '/254') +
      ' · Останній пакет ' + Math.round(performance.now() - live.get(65).time) + ' мс тому'
      : 'Очікую RC_CHANNELS від борта');
  }

  function label(code) {
    if (code === 0) return 'Вимкнено';
    if (code === 1) return 'RC відповідного каналу';
    if (code >= 51 && code <= 66) return 'RC ' + (code - 50);
    if (code >= 140 && code <= 155) return 'RC ' + (code - 139) + ' · масштабований';
    if (code >= 33 && code <= 40) return 'Мотор ' + (code - 32);
    if (code >= 82 && code <= 85) return 'Мотор ' + (code - 73);
    return paramLabel('SERVO1_FUNCTION',code) || 'Невідома функція';
  }


  const keys = ['FUNCTION', 'MIN', 'TRIM', 'MAX', 'REVERSED'];
  const rows = new Map();

  // Outputs AP_ServoRelayEvents::do_set_servo accepts: none, RC passthrough and gripper.
  const free = fn => fn === 0 || fn === 1 || fn === 28 || (fn >= 51 && fn <= 66) || (fn >= 140 && fn <= 155);
  function testRange(number) {
    const [fn,min,trim,max] = keys.map(key => configured.get('SERVO'+number+'_'+key)?.value);
    if (!free(fn) || !(min >= 500 && min < max && trim >= min && trim <= max && max <= 2500)) return null;
    // Scaled passthrough takes 1000–2000 and applies the limits on the board.
    return fn >= 140 ? [1000,1500,2000] : [min,trim,max];
  }
  function testBlock(number) {
    if (!link?.online) return 'Підключи борт.';
    if (link.board.payload[6] & 128) return 'Борт озброєний.';
    if (performance.now() < motorUntil) return 'Триває тест мотора.';
    if (!testRange(number)) return 'Перевір межі PWM.';
    return '';
  }
  function createTest(number,cell) {
    const box = document.createElement('div');
    box.className = 'servo-test';
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.setAttribute('aria-label','Положення SERVO'+number);
    const value = document.createElement('output');
    const note = document.createElement('small');
    note.setAttribute('role','status');
    const buttons = ['Мін','Центр','Макс'].map((title,index) => {
      const button = document.createElement('button');
      button.textContent = title;
      button.dataset.position = index;
      button.onclick = () => move(testRange(number)?.[index]);
      return button;
    });
    box.append(...buttons,slider,value);
    cell.append(box,note);
    let wanted = null, sending = false, scale = '';
    // Only the latest position matters, so skip the ones passed while waiting for an answer.
    function move(position) {
      if (position === undefined || testBlock(number)) return;
      slider.value = position;
      const mapped = configured.get('SERVO'+number+'_FUNCTION').value >= 140;
      value.textContent = mapped ? Math.round((position-1500)/5)+'%' : position;
      wanted = position;
      if (!sending && !operation) void send();
    }
    async function send() {
      const board = link;
      sending = true;
      await run('servo-position',async () => {
        try {
          while (wanted !== null) {
            if (board !== link || testBlock(number)) throw new Error('Тест перервано.');
            const position = wanted;
            wanted = null;
            const ack = await board.cmd(183,[number,position]);
            if (ack.payload[2] !== 0) throw new Error('Борт відмовив · MAV_RESULT '+ack.payload[2]);
            note.textContent = '';
          }
        } catch (error) { note.textContent = error.message; }
        finally { wanted = null; }
      },'servo-state');
      sending = false;
    }
    slider.oninput = () => move(slider.valueAsNumber);
    return {update(edited,busy) {
      const fn = configured.get('SERVO'+number+'_FUNCTION').value;
      const usable = free(fn);
      box.hidden = !usable;
      if (!usable) {
        const motor = label(fn).startsWith('Мотор');
        note.textContent = motor ? 'Мотор · тест у вкладці «Мотори»' : 'Виходом керує борт';
        return;
      }
      const range = testRange(number);
      if (range && scale !== range.join()) {
        scale = range.join();
        [slider.min,,slider.max] = range;
        slider.value = range[1];
        value.textContent = '—';
        note.textContent = '';
      }
      const reason = edited ? 'Спочатку запиши зміни.' : testBlock(number);
      const locked = Boolean(reason) || (busy && !sending);
      for (const control of [...buttons,slider]) control.disabled = locked;
      box.title = reason;
    }};
  }

  function createRow(number) {
    const id = 'SERVO' + number;
    const row = tableRow($('outputs'), [id, '', '—', '', '', '', '', '', '']);
    const fields = [];
    const save = document.createElement('button');
    save.textContent = 'Записати';
    const undo = document.createElement('button');
    undo.textContent = '↶';
    undo.title = 'Скинути зміни ' + id;
    save.className = 'primary';
    row.cells[8].append(undo, save);
    const test = createTest(number,row.cells[7]);
    for (const [i,text] of ['','','','Мін','Центр','Макс','Реверс'].entries()) {
      if (text) row.cells[i].dataset.title = text;
    }
    for (const [index,key] of keys.entries()) {
      const name = id + '_' + key;
      const param = configured.get(name);
      const cell = row.cells[[1,3,4,5,6][index]];
      if (!param) { cell.textContent = '—'; continue; }
      const input = document.createElement(index === 0 ? 'select' : 'input');
      input.setAttribute('aria-label', name);
      if (index === 0) {
        const codes = new Set([param.value,...Object.keys(paramInfo('SERVO1_FUNCTION').values).map(Number)]);
        for (const base of [50,139]) {
          for (let i=1; i<=16; i++) codes.add(base+i);
        }
        for (const code of [...codes].sort((a,b) => a-b)) input.add(new Option(code + ' · ' + label(code),code));
        input.title = input.selectedOptions[0]?.text || '';
      } else if (key === 'REVERSED') input.type = 'checkbox';
      else {
        input.type = 'number';
        input.min = 500;
        input.max = 2500;
      }
      const old = document.createElement('small');
      cell.append(input,old);
      const value = () => index === 0 ? +input.value : index === 4 ? +input.checked : input.valueAsNumber;
      fields.push({key,name,input,old,value});
      input.oninput = update;
      if (index === 0) input.onchange = () => {
        const code = +input.value;
        if (code < 33 || code > 36 || code === param.value) return;
        if (!servoFunctions().some(p => p.value === code)) return;
        input.value = param.value;
        update();
        void swapOutput(code - 32, name, 'servo-state');
      };
    }

    function reset() {
      for (const {name,key,input} of fields) {
        const param = configured.get(name);
        if (key === 'REVERSED') input.checked = Boolean(param.value);
        else input.value = param.value;
      }
      update();
    }

    function changes() {
      return fields.filter(field => field.value() !== configured.get(field.name).value);
    }

    function update() {
      const edits = changes();
      const busy = Boolean(operation || opening);
      for (const field of fields) {
        const current = configured.get(field.name).value;
        const display = field.key === 'FUNCTION' ? label(current) :
          field.key === 'REVERSED' ? (current ? 'Так' : 'Ні') : current;
        field.input.disabled = busy;
        if (field.key === 'FUNCTION') {
          field.input.title = field.input.selectedOptions[0]?.text || '';
        }
        field.old.hidden = !edits.includes(field);
        field.old.textContent = 'Було · ' + display;
      }
      row.classList.toggle('selected', Boolean(edits.length));
      test.update(edits.length > 0,busy);
      undo.disabled = busy || !edits.length;
      save.disabled = undo.disabled || !link?.online || Boolean(link.board.payload[6] & 128);
    }

    undo.onclick = reset;
    save.onclick = () => run('assign', async () => {
      const edits = changes();
      const board = link;
      const assignment = edits.find(f => f.key === 'FUNCTION');
      if (assignment && assignment.value() >= 33 && assignment.value() <= 36 &&
          (!paramsComplete || uncertainMap === configured || servoFunctions().some(p => p.value === assignment.value())))
        throw new Error('Зчитай параметри та вибери мотор повторно.');
      const limits = fields.filter(f => ['MIN','TRIM','MAX'].includes(f.key));
      const [min,trim,max] = limits.map(f => f.value());
      if (limits.some(f => edits.includes(f)) &&
          (limits.length !== 3 || limits.some(f => !f.input.validity.valid || !Number.isInteger(f.value())) ||
           !(min < max && min <= trim && trim <= max))) {
        throw new Error('Вкажи 500–2500 мкс. Мінімум має бути меншим за максимум, центр — у цих межах.');
      }
      const pending = edits.map(f => ({param:configured.get(f.name),value:f.value(),key:f.key}));
      function order({key,param,value}) {
        if (key === 'MIN') return value < param.value ? 0 : 2;
        if (key === 'MAX') return value > param.value ? 0 : 2;
        return key === 'FUNCTION' ? 3 : 1;
      }
      pending.sort((a,b) => order(a)-order(b));
      const lines = pending.map(({param,value}) => param.name + ' · ' + param.value + ' → ' + value);
      if (!confirm('Записати зміни на борт?\n' + lines.join('\n'))) return;
      let confirmed = 0;
      try {
        for (const {param,value} of pending) {
          if (!board?.online || board !== link || (board.board.payload[6] & 128))
            throw new Error('Потрібен підключений роззброєний борт.');
          param.value = await board.setParam(param,value);
          if (param.value !== value) throw new Error(param.name + ' · борт повернув ' + param.value);
          confirmed++;
        }
        set('servo-state', id + ' · запис підтверджено');
      } catch (error) {
        throw new Error(error.message + ' Підтверджено ' + confirmed + ' із ' + pending.length + '. Зчитай борт повторно.');
      } finally {
        drawParams();
      }
    }, 'servo-state');
    reset();
    rows.set(number,{row,update,fields});
  }

  function render() {
    if (page === 'telemetry') telemetry(link?.online ? fresh(live.get(65)) : null);
    if (page !== 'servos') return;
    if (snapshot !== configured) {

      rows.clear();
      $('outputs').replaceChildren();
      snapshot = configured;
    }
    for (let n=1; n<=32; n++) {
      if (rows.has(n) || !configured.has('SERVO'+n+'_FUNCTION')) continue;
      if (loadingParams && !keys.every(key => configured.has('SERVO'+n+'_'+key))) continue;
      createRow(n);
      const after = [...rows.keys()].filter(k => k > n).sort((a,b) => a-b)[0];
      if (after) $('outputs').insertBefore(rows.get(n).row,rows.get(after).row);
    }

    $('servo-read').disabled = !link?.online || Boolean(operation || opening || loadingParams);
    $('first-four').disabled = !link?.online || Boolean(operation || opening || link.board.payload[6] & 128) ||
      ![1,2,3,4].every(n => rows.has(n));
    for (const [number,item] of rows) {
      const entry = outputs.get(number);
      item.row.cells[2].textContent = link?.online && entry && performance.now()-entry.time < 3000 &&
        entry.value && entry.value !== 65535 ? entry.value : '—';
      const fn = configured.get('SERVO'+number+'_FUNCTION')?.value;
      item.row.dataset.kind = !fn ? 'off' : fn >= 33 && fn <= 40 ? 'motor' : 'servo';
      const min = configured.get('SERVO'+number+'_MIN')?.value;
      const max = configured.get('SERVO'+number+'_MAX')?.value;
      const pwm = Number(item.row.cells[2].textContent);
      const percent = max > min && pwm ? Math.min(100,Math.max(0,100*(pwm-min)/(max-min))) : 0;
      item.row.style.setProperty('--pwm',percent+'%');
      item.update();
    }
  }

  $('reset-extremes').onclick = () => { limits.clear(); render(); };
  $('servo-read').onclick = readParams;
  $('first-four').onclick = () => run('motor-map', async () => {
    const board = link;
    const updates = [1,2,3,4].map(n => ({
      param: configured.get('SERVO' + n + '_FUNCTION'), value:32+n
    })).filter(item => item.param.value !== item.value);
    if (!updates.length) return set('servo-state','Motor 1–4 уже призначено.');
    if (!paramsComplete || uncertainMap === configured || performance.now() < motorUntil)
      throw new Error('Дочекайся завершення тесту та зчитування параметрів.');
    if (servoFunctions().some(p => p.value >= 33 && p.value <= 36 && !/^SERVO[1-4]_/.test(p.name)))
      throw new Error('Мотор уже призначено іншому виходу. Поміняй виходи у вкладці «Мотори».');
    const lines = updates.map(({param,value}) => param.name + ' · ' + label(param.value) + ' → ' + label(value));
    if (!confirm('Записати призначення виходів?\n' + lines.join('\n'))) return;
    let count = 0;
    try {
      const release = updates.filter(({param}) => param.value >= 33 && param.value <= 36)
        .map(({param}) => ({param,value:0}));
      for (const {param,value} of [...release,...updates]) {
        if (!board?.online || board !== link || board.board.payload[6] & 128) throw new Error('Перевір зв’язок та ARM.');
        param.value = await board.setParam(param,value);
        if (param.value !== value) throw new Error(param.name + ' · борт повернув ' + param.value);
        if (value) count++;
      }
      set('servo-state','SERVO1–4 · Motor 1–4 підтверджено.');
    } catch (error) {
      uncertainMap = configured;
      throw new Error(error.message + ' Підтверджено ' + count + ' із ' + updates.length + '. Зчитай повторно.');
    } finally {
      snapshot = null;
      drawParams();
    }
  }, 'servo-state');

  function clear() {
    limits.clear();
    outputs.clear();
    rows.clear();
    snapshot = null;
    $('outputs').replaceChildren();
    set('servo-state','Підключи борт для зчитування виходів.');
  }
  setInterval(() => {
    if (page === 'servos' || page === 'telemetry') render();
  }, 150);
  function syncFunctions(names) {
    for (const {fields} of rows.values()) {
      const fn = fields.find(f => f.key === 'FUNCTION');
      if (fn && names.includes(fn.name) && configured.has(fn.name)) fn.input.value = configured.get(fn.name).value;
    }
  }
  return {receive,render,clear,syncFunctions,roles};
})();
