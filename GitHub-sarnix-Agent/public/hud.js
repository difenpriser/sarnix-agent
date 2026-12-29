(()=>{
  const canvas=document.getElementById('core-canvas'),ctx=canvas.getContext('2d');
  let w=0,h=0,ratio=1,start=performance.now();
  const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  const resize=()=>{const r=canvas.getBoundingClientRect();w=r.width;h=r.height;ratio=Math.min(devicePixelRatio||1,2);canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);};
  new ResizeObserver(resize).observe(canvas);resize();
  const wave=document.getElementById('waveform');for(let i=0;i<51;i++){const bar=document.createElement('i');wave.append(bar);}
  const stars=Array.from({length:65},(_,i)=>({x:((i*71+17)%997)/997,y:((i*139+53)%991)/991,a:.08+(i%4)*.025}));
  function arc(r,from,to,color,width=1){ctx.beginPath();ctx.strokeStyle=color;ctx.lineWidth=width;ctx.arc(0,0,r,from,to);ctx.stroke();}
  function render(now){
    requestAnimationFrame(render);if(!w||!h||document.hidden||canvas.closest('[hidden]'))return;
    const t=reduced?0:(now-start)/1000,busy=document.body.classList.contains('busy'),listening=document.body.classList.contains('listening');
    ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,w,h);
    for(const p of stars){ctx.fillStyle=`rgba(57,203,243,${p.a*(.8+.2*Math.sin(t+p.x*10))})`;ctx.fillRect(p.x*w,p.y*h,1.5,1.5);}
    ctx.save();ctx.translate(w/2,h*.45);const r=Math.min(w*.44,h*.365);
    const gradient=ctx.createRadialGradient(0,0,0,0,0,r*1.1);gradient.addColorStop(0,'rgba(12,143,205,.19)');gradient.addColorStop(.43,'rgba(5,103,158,.15)');gradient.addColorStop(1,'rgba(0,35,57,0)');ctx.fillStyle=gradient;ctx.fillRect(-r*1.3,-r*1.3,r*2.6,r*2.6);
    for(let i=0;i<5;i++)arc(r*(.83+i*.075),0,Math.PI*2,`rgba(37,171,204,${.12-i*.014})`,.65);
    for(let i=0;i<120;i++){const a=i*Math.PI/60+t*.008,major=i%10===0,inner=r*(major?.87:.9),outer=r*.925;ctx.strokeStyle=i%17===0?'rgba(255,135,51,.85)':major?'rgba(72,227,255,.65)':'rgba(47,165,193,.35)';ctx.lineWidth=major?1.3:.7;ctx.beginPath();ctx.moveTo(Math.cos(a)*inner,Math.sin(a)*inner);ctx.lineTo(Math.cos(a)*outer,Math.sin(a)*outer);ctx.stroke();}
    for(let i=0;i<4;i++){const angle=t*(busy?.24:.055)*(i%2?-1:1)+i*1.64;arc(r*(.66+i*.016),angle,angle+.95,listening?'rgba(77,255,191,.9)':'rgba(49,211,255,.85)',i%2?1.2:1.7);}
    arc(r*.79,t*.03,t*.03+2.4,'rgba(255,139,51,.35)',.7);arc(r*.97,-t*.025+.2,-t*.025+.85,'rgba(40,200,240,.5)',1.1);
    for(let i=0;i<12;i++){const a=i*Math.PI/6;ctx.strokeStyle='rgba(25,130,165,.21)';ctx.lineWidth=.7;ctx.beginPath();ctx.moveTo(Math.cos(a)*r*.96,Math.sin(a)*r*.96);ctx.lineTo(Math.cos(a)*r*1.14,Math.sin(a)*r*1.14);ctx.stroke();}
    for(let i=0;i<24;i++){const a=i*Math.PI/12+t*.012;const x=Math.cos(a)*r*.765,y=Math.sin(a)*r*.765;ctx.fillStyle=i%5===0?'#ba753b':'#247e97';ctx.fillRect(x,y,2,2);}
    ctx.restore();
    const level=window.sarnixAudioLevel||0;
    for(let i=0;i<wave.children.length;i++){const envelope=Math.sin((i+1)/(wave.children.length+1)*Math.PI),variation=.4+.6*Math.abs(Math.sin(t*3.5+i*.73));const energy=listening?Math.max(.08,level)*18:busy?5:1.5;wave.children[i].style.height=(3+envelope*variation*energy)+'px';}
  }
  requestAnimationFrame(render);
  function clock(){const now=new Date();document.getElementById('mission-time').textContent=now.toLocaleTimeString('en-GB');document.getElementById('mission-date').textContent=now.toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric',year:'numeric'}).toUpperCase();document.getElementById('clock').textContent=now.toLocaleTimeString('en-GB');const sec=Math.floor((performance.now()-start)/1000);document.getElementById('core-session').textContent='SESSION '+String(Math.floor(sec/60)).padStart(2,'0')+':'+String(sec%60).padStart(2,'0');}
  clock();setInterval(clock,1000);
})();
