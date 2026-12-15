window.quickView = (() => {
  const modes = ['Stabilize','Acro','AltHold','Auto','Guided','Loiter','RTL','Circle',
    null,'Land',null,'Drift',null,'Sport','Flip','AutoTune','PosHold','Brake','Throw',
    'Avoid ADSB','Guided NoGPS','SmartRTL','FlowHold','Follow','ZigZag','SystemID',
    'AutoRotate','Auto RTL','Turtle'];
  const list = $('mode-list');
  list.add(new Option('Режими ArduCopter',''));
  modes.forEach((name,index) => {
    if (name && index !== 27) list.add(new Option(name,index));
  });
  const channel = $('mode-channel');
  let source;
  const controls = new Map();
  function loadModes() {
    source = configured;
    controls.clear();
    $('mode-rows').replaceChildren();
    channel.replaceChildren();
    const selected = configured.get('FLTMODE_CH');
    if (!selected || (loadingParams && ![1,2,3,4,5,6].every(i => configured.has('FLTMODE'+i)))) {
      set('mode-status','Очікую параметри FLTMODE_CH і FLTMODE1–6.');
      return;
    }
    channel.add(new Option('Вимкнено','0'));
    for (let i=5;i<=15;i++) channel.add(new Option('CH'+i,i));
    if (![...channel.options].some(option => +option.value === selected.value))
      channel.add(new Option('CH'+selected.value,selected.value));
    channel.value = selected.value;
    controls.set(selected,channel);
    set('mode-status','На борту · ' + channel.selectedOptions[0].text);
    for (let i=1;i<=6;i++) {
      const param = configured.get('FLTMODE'+i);
      if (!param) continue;
      const row = tableRow($('mode-rows'),[i,modes[param.value] ?? param.value,'']);
      const input = document.createElement('select');
      input.setAttribute('aria-label',param.name);
      modes.forEach((name,index) => { if (name) input.add(new Option(name,index)); });
      if (!modes[param.value]) input.add(new Option(String(param.value),param.value));
      input.value = param.value;
      row.cells[2].append(input);
      controls.set(param,input);
    }
  }
  function changedModes() {
    return [...controls].filter(([param,control]) => +control.value !== param.value);
  }
  function updateModes(copter,busy,isArmed) {
    if (page !== 'modes') return;
    const ready = ['FLTMODE_CH','FLTMODE1','FLTMODE2','FLTMODE3','FLTMODE4','FLTMODE5','FLTMODE6']
      .every(key => configured.has(key));
    if (source !== configured || (!controls.size && (ready || !loadingParams))) loadModes();
    channel.disabled = busy || !controls.size;
    for (const [param,control] of controls) {
      control.disabled = busy;
      control.classList.toggle('changed',+control.value !== param.value);
    }
    $('mode-reset').disabled = busy || !changedModes().length;
    $('mode-save').disabled = !copter || isArmed || $('mode-reset').disabled;
    const rc = copter && fresh(live.get(65));
    const ch = +channel.value;
    const pwm = rc && ch > 0 && ch <= Math.min(18,rc.payload[40]) ? rc.data.getUint16(2+ch*2,true) : 0;
    set('mode-pwm',ch ? 'CH'+ch+' · '+(pwm && pwm !== 65535 ? pwm+' мкс' : '—') : '');
  }
  $('modes').onchange = renderQuick;
  $('mode-reset').onclick = () => { loadModes(); renderQuick(); };
  $('mode-save').onclick = () => run('modes',async () => {
    const board = link;
    const edits = changedModes().reverse();
    const summary = edits.map(([param,control]) => param.name+' → '+control.selectedOptions[0].text);
    if (!edits.length || !confirm('Записати зміни?\n'+summary.join('\n'))) return;
    let done = 0;
    try {
      for (const [param,control] of edits) {
        if (link !== board || !board.online || armed(board)) throw new Error('Перевір ARM і підключення.');
        const value = +control.value;
        param.value = await board.setParam(param,value);
        if (param.value !== value) throw new Error(param.name+' · значення не підтверджено.');
        done++;
      }
    } catch (error) {
      throw new Error(error.message+' Записано '+done+' із '+edits.length+'. Зчитай повторно.');
    } finally {
      loadModes();
      drawParams();
    }
    set('mode-status','Підтверджено · '+summary.join(' · '));
  },'mode-status');
  let previous;
  const armed = board => Boolean(board.board.payload[6] & 128);
  const mode = board => board.board.data.getUint32(0,true);
  function renderQuick() {
    if (previous !== link) {
      previous = link;
      list.value = '';
      set('command-result','');
    }
    const online = Boolean(link?.online);
    const copter = online && isCopter(link.board.payload[4]);
    const isArmed = online && armed(link);
    const busy = Boolean(operation || opening || performance.now() < motorUntil);
    updateModes(copter,busy,isArmed);
    const current = copter ? mode(link) : null;
    set('current-mode', 'Режим · ' + (copter ? modes[current] ?? current : '—'));
    list.disabled = !copter || busy;
    $('switch-mode').disabled = list.disabled || !list.value || +list.value === current;
    $('restart').disabled = !online || isArmed || busy;
    $('arm').disabled = !online || Boolean(operation || opening) || (busy && !isArmed);
    set('arm',isArmed ? 'DISARM' : 'ARM');
  }
  list.onchange = renderQuick;
  async function execute(action) {
    const board = link;
    if (!board?.online) return;
    const wasArmed = armed(board);
    const selected = Number(list.value);
    const restart = action === 'restart';
    const arm = action === 'arm';
    const title = restart ? 'Перезапустити контролер' : arm ? (wasArmed ? 'DISARM' : 'ARM') :
      'Увімкнути ' + modes[selected];
    if (!confirm(title + ' · SYS ' + board.board.sys + '?')) return;
    if (link !== board || !board.online || armed(board) !== wasArmed || (restart && wasArmed))
      throw new Error('Стан борта змінився. Перевір зв’язок.');
    set('command-result','Очікую відповідь…');
    const ack = await board.cmd(restart ? 246 : arm ? 400 : 176,
      restart ? [1] : arm ? [wasArmed ? 0 : 1] : [1,selected]);
    if (board !== link) return;
    if (![0,5].includes(ack.payload[2])) throw new Error('Відмовлено · MAV_RESULT ' + ack.payload[2] + '. Дивись журнал.');
    if (restart) {
      set('command-result','Перезапуск прийнято. Підключись повторно.');
      return;
    }
    for (let i=0;i<30;i++) {
      if (board !== link || !board.online) return;
      if (arm ? armed(board) !== wasArmed : mode(board) === selected) {
        set('command-result','Стан підтверджено');
        return;
      }
      await sleep(100);
    }
    set('command-result','Зміна стану не підтверджена.');
  }
  for (const action of ['arm','restart','switch-mode']) {
    $(action).onclick = () => run(action, () => execute(action), 'command-result');
  }
  renderQuick();
  return renderQuick;
})();
