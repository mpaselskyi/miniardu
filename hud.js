(() => {
  const ctx = $('hud').getContext('2d');
  const degrees = radians => radians * 180 / Math.PI;
  function draw() {
    if (page !== 'telemetry') return;
    const data = link?.online && fresh(live.get(30), 1800)?.data;
    const [roll, pitch, yaw] = [4,8,12].map(i => data ? data.getFloat32(i,true) : NaN);
    ctx.fillStyle = '#24344c';
    ctx.fillRect(0,0,800,400);
    if (![roll,pitch,yaw].every(Number.isFinite)) {
      set('angles','Очікую ATTITUDE · крен, тангаж і курс');
      ctx.fillStyle = 'white';
      ctx.textAlign = 'center';
      ctx.font = '32px Segoe UI';
      ctx.fillText('Немає даних орієнтації',400,205);
      return;
    }
    const heading = (Math.round(degrees(yaw))+360)%360;
    set('angles', 'Крен ' + degrees(roll).toFixed(1) + '° · Тангаж ' +
      degrees(pitch).toFixed(1) + '° · Курс ' + heading + '°');
    ctx.save();
    ctx.translate(400,200);
    ctx.rotate(-roll);
    ctx.translate(0,degrees(pitch)*6);
    ctx.fillStyle = '#2465a5';
    ctx.fillRect(-800,-1200,1600,1200);
    ctx.fillStyle = '#8c5034';
    ctx.fillRect(-800,0,1600,1200);
    ctx.fillStyle = 'white';
    ctx.fillRect(-800,-2,1600,4);
    ctx.font = '600 27px Segoe UI';
    ctx.textAlign = 'left';
    for (let angle=-90; angle<=90; angle+=5) {
      if (!angle) continue;
      const width = angle%10 ? 36 : 78;
      ctx.fillRect(-width,-angle*6,width*2,2);
      if (angle%10===0) ctx.fillText(String(angle),width+10,-angle*6+6);
    }
    ctx.restore();
    ctx.strokeStyle = '#ffdf57';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(265,200);
    ctx.lineTo(370,200);
    ctx.lineTo(400,223);
    ctx.lineTo(430,200);
    ctx.lineTo(535,200);
    ctx.stroke();
    ctx.fillStyle = '#12223c';
    ctx.fillRect(338,0,124,48);
    ctx.textAlign = 'center';
    ctx.font = 'bold 34px Segoe UI';
    ctx.fillStyle = 'white';
    ctx.fillText(String(heading).padStart(3,'0')+'°',400,36);
  }
  setInterval(draw,100);
})();
