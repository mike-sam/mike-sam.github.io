/* Cutting a picture, for /doc/pdf/mark/: box, lasso, polygon, taking out a background, and a brush to take away or put back.
   Crop.open({src, mask, fr}, done): src = data URL of the whole picture, mask = data URL of what was kept before (or none),
   fr = the box kept before, as fractions. done({url, mask, fr}) with the cut picture; done({whole:true}) when nothing is cut off. */
'use strict';
const Crop=(()=>{
const load=u=>new Promise((ok,no)=>{const m=new Image();m.onload=()=>ok(m);m.onerror=no;m.src=u}),mk=(w,h)=>{const c=document.createElement('canvas');c.width=w;c.height=h;return c};
const MODES=[['box','方形','拖四边或四角；框里拖动是整个移动'],['lasso','圈选','沿着要留下的东西圈一圈，放手就裁'],['poly','多边形','一点一点地点，最后点回第一点（或按「完成」）'],['bg','去背','点背景，颜色相近又连在一起的会去掉；可以点很多次'],['off','擦','涂掉不要的地方'],['on','补','涂回被去掉的地方']];
async function open(o,done){
  const im=await load(o.src),W=im.naturalWidth,H=im.naturalHeight,M=mk(W,H),m=M.getContext('2d',{willReadFrequently:true});
  if(o.mask)m.drawImage(await load(o.mask),0,0,W,H);else{m.fillStyle='#000';m.fillRect(0,0,W,H)}
  const F=o.fr||[0,0,1,1];let B=[F[0]*W,F[1]*H,F[2]*W,F[3]*H],mode='box',pts=[],tol=32,size=Math.max(8,Math.round(Math.max(W,H)*.05)),hist=[],g=null,px=null,at=null;
  const el=document.createElement('div');el.id='crop';el.innerHTML=`<div class="ct"><button data-a="x">取消</button><b>裁剪图片</b><button data-a="undo" aria-label="撤销"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 4.5L4 9l4.5 4.5M4.5 9H14a5 5 0 0 1 0 10h-3.5"/></svg></button><button data-a="reset">还原原图</button><button data-a="ok" class="pri">好</button></div><div class="cv"><canvas></canvas></div><div class="cb"><p></p><div class="co"></div><div class="cm">${MODES.map(([k,t])=>`<button data-m="${k}">${t}</button>`).join('')}</div></div>`;document.body.append(el);
  const cv=el.querySelector('canvas'),box=el.querySelector('.cv'),x=cv.getContext('2d'),comp=mk(W,H),cx=comp.getContext('2d');let S=1,D=1,OX=0,OY=0;
  const back=mk(16,16),bx=back.getContext('2d');bx.fillStyle='#fff';bx.fillRect(0,0,16,16);bx.fillStyle='#d5d5d5';bx.fillRect(0,0,8,8);bx.fillRect(8,8,8,8);
  const mix=()=>{cx.globalCompositeOperation='copy';cx.drawImage(M,0,0);cx.globalCompositeOperation='source-in';cx.drawImage(im,0,0)};
  function fit(){const r=box.getBoundingClientRect();D=Math.min(2,devicePixelRatio||1);cv.width=Math.round(r.width*D);cv.height=Math.round(r.height*D);S=Math.min((r.width-40)/W,(r.height-40)/H);OX=(r.width-W*S)/2;OY=(r.height-H*S)/2;draw()}
  function draw(){
    x.setTransform(D,0,0,D,0,0);x.clearRect(0,0,cv.width,cv.height);x.save();x.beginPath();x.rect(OX,OY,W*S,H*S);x.clip();x.fillStyle=x.createPattern(back,'repeat');x.fillRect(OX,OY,W*S,H*S);x.globalAlpha=.16;x.drawImage(im,OX,OY,W*S,H*S);x.globalAlpha=1;x.drawImage(comp,OX,OY,W*S,H*S);x.restore();
    const b=[OX+B[0]*S,OY+B[1]*S,OX+B[2]*S,OY+B[3]*S];x.fillStyle='rgba(0,0,0,.55)';x.beginPath();x.rect(OX,OY,W*S,H*S);x.rect(b[0],b[1],b[2]-b[0],b[3]-b[1]);x.fill('evenodd');x.lineWidth=1.5;x.strokeStyle='#fff';x.strokeRect(b[0],b[1],b[2]-b[0],b[3]-b[1]);
    if(mode==='box')for(const [i,j] of EDGE){const u=b[0]+(b[2]-b[0])*i,v=b[1]+(b[3]-b[1])*j,c=i!==.5&&j!==.5;x.fillStyle='#1769e0';x.strokeStyle='#fff';x.lineWidth=2;x.beginPath();if(c)x.rect(u-9,v-9,18,18);else x.arc(u,v,7,0,7);x.fill();x.stroke()}
    if(pts.length){x.beginPath();pts.forEach((p,i)=>x[i?'lineTo':'moveTo'](OX+p[0]*S,OY+p[1]*S));x.lineWidth=4;x.strokeStyle='#fff';x.stroke();x.lineWidth=2;x.strokeStyle='#e0241b';x.stroke();if(mode==='poly')pts.forEach((p,i)=>{x.beginPath();x.arc(OX+p[0]*S,OY+p[1]*S,i?6:10,0,7);x.fillStyle=i?'#fff':'#e0241b';x.fill();x.strokeStyle=i?'#e0241b':'#fff';x.stroke()})}
    if(at&&(mode==='off'||mode==='on')){x.beginPath();x.arc(at[0],at[1],size/2*S,0,7);x.lineWidth=2;x.strokeStyle='#1769e0';x.stroke()}
  }
  const EDGE=[[0,0],[1,0],[1,1],[0,1],[.5,0],[1,.5],[.5,1],[0,.5]];
  const alpha=()=>{const d=m.getImageData(0,0,W,H).data,a=new Uint8Array(W*H);for(let p=0;p<a.length;p++)a[p]=d[p*4+3];return a},putA=a=>{const I=m.createImageData(W,H);for(let p=0;p<a.length;p++)I.data[p*4+3]=a[p];m.putImageData(I,0,0)};
  const keep=()=>{hist.push({m:alpha(),B:[...B]});if(hist.length>8)hist.shift();ui()};
  const inside=()=>{if(pts.length<3)return;keep();m.globalCompositeOperation='destination-in';m.beginPath();pts.forEach((p,i)=>m[i?'lineTo':'moveTo'](...p));m.closePath();m.fillStyle='#000';m.fill();m.globalCompositeOperation='source-over';pts=[];tight();mix();ui();draw()};
  // the box shrinks to what is left
  function tight(){const d=m.getImageData(0,0,W,H).data;let a=W,b=H,c=-1,e=-1;for(let j=0;j<H;j++)for(let i=0;i<W;i++)if(d[(j*W+i)*4+3]>40){if(i<a)a=i;if(i>c)c=i;if(j<b)b=j;if(j>e)e=j}if(c<0)return false;const n=[Math.max(B[0],a),Math.max(B[1],b),Math.min(B[2],c+1),Math.min(B[3],e+1)];if(n[2]-n[0]<2||n[3]-n[1]<2)return false;B=n;return true}
  function flood(seeds){ // everything joined to the seeds whose colour is close to theirs
    if(!px){const t=mk(W,H),y=t.getContext('2d',{willReadFrequently:true});y.drawImage(im,0,0);px=y.getImageData(0,0,W,H).data}
    keep();const I=m.getImageData(0,0,W,H),d=I.data,seen=new Uint8Array(W*H),q=new Int32Array(W*H),T=tol*tol*3;let n=0;
    for(const s of seeds){if(seen[s])continue;let r=0,gr=0,b=0,k=0;const sx=s%W,sy=(s-sx)/W;for(let j=-2;j<=2;j++)for(let i=-2;i<=2;i++){const u=sx+i,v=sy+j;if(u<0||v<0||u>=W||v>=H)continue;const p=(v*W+u)*4;r+=px[p];gr+=px[p+1];b+=px[p+2];k++}r/=k;gr/=k;b/=k;
      const near=p=>{const z=p*4,a=px[z]-r,c=px[z+1]-gr,e=px[z+2]-b;return a*a+c*c+e*e<T};if(!near(s))continue;let h=0,t=0;q[t++]=s;seen[s]=1;
      while(h<t){const p=q[h++],i=p%W;d[p*4+3]=0;n++;if(i>0&&!seen[p-1]&&near(p-1)){seen[p-1]=1;q[t++]=p-1}if(i<W-1&&!seen[p+1]&&near(p+1)){seen[p+1]=1;q[t++]=p+1}if(p>=W&&!seen[p-W]&&near(p-W)){seen[p-W]=1;q[t++]=p-W}if(p<W*(H-1)&&!seen[p+W]&&near(p+W)){seen[p+W]=1;q[t++]=p+W}}}
    // specks left inside, and one pixel of the rim, go too
    const a=new Uint8Array(W*H);for(let p=0;p<W*H;p++)a[p]=d[p*4+3]>0?1:0;for(let j=1;j<H-1;j++)for(let i=1;i<W-1;i++){const p=j*W+i;if(a[p]&&a[p-1]+a[p+1]+a[p-W]+a[p+W]+a[p-W-1]+a[p-W+1]+a[p+W-1]+a[p+W+1]<6)d[p*4+3]=0}
    // loose islands under 0.3% of the picture are dirt, not the thing (unless nothing else is left)
    const mark=new Uint8Array(W*H),small=[];let big=0;for(let p0=0;p0<W*H;p0++){if(mark[p0]||!d[p0*4+3])continue;let h=0,t=0;q[t++]=p0;mark[p0]=1;while(h<t){const p=q[h++],i=p%W;for(const u of [i>0?p-1:-1,i<W-1?p+1:-1,p-W,p+W])if(u>=0&&u<W*H&&!mark[u]&&d[u*4+3]){mark[u]=1;q[t++]=u}}if(t<W*H*.003)small.push(q.slice(0,t));else big++}
    if(big)for(const s of small)for(const p of s)d[p*4+3]=0;
    m.putImageData(I,0,0);mix();draw();ui();return n}
  const rim=()=>{const s=[];for(let k=0;k<40;k++){const i=Math.round(B[0]+(B[2]-B[0]-1)*k/39),j=Math.round(B[1]+(B[3]-B[1]-1)*k/39);s.push(Math.round(B[1])*W+i,(Math.round(B[3])-1)*W+i,j*W+Math.round(B[0]),j*W+Math.round(B[2])-1)}return s.filter(p=>p>=0&&p<W*H)};
  function ui(){
    el.querySelectorAll('[data-m]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.m===mode));el.querySelector('p').textContent=MODES.find(q=>q[0]===mode)[2];el.querySelector('[data-a=undo]').disabled=!hist.length&&!pts.length;
    const c=el.querySelector('.co');c.innerHTML=mode==='bg'?`<button data-a="auto">自动（从四边开始）</button><label>颜色差多少也去掉 <input type="range" min="6" max="90" value="${tol}"></label>`:mode==='off'||mode==='on'?`<label>笔的大小 <input type="range" min="4" max="${Math.round(Math.max(W,H)*.25)}" value="${size}"></label>`:mode==='poly'?`<button data-a="close" ${pts.length>2?'':'disabled'}>完成</button>`:'';
    const s=c.querySelector('input');if(s)s.oninput=()=>{if(mode==='bg')tol=+s.value;else size=+s.value};if(Math.abs(box.clientHeight*D-cv.height)>2)fit()}
  const P=e=>{const r=cv.getBoundingClientRect();at=[e.clientX-r.left,e.clientY-r.top];return [(at[0]-OX)/S,(at[1]-OY)/S]},lim=(v,a,b)=>Math.max(a,Math.min(b,v)),inP=p=>[lim(p[0],0,W),lim(p[1],0,H)];
  const dab=(a,b)=>{m.globalCompositeOperation=mode==='off'?'destination-out':'source-over';m.strokeStyle='#000';m.lineWidth=size;m.lineCap='round';m.beginPath();m.moveTo(...a);m.lineTo(b[0]+.01,b[1]);m.stroke();m.globalCompositeOperation='source-over';if(mode==='on'){const h=size/2;B=[Math.min(B[0],lim(Math.min(a[0],b[0])-h,0,W)),Math.min(B[1],lim(Math.min(a[1],b[1])-h,0,H)),Math.max(B[2],lim(Math.max(a[0],b[0])+h,0,W)),Math.max(B[3],lim(Math.max(a[1],b[1])+h,0,H))]}mix();draw()};
  for(const t of ['touchstart','touchmove'])cv.addEventListener(t,e=>{if(e.cancelable)e.preventDefault()},{passive:false});
  cv.onpointerdown=e=>{e.preventDefault();if(g)return;try{cv.setPointerCapture(e.pointerId)}catch(_){}const p=P(e);g={id:e.pointerId,p,B:[...B],mv:false};
    if(mode==='box'){let b=null,d=30/S;for(const [i,j] of EDGE){const q=Math.hypot(B[0]+(B[2]-B[0])*i-p[0],B[1]+(B[3]-B[1])*j-p[1]);if(q<d){d=q;b=[i,j]}}g.e=b;if(!b&&!(p[0]>B[0]&&p[0]<B[2]&&p[1]>B[1]&&p[1]<B[3]))g=null;else keep()}
    else if(mode==='lasso')pts=[inP(p)];else if(mode==='off'||mode==='on'){keep();dab(p,p)}};
  cv.onpointermove=e=>{const p=P(e);if(!g||g.id!==e.pointerId){if(mode==='off'||mode==='on')draw();return}const dx=p[0]-g.p[0],dy=p[1]-g.p[1];if(Math.hypot(dx,dy)*S>4)g.mv=true;
    if(mode==='box'){const b=g.B,k=20/S;if(!g.e){const u=lim(dx,-b[0],W-b[2]),v=lim(dy,-b[1],H-b[3]);B=[b[0]+u,b[1]+v,b[2]+u,b[3]+v]}else{const [i,j]=g.e;B=[...b];if(i===0)B[0]=lim(b[0]+dx,0,b[2]-k);if(i===1)B[2]=lim(b[2]+dx,b[0]+k,W);if(j===0)B[1]=lim(b[1]+dy,0,b[3]-k);if(j===1)B[3]=lim(b[3]+dy,b[1]+k,H)}draw()}
    else if(mode==='lasso'){pts.push(inP(p));draw()}else if(mode==='off'||mode==='on'){dab(g.l||g.p,p);g.l=p}};
  cv.onpointerup=cv.onpointercancel=e=>{if(!g||g.id!==e.pointerId)return;const G=g;g=null;const p=inP(P(e));at=null;if(e.type==='pointercancel'){if(mode==='lasso')pts=[];return draw()}
    if(mode==='box'&&!G.mv){hist.pop();ui()}else if(mode==='lasso'){if(G.mv)inside();else pts=[];draw()}
    else if(mode==='poly'){if(pts.length>2&&Math.hypot(p[0]-pts[0][0],p[1]-pts[0][1])*S<22)inside();else{pts.push(p);ui();draw()}}
    else if(mode==='bg'){const i=Math.min(W-1,Math.floor(p[0])),j=Math.min(H-1,Math.floor(p[1]));flood([j*W+i])}else draw()};
  const ro=new ResizeObserver(()=>fit()),close=()=>{ro.disconnect();removeEventListener('keydown',key,true);el.remove()},undo=()=>{if(pts.length){pts.pop();ui();return draw()}const h=hist.pop();if(h){putA(h.m);B=h.B;mix()}ui();draw()};
  const key=e=>{e.stopPropagation();if(e.key==='Escape')close();if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();undo()}};addEventListener('keydown',key,true);
  el.onclick=e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.m){mode=b.dataset.m;pts=[];ui();return draw()}const a=b.dataset.a;
    if(a==='x')close();if(a==='undo')undo();if(a==='close')inside();if(a==='auto')flood(rim());
    if(a==='reset'){keep();m.globalCompositeOperation='copy';m.fillStyle='#000';m.fillRect(0,0,W,H);m.globalCompositeOperation='source-over';B=[0,0,W,H];pts=[];mix();ui();draw()}
    if(a==='ok'){if(mode==='poly'&&pts.length>2)inside();if(!tight()){const q=el.querySelector('p');q.textContent='全部都裁掉了，没有东西可以留下。按上面的「撤销」退一步。';return}
      const b=B.map(Math.round),w=b[2]-b[0],h=b[3]-b[1],d=m.getImageData(b[0],b[1],w,h).data;let solid=true;for(let i=3;i<d.length;i+=4)if(d[i]<250){solid=false;break}
      if(solid&&w>=W-1&&h>=H-1){close();return done({whole:true})}
      const k=solid?1:Math.min(1,1200/Math.max(w,h)),c=mk(Math.max(1,Math.round(w*k)),Math.max(1,Math.round(h*k))),y=c.getContext('2d');y.imageSmoothingQuality='high';y.drawImage(comp,b[0],b[1],w,h,0,0,c.width,c.height); // see-through ones are PNG, kept smaller
      const all=m.getImageData(0,0,W,H).data;let holes=false;for(let i=3;i<all.length;i+=4)if(all[i]<250){holes=true;break}
      close();done({url:solid?c.toDataURL('image/jpeg',.88):c.toDataURL('image/png'),mask:holes?M.toDataURL('image/png'):null,fr:[b[0]/W,b[1]/H,b[2]/W,b[3]/H]})}};
  ro.observe(box);mix();ui();fit();
}
return {open};
})();
