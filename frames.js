// FRAME_CLASS / FRAME_TYPE and image names from the ArduPilot Copter motor diagrams.
window.frameView = (() => {
  const diagrams = [
    ['1/0', "QUAD PLUS", 'm_01_00_quad_plus.svg'],
    ['1/1', "QUAD X", 'm_01_01_quad_x1.svg'],
    ['1/2', "QUAD V", 'm_01_02_quad_v.svg'],
    ['1/3', "QUAD H", 'm_01_03_quad_h.svg'],
    ['1/4', "QUAD V TAIL", 'm_01_04_quad_v_tail.svg'],
    ['1/5', "QUAD A TAIL", 'm_01_05_quad_a_tail.svg'],
    ['1/6', "QUAD PLUS (REVERSED)", 'm_01_06_quad_plus_rev.svg'],
    ['1/12', "QUAD X (BETAFLIGHT)", 'm_01_12_quad_x_bf.svg'],
    ['1/13', "QUAD X (DJI)", 'm_01_13_quad_x_dji.svg'],
    ['1/14', "QUAD X (CLOCKWISE)", 'm_01_14_quad_x_cw.svg'],
    ['1/16', "QUAD PLUS (NO YAW TORQUE)", 'm_01_16_quad_plus_nyt.svg'],
    ['1/17', "QUAD X (NO YAW TORQUE)", 'm_01_17_quad_x_nyt.svg'],
    ['1/18', "QUAD X (BF REVERSED)", 'm_01_18_quad_x_bf_rev.svg'],
    ['1/19', "QUAD Y4A", 'm_01_19_quad_y4a.svg'],
    ['2/0', "HEXA PLUS", 'm_02_00_hexa_plus.svg'],
    ['2/1', "HEXA X", 'm_02_01_hexa_x.svg'],
    ['2/3', "HEXA H", 'm_02_03_hexa_h.svg'],
    ['2/13', "HEXA X (DJI)", 'm_02_13_hexa_x_dji.svg'],
    ['2/14', "HEXA X (CLOCKWISE)", 'm_02_14_hexa_x_cw.svg'],
    ['3/0', "OCTO PLUS", 'm_03_00_octo_plus.svg'],
    ['3/1', "OCTO X", 'm_03_01_octo_x.svg'],
    ['3/2', "OCTO V", 'm_03_02_octo_v.svg'],
    ['3/3', "OCTO H", 'm_03_03_octo_h.svg'],
    ['3/13', "OCTO X (DJI)", 'm_03_13_octo_x_dji.svg'],
    ['3/14', "OCTO X (CLOCKWISE)", 'm_03_14_octo_x_cw.svg'],
    ['3/15', "OCTO I", 'm_03_15_octo_i.svg'],
    ['4/0', "OCTO QUAD PLUS", 'm_04_00_octo_quad_plus.svg'],
    ['4/1', "OCTO QUAD X", 'm_04_01_octo_quad_x.svg'],
    ['4/2', "OCTO QUAD V", 'm_04_02_octo_quad_v.svg'],
    ['4/3', "OCTO QUAD H", 'm_04_03_octo_quad_h.svg'],
    ['4/12', "OCTO QUAD X (BETAFLIGHT)", 'm_04_12_octo_quad_x_bf.svg'],
    ['4/14', "OCTO QUAD X (CLOCKWISE)", 'm_04_14_octo_quad_x_cw.svg'],
    ['4/18', "OCTO QUAD X (BF REVERSED)", 'm_04_18_octo_quad_x_bf_rev.svg'],
    ['17/1', "COROTATING X", 'm_17_01_corotating_x.svg'],
    ['17/14', "COROTATING X (CW)", 'm_17_14_corotating_x_cw.svg'],
    ['5/0', "Y6 A", 'm_05_00_y6_a.svg'],
    ['5/10', "Y6 B", 'm_05_10_y6_b.svg'],
    ['5/11', "Y6 F", 'm_05_11_y6_f.svg'],
    ['7/0', "TRICOPTER", 'm_07_00_tricopter.svg'],
    ['7/6', "TRICOPTER PITCH REVERSED", 'm_07_06_tricopter_pitch_rev.svg'],
    ['10/0', "BICOPTER", 'm_10_00_bicopter.svg'],
    ['12/0', "DODECAHEXA PLUS", 'm_12_00_dodecahexa_plus.svg'],
    ['12/1', "DODECAHEXA X", 'm_12_01_dodecahexa_x.svg'],
    ['14/0', "DECA PLUS", 'm_14_00_deca_plus.svg'],
    ['14/1', "DECA X (and CW X)", 'm_14_01_deca_x_and_cw_x.svg'],
  ];
  const choice = $('frame-choice');
  const picture = $('frame-picture');
  const lookup = new Map(diagrams.map(([key, name, file]) => [key, {name, file}]));
  lookup.set('14/14', lookup.get('14/1'));
  for (const [key, name] of diagrams) choice.add(new Option(name, key));
  choice.value = '1/1';
  let last = null;
  let connected;

  function display(key, note) {
    const diagram = lookup.get(key);
    set('frame-info', note);
    if (last === key) return;
    last = key;
    picture.hidden = true;
    picture.removeAttribute('src');
    set('frame-error', '');
    if (!diagram) return;
    picture.alt = 'Розташування моторів · ' + diagram.name;
    picture.onload = () => { picture.hidden = false; };
    picture.onerror = () => set('frame-error', 'Схема недоступна. Перевір інтернет або відкрий документацію нижче.');
    picture.src = 'https://ardupilot.org/copter/_images/' + diagram.file;
  }

  function renderFrame() {
    if (connected !== link) {
      connected = link;
      choice.value = '1/1';
    }
    if (page !== 'motors') return;
    choice.disabled = Boolean(link);
    if (!link) {
      display(choice.value, 'Попередній перегляд · після підключення раму визначить контролер.');
      return;
    }
    const cls = configured.get('FRAME_CLASS')?.value;
    const type = configured.get('FRAME_TYPE')?.value;
    const key = cls + '/' + type;
    choice.value = key === '14/14' ? '14/1' : key;
    if (!link.online) {
      display(null, 'Очікую зв’язок із контролером.');
    } else if (cls === undefined || type === undefined) {
      display(null, 'Читаю параметри рами…');
      if (!loadingParams && !opening) {
        display(null, 'Не вдалося визначити раму. Повтори зчитування у вкладці «Параметри».');
      }
    } else {
      const note = 'FRAME_CLASS ' + (cls ?? '—') + ' · FRAME_TYPE ' + (type ?? '—');
      display(key, lookup.has(key) ? note : note + ' · Для цієї комбінації схеми немає.');
    }
  }
  choice.onchange = renderFrame;
  return renderFrame;
})();
