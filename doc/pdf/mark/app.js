/* PDF 图纸标注. Marks are plain objects in page points (top-left origin, page upright); prims() turns each into
   shapes that both the screen (SVG) and the saved PDF (operators) draw, so the two always match.
   fill {rings,col} · dim {a,b,cuts,vals,side,st,col,w,size} · door {q,dir,col,w} · text {x,y,s,size,col,bg}
   zoom {x,y,r, tx,ty, k} (round picture of what is at tx,ty, k times bigger, arrow to it) · img {x,y,w,h,key, key0,mk,fr} (key0 = the whole picture, mk = its mask, fr = the part kept, when it was cut) (picture data in imgs[key], drawn under everything else) · leg {x,y,left,s,size,col,bg} · line {pts,st,col,w} · shape {kind:'ellipse'|'rect', x,y (middle), rx,ry, rot} or {kind:'poly', pts} · ink {strokes,col,w, cs?} (cs: [colour, width, curved] for each stroke of a merged one) */
'use strict';
const $=id=>document.getElementById(id),PHONE=matchMedia('(pointer:coarse)').matches;
const PDFJS=['/doc/pdf/fill/lib/pdf.min.js','https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js'];
const PDFLIBS=['/doc/pdf/fill/lib/pdf-lib.min.js','https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js'];
const DOCOPT={useSystemFonts:false,cMapUrl:'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/cmaps/',cMapPacked:true,standardFontDataUrl:'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/standard_fonts/'};
const FONT='Helvetica,Arial,"PingFang SC","Noto Sans SC","Microsoft YaHei",sans-serif';
const HI=['#f4ff1a','#ff9f4a','#b4f03c','#ff9ccb','#8fd6ff','#d2b4ff','#ffd500','#d0d0d0'],PEN=['#111111','#d11f1f','#1553c4','#0b7a3b','#7a3fb0','#e8730c','#8a8a8a','#ffffff'];
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const cp=o=>JSON.parse(JSON.stringify(o)),r2=v=>Math.round(v*100)/100;
function script(srcs){return new Promise((ok,no)=>{let i=0;const nx=()=>{if(i>=srcs.length)return no(Error('load'));const s=document.createElement('script');s.src=srcs[i++];s.onload=()=>ok(s.src);s.onerror=()=>{s.remove();nx()};document.head.append(s)};nx()})}
let libP=null;const libs=()=>libP||(libP=(async()=>{const s=await script(PDFJS);pdfjsLib.GlobalWorkerOptions.workerSrc=s.replace(/pdf\.min\.js$/,'pdf.worker.min.js');await script(PDFLIBS)})().catch(e=>{libP=null;throw e}));

/* ---------- state ---------- */
const SET=Object.assign({hi:HI[0],pens:{dim:PEN[2]},fillMode:'auto',dimMode:'chain',lineSt:'plain',size:9,w:.9,pa:85,zk:3,zr:60,inkW:1.2,hiW:10,rubW:12,recent:[],anyHi:'#ffd500',anyPen:'#7a3fb0'},(()=>{try{return JSON.parse(localStorage.getItem('pdf-mark'))||{}}catch(_){return {}}})());
const keep=()=>{try{localStorage.setItem('pdf-mark',JSON.stringify(SET))}catch(_){}};
let imgs={};const pics={}; // data URLs by key, and their loaded <img>s
const picOf=k=>{let m=pics[k];if(!m&&imgs[k]){m=pics[k]=new Image();m.src=imgs[k]}return m};
let doc=null,src=null,name='',recId=0,pageN=0,cur=0,vp=null,det=null,objs=[],sel=null,segI=0,tool='fill',V={s:1,x:0,y:0},hist=[],hp=0,clip=null,lastInk=null;
const pen=t=>SET.pens[t||tool]||{dim:PEN[2],zoom:PEN[1]}[t||tool]||PEN[0]; // every tool keeps its own colour
/* layers: by kind of mark; a hidden one is not drawn or saved into the 扁平版, a locked one can't be touched */
const LAY=[['img','图片'],['fill','涂色'],['dim','尺寸'],['door','开门线'],['note','文字和板材'],['ink','手绘和线'],['zoom','放大图']],layOf=t=>t==='text'||t==='leg'?'note':t==='line'||t==='shape'?'ink':t;
let lay={hide:{},lock:{},op:{}};const vis=o=>!lay.hide[layOf(o.t)],live=()=>list().filter(o=>vis(o)&&!o.lock&&!lay.lock[layOf(o.t)]);
const alpha=o=>(o.op??1)*(lay.op[layOf(o.t)]??1); // a mark's own opacity times its layer's
/* Several marks chosen at once: a stand-in {t:'grp', ids}, never in the list itself; copied ones carry their marks along ({marks}). */
let grp=null;
const items=o=>o.t!=='grp'?[o]:o.marks||list().filter(x=>o.ids.includes(x.id)),copyOf=o=>o.t==='grp'?{t:'grp',id:'grp',marks:cp(items(o))}:cp(o);
/* Choosing more one by one: Ctrl (⌘) or Shift with a mouse or keyboard, or the ＋ button (adding) on a touch screen. A chosen one tapped again is let go. */
let adding=false,keepAdd=false,keepLeaf=false; // keepLeaf: a copy just made keeps the leaf open, for the next copy
let drawn=null; // the line just drawn: chosen, so its settings can be changed, but a drag across it draws the next one (its ends can be dragged)
const addKey=e=>(/Mac|iPhone|iPad/.test(navigator.platform)?e.metaKey:e.ctrlKey)||e.shiftKey;
function addSel(L,drop){const o=selO(),A=o?items(o).filter(x=>!x.lock):[],B=drop?A.filter(x=>!L.includes(x)):A,n=[...B,...L.filter(x=>!A.includes(x))];keepAdd=true;try{selectAll(n)}finally{keepAdd=false}if(!n.length)adding=false}
function selectAll(A){if(A.length<2)return select(A[0]||null);grp={t:'grp',id:'grp',ids:A.map(o=>o.id)};select(grp)}
/* What a loop caught, by kind: kinds switched off (SET.skip, remembered) are left out, but stay offered as buttons. If nothing would be left, all are taken. */
const GK=[['ink','手绘'],['shape','形状 / 线'],['dim','尺寸'],['fill','涂色'],['note','文字 / 板材'],['door','开门线'],['img','图片'],['zoom','放大图']],gkOf=o=>o.t==='line'?'shape':o.t==='text'||o.t==='leg'?'note':o.t;
function caught(S,only){const skip=SET.skip||[],K=new Set(S.map(gkOf));if(K.size<2)return selectAll(S);let A=S.filter(o=>only?only.includes(gkOf(o)):!skip.includes(gkOf(o)));if(!A.length)A=S;grp={t:'grp',id:'grp',ids:A.map(o=>o.id),pool:S.map(o=>o.id)};select(grp)}
const kinds=o=>{if(!o.pool)return '';const S=list().filter(x=>o.pool.includes(x.id)),on=new Set(items(o).map(gkOf));return R(...GK.filter(([k])=>S.some(x=>gkOf(x)===k)).map(([k,t])=>B('gk-'+k,t+' '+S.filter(x=>gkOf(x)===k).length,on.has(k))))};
function toggleKind(o,k){const S=list().filter(x=>o.pool.includes(x.id)),on=new Set(items(o).map(gkOf)),skip=new Set(SET.skip||[]);if(on.has(k)){if(on.size<2)return tip('至少要留一类',1500);on.delete(k);skip.add(k)}else{on.add(k);skip.delete(k)}SET.skip=[...skip];keep();const f=full,q=qcol;caught(S,[...on]);full=f;qcol=q;panel()}
function addCopy(c){if(c.t!=='grp'){const n=add(c,1);commit();select(n);return}const A=c.marks.map(m=>add(m,1));commit();selectAll(A)}
function snapG(o){const A=items(o),C=cp(A);return ()=>A.forEach((x,i)=>{for(const k in x)if(!(k in C[i]))delete x[k];Object.assign(x,cp(C[i]))})} // call it to put the marks back as they were
function scaleBy(o,k,fx,fy){const m=p=>{p[0]=r2(fx+(p[0]-fx)*k);p[1]=r2(fy+(p[1]-fy)*k)};for(const key of ['rings','strokes','raw'])if(o[key])o[key].forEach(q=>q.forEach(m));if(o.pts)o.pts.forEach(m);if(o.q)o.q.forEach(m);if(o.a){m(o.a);m(o.b)}
  if('x' in o){const q=[o.x,o.y];m(q);[o.x,o.y]=q}if('tx' in o){const q=[o.tx,o.ty];m(q);[o.tx,o.ty]=q}for(const key of o.t==='img'?['w','h']:['rx','ry','r'])if(o[key])o[key]=r2(o[key]*k);if(o.t==='text'||o.t==='leg')o.size=Math.max(3,r2(o.size*k));delete o.nice}
const list=()=>objs[cur]||(objs[cur]=[]),selO=()=>sel==='grp'?(grp&&items(grp).length?grp:null):list().find(o=>o.id===sel)||null,nid=()=>Math.random().toString(36).slice(2,9);

/* ---------- shapes ---------- */
const mctx=document.createElement('canvas').getContext('2d');
const tw=(s,z)=>{mctx.font='100px '+FONT;return mctx.measureText(s).width*z/100};
const LH=1.22;
function txt(s,x,y,z,col){return String(s).split('\n').map((l,i)=>({k:'t',s:l,x,y:y+z*(.86+i*LH),z,col}))}
const tsz=(s,z)=>{const a=String(s).split('\n');return {w:Math.max(z*.5,...a.map(l=>tw(l,z))),h:a.length*z*LH}};
const rect=(x,y,w,h)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
function head(p,u,z){const c=Math.cos(.45),s=Math.sin(.45),f=k=>[p[0]+z*(u[0]*c-k*u[1]*s),p[1]+z*(k*u[0]*s+u[1]*c)];return [f(1),p,f(-1)]}
/* the numbers of a dimension. o.sum = the total typed by hand (then the parts are checked against it), else it is added up:
   n = parts so far, left = empty ones, want = the typed total, rest = want - n, bad = the parts can't make up that total */
function dimSum(o){const k=o.vals.map(num),n=r2(k.reduce((x,v)=>x+(v||0),0)),left=o.vals.filter(v=>!String(v).trim()).length,full=k.every(v=>!isNaN(v)),odd=!full&&k.filter(isNaN).length>left,want=o.vals.length>1&&!odd?num(o.sum||''):NaN,rest=r2(want-n);
  return {n,left,full,odd,want,rest,bad:!isNaN(want)&&(left?rest<=0:rest!==0)}}
function dimGeo(o){
  const L=Math.hypot(o.b[0]-o.a[0],o.b[1]-o.a[1])||1,u=[(o.b[0]-o.a[0])/L,(o.b[1]-o.a[1])/L],n=[u[1]*o.side,-u[0]*o.side],T=[0,...o.cuts,1];
  return {L,u,n,T,at:t=>[o.a[0]+u[0]*L*t,o.a[1]+u[1]*L*t]};
}
const turnOf=o=>o.kind==='ellipse'&&Math.abs(o.rx-o.ry)<.5?0:o.rot||0; // a circle has no angle, so its dots stay up, down, left and right
const spin=(o,x,y)=>{const c=Math.cos(turnOf(o)),s=Math.sin(turnOf(o));return [o.x+x*c-y*s,o.y+x*s+y*c]};
const outlineOf=o=>o.kind==='poly'?o.pts:o.kind==='rect'?[[-1,-1],[1,-1],[1,1],[-1,1]].map(([i,j])=>spin(o,i*o.rx,j*o.ry)):Array.from({length:72},(_,i)=>spin(o,o.rx*Math.cos(i*Math.PI/36),o.ry*Math.sin(i*Math.PI/36)));
function prims(o,screen){if(o.t==='grp')return items(o).flatMap(x=>prims(x,screen));const P=shapes(o,screen),a=alpha(o);if(a<1)for(const p of P)p.al=a;return P}
// the two ends of a line: '', open, solid, hollow, bar, dot. Older ones only have st (plain / a1 / a2)
const endsOf=o=>[o.e0??(o.st==='a2'?'open':''),o.e1??(o.st==='a1'||o.st==='a2'?'open':'')],ended=o=>endsOf(o).some(Boolean);
function setEnd(o,i,v){const E=endsOf(o);E[i]=v;[o.e0,o.e1]=E;o.st=E[0]&&E[1]?'a2':E[0]||E[1]?'a1':'plain'}
function shapes(o,screen){
  const P=[],ln=(pts,w=o.w||.9,close)=>P.push({k:'l',pts,col:o.col,w,close,sm:o.t==='ink'&&pts.length>2});
  if(o.t==='img')P.push({k:'i',key:o.key,x:o.x,y:o.y,w:o.w,h:o.h,top:o.top});
  else if(o.t==='zoom'){
    const dx=o.tx-o.x,dy=o.ty-o.y,L=Math.hypot(dx,dy);if(L>o.r+4){const u=[dx/L,dy/L],z=Math.min(9,L-o.r),e=[o.tx,o.ty];ln([[o.x+u[0]*o.r,o.y+u[1]*o.r],e]);ln(head(e,[-u[0],-u[1]],z))}
    P.push({k:'z',o});ln(Array.from({length:72},(_,i)=>[o.x+o.r*Math.cos(i*Math.PI/36),o.y+o.r*Math.sin(i*Math.PI/36)]),o.w*1.4,true);
  }else if(o.t==='fill')P.push({k:'f',rings:o.rings,col:o.col});
  else if(o.t==='dim'){
    const g=dimGeo(o),{u,n,T,L,at}=g,ticks=o.st==='tick';ln([at(0),at(1)]);
    if(ticks)T.forEach(t=>{const p=at(t);ln([[p[0]+n[0]*4,p[1]+n[1]*4],[p[0]-n[0]*4,p[1]-n[1]*4]],o.w*1.2)});
    let prev=null,far=ticks?4:3;
    for(let i=0;i<T.length-1;i++){
      const a=at(T[i]),b=at(T[i+1]),len=L*(T[i+1]-T[i]);
      if(!ticks){const z=Math.min(6,len*.35);ln(head(a,u,z));ln(head(b,[-u[0],-u[1]],z))}
      let s=String(o.vals[i]||'')||(screen?'?':'');if(!s)continue;if(o.pre&&!s.startsWith(o.pre))s=o.pre+s; // Ø or R
      const m=tsz(s,o.size),al=Math.abs(u[0])*m.w+Math.abs(u[1])*m.h,ac=Math.abs(n[0])*m.w+Math.abs(n[1])*m.h;
      let c=(T[i]+T[i+1])/2*L,d=(ticks?5:3)+ac/2;
      const last=i===T.length-2;
      if(al+2>len&&last&&i)c=L-len+al/2+1;else if(al+2>len&&!i&&T.length>2)c=len-al/2-1;
      if(prev&&c-al/2<prev.hi+1&&Math.abs(d-prev.d)<ac)d+=ac; // would touch the number before it: one row further out
      prev={hi:c+al/2,d};far=Math.max(far,d+ac/2);
      const p=at(c/L),x=p[0]+n[0]*d-m.w/2,y=p[1]+n[1]*d-m.h/2;
      P.push(...txt(s,x,y,o.size,o.vals[i]?o.col:'#d97400').map(t=>({...t,i})));
    }
    if(o.tot&&o.vals.length>1){ // a second line further out with the sum
      const S=dimSum(o),own=(o.sum||'').trim(),full=own?!S.bad:S.full,s=own||(full?String(S.n):screen?'总?':''),D=far+6,q=t=>{const p=at(t);return [p[0]+n[0]*D,p[1]+n[1]*D]};
      if(s){const m=tsz(s,o.size),e=D+(ticks?5:3)+(Math.abs(n[0])*m.w+Math.abs(n[1])*m.h)/2,p=at(.5);ln([q(0),q(1)]);
        if(ticks)for(const t of [0,1]){const c=q(t);ln([[c[0]+n[0]*4,c[1]+n[1]*4],[c[0]-n[0]*4,c[1]-n[1]*4]],o.w*1.2)}else{ln(head(q(0),u,6));ln(head(q(1),[-u[0],-u[1]],6))}
        P.push(...txt(s,p[0]+n[0]*e-m.w/2,p[1]+n[1]*e-m.h/2,o.size,full||!screen?o.col:'#d97400').map(t=>({...t,i:-1})))}
    }
  }else if(o.t==='door'){
    const [a,b,c,d]=o.q,m=(p,q)=>[(p[0]+q[0])/2,(p[1]+q[1])/2];
    ln(o.dir==='L'?[b,m(a,d),c]:o.dir==='R'?[a,m(b,c),d]:o.dir==='U'?[d,m(a,b),c]:[a,m(d,c),b]);
  }else if(o.t==='shape'){ln(outlineOf(o),o.w,!o.open);P[P.length-1].ds=o.ds}
  else if(o.t==='ink')o.strokes.forEach((s,i)=>{const c=o.cs&&o.cs[i];P.push({k:'l',pts:s,col:c?c[0]:o.col,w:c?c[1]:o.w,ds:c?c[3]:o.ds,sm:(!c||c[2])&&s.length>2})});
  else if(o.t==='line'){
    const E=endsOf(o),n=o.pts.length,dir=(p,q)=>{const l=Math.hypot(q[0]-p[0],q[1]-p[1])||1;return [(q[0]-p[0])/l,(q[1]-p[1])/l]},Q=o.pts.map(p=>[...p]),z=Math.max(2,Math.min(o.hd||6,Math.hypot(o.pts[1][0]-o.pts[0][0],o.pts[1][1]-o.pts[0][1])*(E[0]&&E[1]?.48:.9))),H=[];
    for(const [e,a,b] of [[E[0],0,1],[E[1],n-1,n-2]]){if(!e)continue;const p=o.pts[a],u=dir(p,o.pts[b]),N=[-u[1],u[0]],at=(d,w)=>[p[0]+u[0]*d+N[0]*w,p[1]+u[1]*d+N[1]*w],w=o.w||.9;
      if(e==='open')H.push([head(p,u,z)]);else if(e==='bar')H.push([[at(0,z*.6),at(0,-z*.6)]]);
      else if(e==='dot'){const r=Math.max(w,z*.36);H.push([Array.from({length:20},(_,i)=>at(r+r*Math.cos(i*Math.PI/10),r*Math.sin(i*Math.PI/10))),1,1]);Q[a]=at(r,0)}
      else{const L=z*.95;H.push([[at(L,z*.42),at(w*.5,0),at(L,-z*.42)],1,e==='solid']);Q[a]=at(L,0)}}
    ln(Q);P[P.length-1].ds=o.ds;for(const [pts,close,fl] of H){ln(pts,undefined,!!close);if(fl)P[P.length-1].fl=1}
  }else if(o.t==='text'){
    const m=tsz(o.s,o.size),T=txt(o.s,o.x,o.y,o.size,o.col),cut=o.ko&&o.bg&&o.s.trim();if(o.bg)P.push({k:'f',rings:[rect(o.x-3,o.y-2,m.w+6,m.h+4)],col:o.bg,...(cut?{cut:T}:{})});if(!cut)P.push(...T); // 镂空: the letters are holes in the background
  }else if(o.t==='leg'){ // 部件 } 板材
    const a=tsz(o.left,o.size),b=tsz(o.s,o.size),h=Math.max(a.h,b.h),my=o.y+h/2,x1=o.x+a.w+4,many=o.left.includes('\n'),x2=x1+(many?9:15);
    P.push(...txt(o.left,o.x,my-a.h/2,o.size,o.col));
    if(many){const t=my-a.h/2,e=my+a.h/2;ln([[x1,t],[x1+3,t+1.5],[x1+3.5,t+4],[x1+3.5,my-3.5],[x1+7,my],[x1+3.5,my+3.5],[x1+3.5,e-4],[x1+3,e-1.5],[x1,e]])}
    else{ln([[x1,my-1.6],[x1+9.5,my-1.6]]);ln([[x1,my+1.6],[x1+9.5,my+1.6]]);ln([[x1+7.5,my-4],[x1+11.5,my],[x1+7.5,my+4]])}
    P.push({k:'f',rings:[rect(x2,my-b.h/2-2,b.w+6,b.h+4)],col:o.bg});P.push(...txt(o.s,x2+3,my-b.h/2,o.size,o.col));
  }
  return P;
}
const dstr=(pts,close)=>pts.map((p,i)=>(i?'L':'M')+r2(p[0])+' '+r2(p[1])).join('')+(close?'Z':'');
// handwriting: a curve through the middles of its points
const mid=(a,b)=>[(a[0]+b[0])/2,(a[1]+b[1])/2],lstr=p=>!p.sm?dstr(p.pts,p.close):p.pts.map((q,i,A)=>!i?'M'+r2(q[0])+' '+r2(q[1]):i===A.length-1?'L'+r2(q[0])+' '+r2(q[1]):'Q'+[...q,...mid(q,A[i+1])].map(r2).join(' ')).join('');
let cutN=0;const svgCut=p=>{const id='kc'+(++cutN),[a,,c]=p.rings[0],{cut,...q}=p,at=`x="${r2(a[0])}" y="${r2(a[1])}" width="${r2(c[0]-a[0])}" height="${r2(c[1]-a[1])}"`;return `<mask id="${id}" maskUnits="userSpaceOnUse" ${at}><rect ${at} fill="#fff"/>${cut.map(t=>svgOf({...t,col:'#000'})).join('')}</mask><g mask="url(#${id})">${svgOf(q)}</g>`};
const svgOf=p=>p.cut?svgCut(p):p.k==='z'?zsvg(p.o):p.k==='i'?`<image href="${imgs[p.key]||''}" x="${r2(p.x)}" y="${r2(p.y)}" width="${r2(p.w)}" height="${r2(p.h)}" preserveAspectRatio="none"/>`:p.k==='f'?`<path d="${p.rings.map(r=>dstr(r,1)).join('')}" fill="${p.col}" fill-rule="evenodd"/>`
  :p.k==='l'?`<path d="${lstr(p)}" fill="${p.fl?p.col:'none'}" stroke="${p.col}" stroke-width="${p.w}"${p.ds?` stroke-dasharray="${dashOf(p.ds,p.w).map(r2).map(v=>v||.01).join(' ')}"`:''} stroke-linecap="round" stroke-linejoin="round"/>`
  :`<text x="${r2(p.x)}" y="${r2(p.y)}" font-size="${p.z}" fill="${p.col}" font-family='${FONT}' xml:space="preserve">${esc(p.s)}</text>`;
function bbox(o){
  let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9;const a=(x,y)=>{x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y)};
  for(const p of prims(o,1)){if(p.k==='z'){a(p.o.x-p.o.r,p.o.y-p.o.r);a(p.o.x+p.o.r,p.o.y+p.o.r)}else if(p.k==='i'){a(p.x,p.y);a(p.x+p.w,p.y+p.h)}else if(p.k==='f')p.rings.flat().forEach(q=>a(...q));else if(p.k==='l')p.pts.forEach(q=>a(...q));else{a(p.x,p.y-p.z);a(p.x+tw(p.s,p.z),p.y+p.z*.2)}}
  return {x0,y0,x1,y1};
}
const inRings=(R,x,y)=>{let c=false;for(const r of R)for(let i=0,j=r.length-1;i<r.length;j=i++)if((r[i][1]>y)!==(r[j][1]>y)&&x<(r[j][0]-r[i][0])*(y-r[i][1])/(r[j][1]-r[i][1])+r[i][0])c=!c;return c};
const sd=(p,a,b)=>{const dx=b[0]-a[0],dy=b[1]-a[1],l=dx*dx+dy*dy,t=l?Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/l)):0;return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy)};
function hit(p,skipFill,L=live()){ // topmost mark under p: ink first, then fills
  const tol=(PHONE?14:7)/V.s;let best=null,bd=tol;
  for(const o of L){if(o.t==='fill'||(o.t==='img'&&!o.top))continue;
    for(const q of prims(o,1)){let d=1e9,seg;
      if(q.k==='i'){if(p[0]>q.x&&p[0]<q.x+q.w&&p[1]>q.y&&p[1]<q.y+q.h)d=0}
      else if(q.k==='z'){if(Math.hypot(p[0]-o.x,p[1]-o.y)<o.r)d=0}
      else if(q.k==='l'){for(let i=1;i<q.pts.length;i++)d=Math.min(d,sd(p,q.pts[i-1],q.pts[i]));if(q.close)d=Math.min(d,sd(p,q.pts[q.pts.length-1],q.pts[0]))}
      else if(q.k==='t'){const w=tw(q.s,q.z),m=Math.max(2,(PHONE?8:3)/V.s);if(p[0]>q.x-m&&p[0]<q.x+w+m&&p[1]>q.y-q.z-m&&p[1]<q.y+q.z*.3+m){d=0;seg=q.i}}
      else if(inRings(q.rings,...p))d=0;
      if(d<bd||(d===0&&bd===0)){bd=d;best={o,seg}}}}
  if(best||skipFill)return best;
  for(let i=L.length-1;i>=0;i--)if(L[i].t==='fill'&&inRings(L[i].rings,...p))return {o:L[i]};
  for(let i=L.length-1;i>=0;i--){const q=L[i];if(q.t==='img'&&p[0]>q.x&&p[0]<q.x+q.w&&p[1]>q.y&&p[1]<q.y+q.h)return {o:q}}
  return null;
}
function shift(o,dx,dy){if(o.t==='grp')return items(o).forEach(x=>shift(x,dx,dy));const m=p=>{p[0]+=dx;p[1]+=dy};if(o.rings)o.rings.forEach(r=>r.forEach(m));if(o.strokes)o.strokes.forEach(r=>r.forEach(m));if(o.raw)o.raw.forEach(r=>r.forEach(m));if(o.nice)shift(o.nice,dx,dy);if(o.pts)o.pts.forEach(m);if(o.q)o.q.forEach(m);if(o.a){m(o.a);m(o.b)}if('x' in o){o.x+=dx;o.y+=dy}}

/* ---------- drawing on screen ---------- */
// where along a dimension the point p falls (0–1), pulled onto a drawing line near it; the dimension usually
// sits beside the cabinet, so the lines are looked for on both sides of it
function cutAt(o,p){
  const g=dimGeo(o),along=q=>((q[0]-o.a[0])*g.u[0]+(q[1]-o.a[1])*g.u[1])/g.L,t=along(p),d=Math.abs(g.u[1])<.02?'h':Math.abs(g.u[0])<.02?'v':'';
  if(!det)return t;const q=g.at(t);
  if(!d){const n=det.near(q[0],q[1],4);return n?along(n):t}
  const i=d==='h'?0:1,R=Math.max(.8,10/V.s); // zoomed in, the pull gets finer
  for(let k=0;k<14;k++)for(const s of [-1,1]){const L=det.lines(d,q[1-i]+s*(k*6+1),q[i]-R,q[i]+R,14);if(L.length){L.sort((a,b)=>Math.abs(a.p-q[i])-Math.abs(b.p-q[i]));const r=[...q];r[i]=L[0].p;return along(r)}}
  return t;
}
// [x, y, setter, index of the break point, kind]: no kind = white dot, changes the form; 's' = blue square, whole size; 'r' = blue circle, turns
// Locked marks can't be tapped, moved, changed or deleted; the one just locked stays chosen with its panel open, where the same button lets it go again
const lk=o=>!!o&&items(o).length>0&&items(o).every(x=>x.lock);
function toggleLock(o){if(more2==='ord')more2='';const L=lk(o);for(const x of items(o))if(L)delete x.lock;else x.lock=1;adding=false;commit();drawSel();panel();tip(L?'解锁了':`锁定了，再点一次「解锁」就放开。以后${mouse?'右键点':'长按'}它也能解锁`,L?1500:4500)}
function handles(o){
  if(lk(o))return [];
  const H=[];
  if(o.t==='grp'){const b=bbox(o),g=13/V.s;return [[b.x1+g,b.y1+g,(q,s)=>{const z=s.b,w=z.x1-z.x0,h=z.y1-z.y0,k=Math.max(.08,((q[0]-g-z.x0)*w+(q[1]-g-z.y0)*h)/Math.max(1,w*w+h*h));s.back();items(o).forEach(x=>scaleBy(x,k,z.x0,z.y0))},undefined,'s']]}
  if(o.t==='shape'){
    if(o.star){ // one dot for how fat it is, one to turn it
      const mid=q=>[q.pts.reduce((a,p)=>a+p[0],0)/q.pts.length,q.pts.reduce((a,p)=>a+p[1],0)/q.pts.length],c=mid(o),t=o.pts[0],R=Math.hypot(t[0]-c[0],t[1]-c[1])||1,k=1+26/V.s/R;
      H.push([...o.pts[1],(q,s)=>{const c=mid(s),d=p=>Math.hypot(p[0]-c[0],p[1]-c[1]),k=Math.max(.12,Math.min(.95,d(q)/d(s.pts[0])))*d(s.pts[0])/d(s.pts[1]);o.pts=s.pts.map((p,i)=>i%2?[r2(c[0]+(p[0]-c[0])*k),r2(c[1]+(p[1]-c[1])*k)]:p)}],
        [c[0]+(t[0]-c[0])*k,c[1]+(t[1]-c[1])*k,(q,s)=>{const c=mid(s),a0=Math.atan2(s.pts[0][1]-c[1],s.pts[0][0]-c[0]),a=snapTurn(Math.atan2(q[1]-c[1],q[0]-c[0])+Math.PI/2,.08)-Math.PI/2-a0,C=Math.cos(a),S=Math.sin(a);o.pts=s.pts.map(p=>{const x=p[0]-c[0],y=p[1]-c[1];return [r2(c[0]+x*C-y*S),r2(c[1]+x*S+y*C)]})},undefined,'r'])}
    else if(o.kind==='poly')o.pts.forEach((p,i)=>H.push([...p,q=>{o.pts[i]=SET.level===false?q:lineUp(o,i,q)}]));
    else{const C=o.kind==='rect'?[[-1,-1],[1,-1],[1,1],[-1,1]]:[[-1,0],[1,0],[0,-1],[0,1]]; // the far corner or end stays where it is; pulled past it, the shape opens on the other side
      for(const [i,j] of C)H.push([...spin(o,i*o.rx,j*o.ry),(q,s)=>{const f=spin(s,-i*s.rx,-j*s.ry),c=Math.cos(turnOf(s)),n=Math.sin(turnOf(s)),dx=q[0]-f[0],dy=q[1]-f[1],u=dx*c+dy*n,v=-dx*n+dy*c,gx=u<0?-1:1,gy=v<0?-1:1;
        o.rx=i?Math.max(1.5,Math.abs(u)/2):s.rx;o.ry=j?Math.max(1.5,Math.abs(v)/2):s.ry;const m=spin({x:f[0],y:f[1],rot:turnOf(s)},i?gx*o.rx:0,j?gy*o.ry:0);if(!turnOf(s))o.rot=0;o.x=m[0];o.y=m[1]}]);
      if(o.kind==='rect'||Math.abs(o.rx-o.ry)>.5)H.push([...spin(o,0,-o.ry-26/V.s),(q,s)=>{o.rot=snapTurn(Math.atan2(q[1]-s.y,q[0]-s.x)+Math.PI/2,.08)},undefined,'r']);
}
  }
  if(o.t==='shape'||o.t==='ink'){const b=bbox(o),g=13/V.s; // everything bigger or smaller from the top left corner
    H.push([b.x1+g,b.y1+g,(q,s)=>{const z=bbox(s),w=z.x1-z.x0,h=z.y1-z.y0,k=Math.max(.08,((q[0]-g-z.x0)*w+(q[1]-g-z.y0)*h)/Math.max(1,w*w+h*h)),m=p=>[r2(z.x0+(p[0]-z.x0)*k),r2(z.y0+(p[1]-z.y0)*k)];
      if(s.strokes)o.strokes=s.strokes.map(q=>q.map(m));else if(s.pts)o.pts=s.pts.map(m);else{[o.x,o.y]=m([s.x,s.y]);o.rx=r2(s.rx*k);o.ry=r2(s.ry*k)}},undefined,'s'])}
  if(o.t==='zoom')H.push([o.tx,o.ty,q=>{o.tx=q[0];o.ty=q[1]}],[o.x+o.r*.7071,o.y+o.r*.7071,q=>{o.r=Math.max(15,Math.min(400,Math.hypot(q[0]-o.x,q[1]-o.y)))},undefined,'s']);
  if(o.t==='img')for(const [i,j] of [[.5,0],[1,.5],[.5,1],[0,.5]])H.push([o.x+i*o.w,o.y+j*o.h,(q,s)=>{ // sides: only wider or only taller, the far side stays
    if(j===.5){const f=s.x+(i?0:s.w);o.w=Math.max(8,Math.abs(q[0]-f));o.x=q[0]>f?f:f-o.w}else{const f=s.y+(j?0:s.h);o.h=Math.max(8,Math.abs(q[1]-f));o.y=q[1]>f?f:f-o.h}}]);
  if(o.t==='img')for(const [i,j] of [[0,0],[1,0],[1,1],[0,1]])H.push([o.x+i*o.w,o.y+j*o.h,(q,s)=>{ // corners, the shape kept
    const fx=s.x+(1-i)*s.w,fy=s.y+(1-j)*s.h,k=Math.max(.03,Math.max(Math.abs(q[0]-fx)/s.w,Math.abs(q[1]-fy)/s.h));o.w=s.w*k;o.h=s.h*k;o.x=q[0]>fx?fx:fx-o.w;o.y=q[1]>fy?fy:fy-o.h},undefined,'s']);
  if(o.t==='fill')o.rings.forEach(r=>{if(r.length<=40)r.forEach((p,i)=>H.push([p[0],p[1],q=>{r[i]=q}]))});
  else if(o.t==='line')o.pts.forEach((p,i)=>H.push([...p,q=>{const f=o.pts[1-i],d=ortho(f,q,4),k=d==='h'?0:1;q=[...snapLine(f,q)];if(d&&det){const L=det.lines(d,q[1-k],q[k]-5/V.s,q[k]+5/V.s,8).sort((m,n)=>Math.abs(m.p-q[k])-Math.abs(n.p-q[k]));if(L.length)q[k]=L[0].p}const j=joinAt(q,true);if(j&&SET.level!==false)q=j;o.pts[i]=q}]));
  else if(o.t==='door')o.q.forEach((p,i)=>H.push([...p,q=>{o.q[i]=q}]));
  else if(o.t==='dim'){const g=dimGeo(o);
    for(const e of ['a','b'])H.push([...o[e],(q,s)=>{const f=s[e==='a'?'b':'a'],L0=Math.hypot(s.b[0]-s.a[0],s.b[1]-s.a[1]),lv=ortho(f,q,8);
      if(lv){const t=cutAt(s,q);q=[s.a[0]+(s.b[0]-s.a[0])*t,s.a[1]+(s.b[1]-s.a[1])*t]}else q=snapEnd(f,q);
      const L1=Math.hypot(q[0]-f[0],q[1]-f[1]);if(L1<4)return;
      const c=s.cuts.map(t=>e==='b'?t*L0/L1:1-(1-t)*L0/L1);if(c.some(t=>t<=.005||t>=.995))return; // the break points stay where they are while an end moves
      o[e]=q;o.cuts=c}]);
    o.cuts.forEach((t,i)=>H.push([...g.at(t),q=>{const v=cutAt(o,q),lo=i?o.cuts[i-1]:0,hi=i<o.cuts.length-1?o.cuts[i+1]:1;if(v>lo+.004&&v<hi-.004)o.cuts[i]=v},i]))}
  return H;
}
// Samsung Internet's own dark mode recolours SVG (fills vanish, black turns grey, text turns white) but leaves canvases alone:
// there the marks are painted onto the page canvas itself (?cvd=1 tries it elsewhere)
const CVD=/SamsungBrowser/i.test(navigator.userAgent)||/[?&]cvd=1/.test(location.search);let pdfC=null,hideIds=null;
function compose(){
  if(!CVD||!pdfC||!vp)return;const t=$('cv'),x=t.getContext('2d');x.setTransform(1,0,0,1,0,0);x.globalAlpha=1;x.globalCompositeOperation='source-over';x.drawImage(pdfC,0,0);
  const s=t.width/vp.width;x.setTransform(s,0,0,s,0,0);x.lineCap=x.lineJoin='round';
  const O=list().filter(o=>vis(o)&&!(hideIds&&hideIds.has(o.id))).map(o=>[alpha(o),prims(o,!view).filter(p=>p.k!=='z')]);
  const pass=(f,op)=>{x.globalCompositeOperation=op;for(const [al,P] of O){x.globalAlpha=al;for(const p of P)if(f(p))paintP(x,p)}};
  pass(p=>p.k==='i'&&!p.top,'source-over');pass(p=>p.k==='f','multiply');pass(p=>p.k!=='f'&&(p.k!=='i'||p.top),'source-over');x.globalAlpha=1;x.globalCompositeOperation='source-over'}
function draw(){
  if(!vp)return;const A={i:[],f:[],l:[]};
  for(const o of list())if(vis(o)){const P=prims(o,!view),al=alpha(o);for(const k in A){const a=P.filter(p=>(p.k==='t'||p.k==='z'||p.top?'l':p.k)===k);if(a.length)A[k].push(`<g data-o="${o.id}"${al<1?` opacity="${r2(al)}"`:''}>${a.map(svgOf).join('')}</g>`)}}
  if(CVD){hideIds=null;$('sp').innerHTML=$('sf').innerHTML=draw.sp='';$('si').innerHTML=list().filter(vis).map(o=>{const z=prims(o,!view).filter(p=>p.k==='z');return z.length?`<g data-o="${o.id}">${z.map(svgOf).join('')}</g>`:''}).join('');compose()}
  else{const sp=A.i.join('');if(draw.sp!==sp)$('sp').innerHTML=draw.sp=sp; // pictures only when they changed
  $('sf').innerHTML=A.f.join('');$('si').innerHTML=A.l.join('')}zfresh();drawSel();
  undoBtns();
}
function undoBtns(){
  $('undo').disabled=hp<=0;$('redo').disabled=hp>=hist.length-1;{const [a,b]=document.querySelectorAll('#bar .u');a.disabled=$('undo').disabled;b.disabled=$('redo').disabled}
}
const KB=()=>PHONE?11:9; // half the size of the blue ones
function knob(q,k,o){
  const flip=o.t==='img'&&(q[0]>o.x+o.w/2)!==(q[1]>o.y+o.h/2),at=`transform="translate(${q[0]} ${q[1]}) scale(${(flip?-1:1)*k*KB()/12} ${k*KB()/12})"`;let stem='';if(q[4]==='r'){const t=o.star?o.pts[0]:spin(o,0,-o.ry);stem=`<path d="${dstr([t,[q[0],q[1]]])}" stroke="#1769e0" stroke-width="${1.5*k}"/>`}
  return stem+`<g ${at}>${q[4]==='s'?'<rect x="-12" y="-12" width="24" height="24" rx="6" fill="#1769e0" stroke="#fff" stroke-width="2"/><path d="M-5.5-5.5L5.5 5.5M-5.5-.5V-5.5H-.5M5.5.5V5.5H.5"':'<circle r="12" fill="#1769e0" stroke="#fff" stroke-width="2"/><path d="M5.6 2.6A6.2 6.2 0 1 1 4.4-4.4M5-8V-3.8H.8"'} fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></g>`}
function drawSel(){
  if(PK){$('sh').innerHTML=pickFrame();return}
  if(LP){$('sh').innerHTML=LP.frame();return}
  if(pend){$('sh').innerHTML=`<path d="${dstr(pend,1)}" fill="#e0241b" fill-opacity=".22" stroke="#e0241b" stroke-width="${2/V.s}" stroke-dasharray="${6/V.s} ${4/V.s}"/>`;return ask()}$('ask').hidden=true;
  let h='';const o=selO(),k=1/V.s;
  if(o&&o.t==='grp')for(const x of items(o)){const b=bbox(x);h+=`<rect x="${b.x0-2*k}" y="${b.y0-2*k}" width="${b.x1-b.x0+4*k}" height="${b.y1-b.y0+4*k}" rx="${3*k}" fill="#1769e0" fill-opacity=".1"/>`}
  if(o){const b=bbox(o),m=4*k;h+=`<rect x="${b.x0-m}" y="${b.y0-m}" width="${b.x1-b.x0+2*m}" height="${b.y1-b.y0+2*m}" fill="none" stroke="${lk(o)?'#8a8580':'#1769e0'}" stroke-width="${1.3*k}" stroke-dasharray="${5*k} ${4*k}"/>`;
    if(o.t==='dim'){const g=dimGeo(o),a=g.at(g.T[segI]??0),e=g.at(g.T[segI+1]??1);h+=`<path d="${dstr([a,e])}" stroke="#1769e0" stroke-width="${5*k}" opacity=".45"/>`}
    for(const q of handles(o))h+=q[4]?knob(q,k,o):`<circle cx="${q[0]}" cy="${q[1]}" r="${(PHONE?7:5)*k}" fill="#fff" stroke="#1769e0" stroke-width="${2*k}"/>`}
  $('sh').innerHTML=h;
  if(!o&&$('pan').parentNode===$('pop'))panel();else pop();
}
let shown=1; // the zoom #pg is laid out for; while pinching it is only stretched
let fitS=1; // the zoom that shows the whole page: 100%
function zoomBtn(){const b=$('fit'),t=Math.round(V.s/fitS*100)+'%'+(fitted?'':' ↺');if(b.textContent!==t)b.textContent=t;b.classList.toggle('on',!fitted);const z=$('vz');z.hidden=fitted;z.textContent=t;$('vb').classList.toggle('z',!fitted)}
// change the view and let the page glide there
function glide(f){const a={...V},e=$('pg');e.getAnimations().forEach(q=>q.cancel());f();if(!calm.matches)e.animate([{transform:`translate(${a.x}px,${a.y}px) scale(${a.s/V.s})`},{transform:`translate(${V.x}px,${V.y}px) scale(1)`}],{duration:230,easing:'cubic-bezier(.2,.8,.2,1)'})}
const zoomAt=(x,y,s)=>{const k=s/V.s;V={s,x:x-(x-V.x)*k,y:y-(y-V.y)*k};clampV();place()};
function place(){
  rulerDraw();zoomBtn();hoverSoon();const p=$('pg');if(pinch){p.style.transform=`translate(${V.x}px,${V.y}px) scale(${V.s/shown})`;return}
  const z=V.s!==shown||p.style.width!==vp.width*V.s+'px';if(z){shown=V.s;p.style.width=vp.width*V.s+'px';p.style.height=vp.height*V.s+'px'}
  p.style.transform=`translate(${V.x}px,${V.y}px)`;if(z)drawSel();else pop();refSync(true);if(EY)eyeDraw();clearTimeout(place.t);place.t=setTimeout(paint,220)}
function clampV(){fitted=false;const r=$('stage').getBoundingClientRect(),w=vp.width*V.s,h=vp.height*V.s,m=60;V.x=Math.min(r.width-m,Math.max(m-w,V.x));V.y=Math.min(r.height-m,Math.max(m-h,V.y))}
let fitted=false;
function fit(){fitted=true;const r=$('stage').getBoundingClientRect();V.s=Math.max(.15,Math.min((r.width-16)/vp.width,(r.height-16)/vp.height));fitS=V.s;V.x=(r.width-vp.width*V.s)/2;V.y=(r.height-vp.height*V.s)/2;place()}
let pjob=0,painted=0;
async function render(n,scale){const p=await doc.getPage(n+1),v=p.getViewport({scale}),c=document.createElement('canvas');c.width=Math.round(v.width);c.height=Math.round(v.height);const x=c.getContext('2d',{willReadFrequently:true});x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);await p.render({canvasContext:x,viewport:v,intent:'print'}).promise;return c}
async function paint(){
  if(!doc||!vp)return;const cap=Math.sqrt(12e6/(vp.width*vp.height)),want=Math.min(V.s*(devicePixelRatio||1),cap);if(Math.abs(want-painted)<painted*.1)return;
  // pdf.js drops the hairlines of a picture when it shrinks it: paint at 3 or more, then halve down smoothly
  const j=++pjob,real=Math.min(cap,Math.max(3,want));let c=await render(cur,real);if(j!==pjob)return;
  const W=Math.round(vp.width*want),H=Math.round(vp.height*want),to=(w,h)=>{const n=document.createElement('canvas');n.width=w;n.height=h;const x=n.getContext('2d');x.imageSmoothingQuality='high';x.drawImage(c,0,0,w,h);c=n};
  while(c.width>W*2)to(Math.ceil(c.width/2),Math.ceil(c.height/2));if(c.width!==W)to(W,H);
  painted=want;const t=$('cv');t.width=c.width;t.height=c.height;t.getContext('2d').drawImage(c,0,0);if(CVD){pdfC=c;compose()}
}
async function analyse(){ // find lines and areas on the page shown
  const my=cur,d=doc,S=Math.min(3,Math.sqrt(5e6/(vp.width*vp.height))),c=await render(my,S);if(cur!==my||doc!==d)return;
  det=Detect.make(c,S);const q=document.createElement('canvas');q.width=c.width;q.height=c.height;q.getContext('2d').drawImage(c,0,0);c.width=0;base={c:q,S}} // the copy lives on the graphics chip, for the magnifier
const calm=matchMedia('(prefers-reduced-motion:reduce)');
function leaving(){ // a still picture of the page being left, to slide away
  const o=$('pg'),k=o.cloneNode(true),c=k.querySelector('canvas'),a=$('cv');c.width=a.width;c.height=a.height;if(a.width&&a.height)c.getContext('2d').drawImage(a,0,0);
  for(const e of k.children)e.removeAttribute('id');k.id='';k.className='pgo';k.lastElementChild.remove();k.children[2].style.mixBlendMode='multiply';o.after(k);return k}
async function goPage(n){
  const was=cur,had=vp&&doc,to=Math.max(0,Math.min(pageN-1,n)),my=to,d=doc;
  const v=(await doc.getPage(to+1)).getViewport({scale:1});if(doc!==d)return;
  const dir=had&&goPage.doc===d&&to!==was&&!calm.matches?Math.sign(to-was):0,W=st.clientWidth,x0=V.x,old=dir?leaving():null;goPage.doc=d;
  document.querySelectorAll('.pgo').forEach(e=>{if(e!==old)e.remove()});
  PK=null;$('pick').hidden=true;cur=to;sel=null;pend=null;det=base=null;painted=0;pdfC=null;pjob++;lastInk=null;vp=v;
  for(const s of ['sp','sf','si','sh'])$(s).setAttribute('viewBox',`0 0 ${vp.width} ${vp.height}`);
  here();if(view)viewBar();$('pno').textContent=cur+1+' / '+pageN;$('prev').disabled=!cur;$('next').disabled=cur>=pageN-1;
  const cv=$('cv'),t=tbase[cur];if(t){cv.width=t.c.width;cv.height=t.c.height;cv.getContext('2d').drawImage(t.c,0,0)}else cv.width=cv.width; // the small picture until the sharp one is ready
  draw();panel();fit();if(back2){V={...back2};back2=null;clampV();place()}if(LP)LP.show();clearTimeout(place.t);keepOpen();
  if(dir){ // both pages move together, from where the finger left them
    const T=$('pg').style.transform,o={duration:280,easing:'cubic-bezier(.22,.8,.25,1)'},lag=x0-V.x;
    old.animate([{transform:old.style.transform},{transform:`translate(${x0-dir*W-lag}px,${old.style.transform.match(/,\s*(-?[\d.]+)px/)?.[1]||0}px)`}],{...o,fill:'forwards'}).finished.then(()=>old.remove(),()=>old.remove());
    const a=$('pg').animate([{transform:`translate(${V.x+dir*W+lag}px,${V.y}px)`},{transform:T}],o);
    if(t)await Promise.race([a.finished.catch(()=>{}),new Promise(r=>setTimeout(r,400))]);if(cur!==my||doc!==d)return}
  await paint();if(cur===my&&doc===d&&!view)await analyse();
}

/* ---------- magnifier (touch): the page and its marks around point q, shown above the finger ---------- */
let base=null;
// 虚线 d, 点线 o, 点划线 c: lengths that go with the thickness (the round ends make each piece one thickness longer)
const dashOf=(k,w)=>k==='d'?[w*2+3,w*2+2.5]:k==='o'?[.01,w*2+.8]:k==='c'?[w*3+6,w*2+1.6,.01,w*2+1.6]:[];
const pathOf=p=>p.P||(p.P=new Path2D(p.k==='f'?p.rings.map(a=>dstr(a,1)).join(''):lstr(p)));
/* ---------- magnified details ---------- */
const zcache={}; // id → {sig, url}: the sharp picture now shown
const zsvg=o=>`<clipPath id="zc${o.id}"><circle cx="${r2(o.x)}" cy="${r2(o.y)}" r="${r2(o.r)}"/></clipPath><circle cx="${r2(o.x)}" cy="${r2(o.y)}" r="${r2(o.r)}" fill="#fff"/><image data-z="${o.id}" href="${(zcache[o.id]||{}).url||''}" x="${r2(o.x-o.r)}" y="${r2(o.y-o.r)}" width="${r2(2*o.r)}" height="${r2(2*o.r)}" preserveAspectRatio="none" clip-path="url(#zc${o.id})"/>`;
const zin=(o,L)=>{const h=o.r/o.k;return L.filter(m=>m.t!=='zoom'&&vis(m)).filter(m=>{const b=bbox(m);return b.x1>o.tx-h&&b.x0<o.tx+h&&b.y1>o.ty-h&&b.y0<o.ty+h})}; // marks in the part shown
function paintAll(x,A){for(const p of A)if(p.k==='i'&&!p.top)paintP(x,p);x.globalCompositeOperation='multiply';for(const p of A)if(p.k==='f')paintP(x,p);x.globalCompositeOperation='source-over';for(const p of A)if(p.k!=='f'&&(p.k!=='i'||p.top))paintP(x,p)}
async function zcrop(o,n){ // the part of page n drawn afresh at the magnified size, so lines stay sharp
  const q=Math.min(4,700/o.r),D=Math.round(2*o.r*q),c=document.createElement('canvas');c.width=c.height=D;const x=c.getContext('2d'),s=o.k*q;x.fillStyle='#fff';x.fillRect(0,0,D,D);
  await (await doc.getPage(n+1)).render({canvasContext:x,viewport:(await doc.getPage(n+1)).getViewport({scale:s,offsetX:D/2-o.tx*s,offsetY:D/2-o.ty*s}),intent:'print'}).promise;
  x.setTransform(s,0,0,s,D/2-o.tx*s,D/2-o.ty*s);x.lineCap=x.lineJoin='round';paintAll(x,zin(o,objs[n]||[]).flatMap(m=>prims(m)));return c}
function zfresh(){
  const n=cur,d=doc;for(const o of list())if(o.t==='zoom'&&vis(o)){
    const sig=JSON.stringify([n,o.tx,o.ty,o.k,o.r,lay.op,zin(o,list())]),z=zcache[o.id]||(zcache[o.id]={});if(z.sig===sig)continue;z.sig=sig;
    zcrop(cp(o),n).then(c=>{if(doc!==d||z.sig!==sig)return;z.url=c.toDataURL('image/png');const i=$('si').querySelector(`image[data-z="${o.id}"]`);if(i)i.setAttribute('href',z.url)}).catch(e=>{console.warn(e);z.sig=''})}
}
function zlive(x,o){ // quick version while something is being dragged
  x.save();x.beginPath();x.arc(o.x,o.y,o.r,0,7);x.clip();x.fillStyle='#fff';x.fill();x.translate(o.x,o.y);x.scale(o.k,o.k);x.translate(-o.tx,-o.ty);
  if(base){const h=o.r/o.k,S=base.S,a=Math.max(0,o.tx-h),b=Math.max(0,o.ty-h),c=Math.min(base.c.width/S,o.tx+h),d=Math.min(base.c.height/S,o.ty+h);if(c>a&&d>b)x.drawImage(base.c,a*S,b*S,(c-a)*S,(d-b)*S,a,b,c-a,d-b);
    if(g)paintAll(x,still(g).filter(m=>m.b.x1>o.tx-h&&m.b.x0<o.tx+h&&m.b.y1>o.ty-h&&m.b.y0<o.ty+h).flatMap(m=>m.P).filter(p=>p.k!=='z'))}
  x.restore();
}
function paintP(x,p){if(p.al!==undefined&&p.al<1){const g0=x.globalAlpha;x.globalAlpha=g0*p.al;paintQ(x,p);x.globalAlpha=g0}else paintQ(x,p)}
// the background with the letters cut out, as a picture of its own: k = pixels per point
function cutPic(p,k){const [a,,c]=p.rings[0],w=c[0]-a[0],h=c[1]-a[1];k=Math.min(k,3000/Math.max(w,h));const v=document.createElement('canvas');v.width=Math.max(1,Math.ceil(w*k));v.height=Math.max(1,Math.ceil(h*k));const y=v.getContext('2d');y.setTransform(v.width/w,0,0,v.height/h,-a[0]*v.width/w,-a[1]*v.height/h);y.fillStyle=p.col;y.fillRect(a[0],a[1],w,h);y.globalCompositeOperation='destination-out';for(const t of p.cut)paintQ(y,{...t,col:'#000'});return {v,x:a[0],y:a[1],w,h}}
function paintQ(x,p){if(p.cut){const c=cutPic(p,Math.max(1,Math.abs(x.getTransform().a)));x.drawImage(c.v,c.x,c.y,c.w,c.h);return}if(p.k==='z')return zlive(x,p.o);if(p.k==='i'){const m=picOf(p.key);if(m&&m.complete&&m.naturalWidth)x.drawImage(m,p.x,p.y,p.w,p.h)}else if(p.k==='f'){x.fillStyle=p.col;x.fill(pathOf(p),'evenodd')}else if(p.k==='l'){x.strokeStyle=p.col;x.lineWidth=p.w;if(p.ds)x.setLineDash(dashOf(p.ds,p.w));x.stroke(pathOf(p));if(p.ds)x.setLineDash([]);if(p.fl){x.fillStyle=p.col;x.fill(pathOf(p))}}else{x.font=p.z+'px '+FONT;x.fillStyle=p.col;x.fillText(p.s,p.x,p.y)}}
// what doesn't move during a drag, worked out once
const still=G=>G.still||(G.still=list().filter(o=>vis(o)&&!(G.o&&items(G.o).includes(o))).map(o=>({b:bbox(o),P:prims(o,1)})));
function loupe(q,e){
  const L=$('loupe');if(!q||!base||!g||e.pointerType==='mouse'){L.hidden=true;return}
  const D=devicePixelRatio||1,W=132,z=Math.max(V.s*2.4,4),x=L.getContext('2d'),rw=g.r[2];L.hidden=false;
  if(L.width!==W*D)L.width=L.height=W*D;
  const fx=e.clientX-g.r[0],fy=e.clientY-g.r[1],up=fy-W-44;L.style.transform=`translate(${Math.max(4,Math.min(rw-W-4,up<4?(fx>rw/2?fx-W-50:fx+50):fx-W/2))}px,${Math.max(4,up)}px)`;
  const k=z*D,h=W/2/z,X0=q[0]-h,Y0=q[1]-h,X1=q[0]+h,Y1=q[1]+h,S=base.S;x.setTransform(1,0,0,1,0,0);x.fillStyle='#999';x.fillRect(0,0,L.width,L.height);const dim=lay.base??1;x.setTransform(k,0,0,k,-X0*k,-Y0*k);
  const a=Math.max(0,X0),b=Math.max(0,Y0),c=Math.min(base.c.width/S,X1),d=Math.min(base.c.height/S,Y1);if(c>a&&d>b){if(dim<1){x.fillStyle='#fff';x.fillRect(a,b,c-a,d-b);x.globalAlpha=dim}x.drawImage(base.c,a*S,b*S,(c-a)*S,(d-b)*S,a,b,c-a,d-b);x.globalAlpha=1} // only the piece in view
  x.lineCap=x.lineJoin='round';const A=still(g).filter(o=>o.b.x1>X0&&o.b.x0<X1&&o.b.y1>Y0&&o.b.y0<Y1).flatMap(o=>o.P).concat(g.o?prims(g.o,1):[]);
  for(const p of A)if(p.k==='i'&&!p.top)paintP(x,p);x.globalCompositeOperation='multiply';for(const p of A)if(p.k==='f')paintP(x,p);x.globalCompositeOperation='source-over';for(const p of A)if(p.k!=='f'&&(p.k!=='i'||p.top))paintP(x,p);
  guides(x,g,1/z);
  if(g.pre){x.strokeStyle='#1769e0';x.lineWidth=1.6/z;x.beginPath();x.moveTo(...g.pre[0]);x.lineTo(...g.pre[1]);x.stroke()}
  x.strokeStyle='#e0241b';x.lineWidth=1.2/z;x.beginPath();const m=14/z,n=4/z;for(const [i,j] of [[1,0],[-1,0],[0,1],[0,-1]]){x.moveTo(q[0]+i*n,q[1]+j*n);x.lineTo(q[0]+i*m,q[1]+j*m)}x.stroke();
}
/* ---------- history ---------- */
function commit(light){const s=JSON.stringify(objs);if(s===hist[hp]){if(!light)draw();return}hist=hist.slice(0,hp+1);hist.push(s);if(hist.length>80)hist.shift();hp=hist.length-1;if(light)undoBtns();else draw();refDirty();autosave()}
function step(d){if(hp+d<0||hp+d>=hist.length)return;unpick();pend=null;hp+=d;objs=JSON.parse(hist[hp]);lastInk=null;if(!selO())sel=null;segI=0;draw();refDirty();panel();if(LP)LP.show();autosave()}
const dop=t=>(SET.ops||{})[t]??1; // the opacity a tool draws with
function add(o,copy){window.stat?.('mark add',{type:o.t+(o.kind?' '+o.kind:''),copy:!!copy});if(!copy&&o.op===undefined&&dop(o.t)<1)o.op=dop(o.t);o.id=nid();if(copy)delete o.lock;list().push(o);return o}
function remove(o){objs[cur]=list().filter(x=>x!==o);if(sel===o.id)sel=null}
let full=false,qcol=false,qdim=false,qwid=false,autoFold=false; // beside a mark: all its options or only the short strip; its colour row; palette opened just for this mark
function select(o,seg){if(o?o.t!=='line':tool!=='line')epick=null;if(paged()&&!keepAdd&&!keepLeaf&&(!o||o.id!==sel))more2='';if(!o||o.id!==drawn)drawn=null;if(!keepAdd)adding=false;if(!o||o.id!==sel)full=qcol=qdim=qwid=false;if(!o)dimNext=[];if(!o&&autoFold){autoFold=false;setTimeout(()=>{if(!selO())fold(true)})}if(!o||o.t!=='grp')grp=null;const fresh=o&&o.id!==sel;sel=o?o.id:null;segI=Math.max(0,seg||0);drawSel();panel();if(fresh&&PHONE&&!floats())setTimeout(()=>reveal(true),90)}
let tipT;function tip(s,ms=2800,act){ // the ones that stay long can be closed: a tap anywhere on them
  const t=$('tip'),long=ms>=4000;t.textContent=s;t.hidden=!s;t.classList.toggle('long',long);if(act){const b=document.createElement('button');b.className='act';b.textContent=act[0];b.onclick=e=>{e.stopPropagation();clearTimeout(tipT);t.hidden=true;act[1]()};t.append(b)}if(long){const b=document.createElement('button');b.textContent='✕';b.setAttribute('aria-label','关掉提示');t.append(b)}
  {const d=$('dock').getBoundingClientRect(),a=$('app').getBoundingClientRect();t.style.top=s&&!view&&$('dock').classList.contains('up')&&!$('dock').hidden&&d.top-a.top<108+t.offsetHeight&&d.bottom-a.top>108?d.bottom-a.top+8+'px':''}
  clearTimeout(tipT);if(s&&ms)tipT=setTimeout(()=>t.hidden=true,ms)}
$('tip').onclick=()=>{clearTimeout(tipT);$('tip').hidden=true};

/* ---------- snapping ---------- */
function ortho(a,b,deg=10){const dx=b[0]-a[0],dy=b[1]-a[1],t=Math.tan(deg*Math.PI/180);return Math.abs(dy)<=Math.abs(dx)*t?'h':Math.abs(dx)<=Math.abs(dy)*t?'v':''}
const snapLine=(a,b)=>{const d=ortho(a,b,4);return d==='h'?[b[0],a[1]]:d==='v'?[a[0],b[1]]:b};
// a line drawn by hand: level or upright when it nearly is, its ends on the drawing's lines when they are close
function straight(a,b){
  if(SET.level===false)return [a,b];const d=ortho(a,b,12);if(!d)return [a,b];const i=d==='h'?0:1,c=(a[1-i]+b[1-i])/2,e=p=>{const q=[0,0];q[1-i]=c;q[i]=p[i];if(det){const L=det.lines(d,c,p[i]-4,p[i]+4,8).sort((x,y)=>Math.abs(x.p-p[i])-Math.abs(y.p-p[i]));if(L.length)q[i]=L[0].p}return q};
  const A=e(a),B=e(b);return Math.abs(A[i]-B[i])<3?[a[1-i]===c?a:(i?[c,a[1]]:[a[0],c]),i?[c,b[1]]:[b[0],c]]:[A,B];
}
const snapTurn=(t,tol)=>{const q=Math.PI/4,z=Math.round(t/q)*q;return Math.abs(t-z)<tol?z:t}; // to the nearest 0 / 45 / 90°
// what a loose end near p should join: a corner or end of another mark, a corner in the drawing, else a line passing by
function joinAt(p,corner){
  const R=(PHONE?13:8)/V.s;let b=null,bd=R;const see=q=>{const d=Math.hypot(q[0]-p[0],q[1]-p[1]);if(d<bd){bd=d;b=[q[0],q[1]]}},segs=[];
  for(const o of live()){if(o.t==='line')segs.push([o.pts[0],o.pts[1]]);else if(o.t==='shape'&&o.kind!=='ellipse'||o.t==='door'){const c=o.t==='door'?o.q:outlineOf(o);c.forEach((q,i)=>{if(!o.open||i<c.length-1)segs.push([q,c[(i+1)%c.length]])})}}
  for(const q of segs){see(q[0]);see(q[1])}
  if(det){let X=null,Y=null;for(const k of [3,-3,6,-6]){const a=det.lines('h',p[1]+k,p[0]-R,p[0]+R,6),c=det.lines('v',p[0]+k,p[1]-R,p[1]+R,6);for(const l of a)if(X===null||Math.abs(l.p-p[0])<Math.abs(X-p[0]))X=l.p;for(const l of c)if(Y===null||Math.abs(l.p-p[1])<Math.abs(Y-p[1]))Y=l.p}if(X!==null&&Y!==null&&det.near(X,Y,1.5))see([X,Y])}
  if(b||corner)return b;
  for(const [a,c] of segs){const dx=c[0]-a[0],dy=c[1]-a[1],l=dx*dx+dy*dy;if(l){const t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/l));see([a[0]+dx*t,a[1]+dy*t])}}
  if(!b&&det)b=det.near(p[0],p[1],R);return b}
// a line drawn by hand: level, upright or at 45° when it nearly is, its ends joined to what they nearly touch
function joinLine(a,b,fixA){
  if(SET.level===false)return [a,b];const d=ortho(a,b,fixA?5:12),ea=fixA?null:joinAt(a,true),eb=joinAt(b,true);if(ea&&eb&&Math.hypot(ea[0]-eb[0],ea[1]-eb[1])>3)return [ea,eb]; // both ends at corners: from one to the other
  if(d){const i=d==='h'?0:1;let [A,B]=fixA?[a,snapLine(a,b)]:straight(a,b);if(fixA)B[1-i]=a[1-i];const ca=ea,cb=eb,c=ca||(fixA?null:cb);
    if(c){A=[...A];B=[...B];A[1-i]=B[1-i]=c[1-i];if(ca)A[i]=ca[i]}if(cb&&Math.abs(cb[1-i]-B[1-i])<2.5){B=[...B];B[i]=cb[i]}else if(fixA&&det){const L=det.lines(d,B[1-i],B[i]-7,B[i]+7,8).sort((x,y)=>Math.abs(x.p-B[i])-Math.abs(y.p-B[i]));if(L.length){B=[...B];B[i]=L[0].p}}return [A,B]}
  const A=fixA?a:joinAt(a)||a,t=Math.atan2(b[1]-A[1],b[0]-A[0]),z=snapTurn(t,.1),L=Math.hypot(b[0]-A[0],b[1]-A[1]),e=joinAt(b,true);if(e)return [A,e];
  if(z!==t){const u=[Math.cos(z),Math.sin(z)];let l=L*Math.cos(t-z);if(det){const h=det.along([A[0]+u[0]*(l-7),A[1]+u[1]*(l-7)],[A[0]+u[0]*(l+7),A[1]+u[1]*(l+7)]).map(v=>l-7+v*14).sort((x,y)=>Math.abs(x-l)-Math.abs(y-l));if(h.length)l=h[0]}return [A,[A[0]+u[0]*l,A[1]+u[1]*l]]}
  return [A,joinAt(b)||b]}
// an end goes level with the other one, then onto the closest line across its way
function snapEnd(f,q){
  const d=ortho(f,q,8),R=7;if(d)q=d==='h'?[q[0],f[1]]:[f[0],q[1]];if(!det)return q;
  if(!d)return det.near(q[0],q[1],5)||q;
  const i=d==='h'?0:1,L=det.lines(d,q[1-i],q[i]-R,q[i]+R,8);if(!L.length)return q;
  L.sort((x,y)=>Math.abs(x.p-q[i])-Math.abs(y.p-q[i]));const r=[...q];r[i]=L[0].p;return r;
}
/* letter size of a new mark, per kind (one enlarged heading must not make every later dimension huge): what was set for this page, else
   the mark of that kind last resized or last made here, else anywhere in the file, else the last one used, unless far too big for the sheet */
let tzs={};
const tz=(k=tool)=>{const own=L=>(L||[]).filter(o=>o.t===k&&o.size),s=tzs[k],here=own(objs[cur]),m=s&&s.id&&here.find(o=>o.id===s.id);if(s&&s.p===cur&&!s.id)return s.v;
    const o=m||here.pop()||own(objs.flat()).pop(),v=o?o.size:(SET.sizes||{})[k]||9;return !o&&vp&&v>Math.min(vp.width,vp.height)/25?9:v},
  setTz=(k,v,id)=>{tzs[k]={p:cur,v,id};(SET.sizes=SET.sizes||{})[k]=v;return v};
const newDim=(a,b,cuts,side,st)=>{ // always left→right / top→bottom
  if(a[0]>b[0]+.5||(Math.abs(a[0]-b[0])<=.5&&a[1]>b[1])){[a,b]=[b,a];cuts=cuts.map(t=>1-t).reverse()}
  return {t:'dim',a,b,cuts,vals:Array(cuts.length+1).fill(''),side,st,tot:SET.tot!==false,col:pen('dim'),w:SET.w,size:tz('dim')}};
function chain(dir,L,off,side){ // dim through the found lines, at `off` across
  const p=L.map((l,i)=>i===0?l.lo:i===L.length-1?l.hi:l.p),lo=p[0],hi=p[p.length-1],P=v=>dir==='h'?[v,off]:[off,v];return newDim(P(lo),P(hi),p.slice(1,-1).map(v=>(v-lo)/(hi-lo)),side,'tick')}
function makeDims(a,b){
  if(SET.dimMode==='one'){const q=snapEnd(a,b),p=snapEnd(q,a);if(Math.hypot(q[0]-p[0],q[1]-p[1])<6)return [];return [newDim(p,q,[],1,'arrow')]}
  if(!det)return [];
  const d=ortho(a,b,12),out=[],GAP=11,thin=SET.thin?1.2:4; // panel edges and frames closer than this count as one line
  let x0=Math.min(a[0],b[0]),x1=Math.max(a[0],b[0]),y0=Math.min(a[1],b[1]),y1=Math.max(a[1],b[1]);
  if(!d){ // a box drawn by finger: take the outside of the areas in it
    const sl=slack(),B=det.regionsIn(x0-sl,y0-sl,x1+sl,y1+sl).map(det.box);if(B.length){const X0=Math.min(...B.map(q=>q.x0)),X1=Math.max(...B.map(q=>q.x1)),Y0=Math.min(...B.map(q=>q.y0)),Y1=Math.max(...B.map(q=>q.y1));if((X1-X0)*(Y1-Y0)>.5*(x1-x0)*(y1-y0)){x0=X0;x1=X1;y0=Y0;y1=Y1}}}
  if(d){ // one stroke: every line it crosses
    const i=d==='h'?0:1,at=(a[1-i]+b[1-i])/2,L=det.lines(d,at,(i?y0:x0)-5,(i?y1:x1)+5,14,thin);if(L.length<2)return [];
    const k=L.length>2?1:0,top=L.map(l=>l.a).sort((x,y)=>x-y)[k],bot=L.map(l=>l.b).sort((x,y)=>y-x)[k],before=at<(top+bot)/2;
    out.push(chain(d,L,before?top-GAP:bot+GAP,d==='h'?(before?1:-1):(before?-1:1)));
  }else{ // not level: a box round the cabinet, or a slanted run in a perspective view
    const H=det.linesBox('h',x0-3,y0-3,x1+3,y1+3,thin),W=det.linesBox('v',x0-3,y0-3,x1+3,y1+3,thin);
    if(H.length>1&&W.length>1&&Math.min(x1-x0,y1-y0)>25){
      // above / left unless the other side is clearly emptier (a title above, dimensions already there)
      const cost=o=>{const c=cp(o);c.vals=c.vals.map(()=>'8888');const b=bbox(c);return det.busy(b.x0,b.y0,b.x1,b.y1)+list().reduce((n,m)=>{if(m.t==='fill')return n;const q=bbox(m);return n+(q.x0<b.x1&&q.x1>b.x0&&q.y0<b.y1&&q.y1>b.y0?3000:0)},0)},
        pick=(p,q)=>cost(q)<cost(p)*.95?q:p,h1=H[H.length-1].p,w1=W[W.length-1].p;
      out.push(pick(chain('h',H,W[0].p-GAP,1),chain('h',H,w1+GAP,-1)),pick(chain('v',W,H[0].p-GAP,-1),chain('v',W,h1+GAP,1)));
    }
    else{const t=det.along(a,b).filter(v=>v>=0&&v<=1);if(t.length<2)return [];const P=v=>[a[0]+(b[0]-a[0])*v,a[1]+(b[1]-a[1])*v],lo=t[0],hi=t[t.length-1];out.push(newDim(P(lo),P(hi),t.slice(1,-1).map(v=>(v-lo)/(hi-lo)),1,'tick'))}
  }
  return out;
}
function addCut(o,t){const T=[0,...o.cuts,1];if(T.some(v=>Math.abs(v-t)<.006)||t<=0||t>=1)return false;const i=T.findIndex(v=>v>t)-1;if(o.vals.length===1&&num(o.vals[0])&&!o.sum)o.sum=String(o.vals[0]).trim(); // the length it had is now the total
  o.cuts.splice(i,0,t);o.vals.splice(i,1,'','');segI=i;return true}
function dropCut(o,i){const x=+o.vals[i],y=+o.vals[i+1];o.vals.splice(i,2,o.vals[i]&&o.vals[i+1]&&x&&y?String(r2(x+y)):o.vals[i]||o.vals[i+1]||'');o.cuts.splice(i,1);if(o.vals.length===1&&o.sum){o.vals[0]=o.sum;delete o.sum}segI=Math.min(i,o.vals.length-1)}
// the four corners of an area, for the opening lines
function quad(l){const pts=det.rings(l).sort((a,b)=>b.length-a.length)[0]||[],B=det.box(l),c=[[B.x0,B.y0],[B.x1,B.y0],[B.x1,B.y1],[B.x0,B.y1]];
  return c.map(k=>{let b=k,d=1e9;for(const p of pts){const e=Math.hypot(p[0]-k[0],p[1]-k[1]);if(e<d){d=e;b=p}}return [...b]})}
const slack=()=>(PHONE?8:4)/V.s; // a box drawn a little short still counts
const newZoom=(t,c)=>({t:'zoom',x:c[0],y:c[1],r:SET.zr,tx:t[0],ty:t[1],k:SET.zk,col:pen('zoom'),w:1.2});
const inQ=(o,p)=>inRings([o.q],...p);

/* ---------- pointer ---------- */
const st=$('stage'),pt=e=>{const r=st.getBoundingClientRect();return [(e.clientX-r.left-V.x)/V.s,(e.clientY-r.top-V.y)/V.s]};
/* ---------- the pointer (mouse, or a pen held above the glass) shows what it is about to do ---------- */
const svgCur=(d,x=16,y=16)=>`url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32" fill="none" stroke-linecap="round" stroke-linejoin="round"><g stroke="#fff" stroke-width="4">${d}</g><g stroke="#111" stroke-width="1.7">${d}</g></svg>`)}") ${x} ${y},crosshair`,plus='<path d="M16 6v20M6 16h20"/>';
const CURS={lasso:svgCur('<path d="M9 2v14M2 9h14"/><path d="M19 27c-3-1-4-3-4-5 0-3 3-5 7-5s7 2 7 5-3 5-7 5c-1 0-1 2-3 2" stroke-dasharray="3 2.500"/>',9,9),box:svgCur('<path d="M9 2v14M2 9h14"/><path d="M16 17h13v10H16z" stroke-dasharray="3 2.500"/>',9,9),turn:svgCur('<path d="M25 16a9 9 0 1 1-3-6.700M25.500 4v6h-6"/><path d="M19 12l-6 4 6 4"/>'),door:svgCur('<path d="M9 2v14M2 9h14"/><path d="M17 15h11v14H17zM28 15l-11 7 11 7"/>',9,9),pour:svgCur('<path d="M8 22c-2 3-3 4-3 5a2.500 2.500 0 0 0 5 0c0-1-1-2-2-5z"/><path d="M16 5l11 11-9 9a2 2 0 0 1-3 0l-7-7a2 2 0 0 1 0-3z"/>',8,28)};
let lastHover=null;
function hover(e){
  if(e)lastHover=e.pointerType==='touch'?null:{x:e.clientX,y:e.clientY};const c=$('cur'),h=lastHover,off=()=>{c.hidden=true};if(!h||!vp||view||LP||PK||pend||pinch||(g&&!g.live)){off();if(!g)st.style.cursor='';return}
  const r=st.getBoundingClientRect(),x=h.x-r.left,y=h.y-r.top,p=[(x-V.x)/V.s,(y-V.y)/V.s];
  const brush=tool==='ink'?[SET.inkW,pen(),dop('ink')]:brushing()?[SET.hiW,SET.hi,.6]:tool==='rub'&&(SET.rubMode||'pen')==='pen'?[SET.rubW,'',1]:sld&&tool==='line'?[SET.w,pen(),1]:null;
  if(brush){const d=brush[0]*V.s;st.style.cursor=d<9?'crosshair':'none';c.className=brush[1]?'':'rub';c.innerHTML='';c.style.cssText=`width:${d}px;height:${d}px;transform:translate(${x-d/2}px,${y-d/2}px);${brush[1]?`background:${brush[1]};opacity:${Math.max(.35,brush[2]*.8)}`:''}`;c.hidden=false;return}
  if((tool==='text'||tool==='leg')&&!hit(p,true)){const L=tool==='leg'?legFor(legBg(p)):null;c.className='ghost';c.style.cssText=`font:${tz()*V.s}px/1.22 ${FONT.replace(/"/g,"'")};color:${pen()};transform:translate(${x}px,${y-(L?8:6)*V.s}px)`;c.innerHTML=L?`<span>${esc(L.left)}</span><b>}</b><i style="background:${legBg(p)}">${esc(L.s||'编号')}</i>`:'文字';c.hidden=false;st.style.cursor='crosshair';return}
  off();const m=tool==='sel'?selMode():tool==='rub'?SET.rubMode:'';
  st.style.cursor=tool==='door'?(live().some(o=>o.t==='door'&&inQ(o,p))?CURS.turn:CURS.door):tool==='fill'?(SET.fillMode==='pour'?CURS.pour:SET.fillMode==='box'?CURS.box:''):tool==='sel'&&hit(p,false,live())?'pointer':CURS[m]||(tool==='text'||tool==='leg'?'pointer':'')}
const ptr=new Map();let g=null,pinch=null,lastTap=[0,0],lastKind='';
/* Writing, highlighting and rubbing are painted piece by piece on a canvas over the stage while the pen is down:
   redrawing the whole stroke (or the marks) for every move could not keep up with a pencil. */
const liveC=$('live'),lx=liveC.getContext('2d');let liveOn=false;
function liveClear(){
  const D=devicePixelRatio||1,w=Math.round(st.clientWidth*D),h=Math.round(st.clientHeight*D);if(liveC.width!==w||liveC.height!==h){liveC.width=w;liveC.height=h}else if(liveOn){lx.setTransform(1,0,0,1,0,0);lx.clearRect(0,0,w,h)}
  lx.setTransform(V.s*D,0,0,V.s*D,V.x*D,V.y*D);lx.lineCap=lx.lineJoin='round';lx.globalAlpha=1;lx.setLineDash([]);lx.lineDashOffset=0;liveOn=true;
}
function liveStart(p){
  liveClear();const ink=tool==='ink',rb=tool==='rub';
  lx.strokeStyle=ink?pen():rb?'#8a8580':SET.hi;lx.lineWidth=ink?SET.inkW:rb?SET.rubW:SET.hiW;liveC.style.opacity=ink?dop('ink'):rb?.55:Math.min(.7,dop('fill'));if(rb&&SET.rubMode==='lasso'){lx.strokeStyle='#e0241b';lx.lineWidth=2.5/V.s;liveC.style.opacity=1}if(ink&&SET.dashI){g.dash=1;lx.setLineDash(dashOf(SET.dashI,SET.inkW))}liveTo(p,p);
}
// one picture of a drag: the mark being moved (its own drawing is hidden meanwhile) or the shape being drawn
function liveFrame(){
  liveClear();liveC.style.opacity=1;const k=1/V.s,x=lx,G=g;
  if(G.o){
    if(!G.hid){G.hid=true;draw.sp=null;for(const m of items(G.o))$('pg').querySelectorAll(`[data-o="${m.id}"]`).forEach(n=>n.style.display='none');$('sh').innerHTML='';if(CVD){hideIds=new Set(items(G.o).map(m=>m.id));compose()}}
    const P=prims(G.o,1);x.globalAlpha=.6;for(const p of P)if(p.k==='f')paintP(x,p);x.globalAlpha=1;for(const p of P)if(p.k!=='f')paintP(x,p);
    if(G.h){x.strokeStyle='#1769e0';x.fillStyle='#fff';x.lineWidth=2*k;guides(x,G,k);for(const q of handles(G.o)){x.beginPath();if(q[4]){const R=KB()*k;if(q[4]==='s')x.rect(q[0]-R,q[1]-R,2*R,2*R);else x.arc(q[0],q[1],R,0,7);x.fillStyle='#1769e0';x.fill();x.fillStyle='#fff'}else{x.arc(q[0],q[1],(PHONE?7:5)*k,0,7);x.fill();x.stroke()}}}
  }
  x.strokeStyle='#1769e0';
  if(G.las&&G.pen.length>1){x.save();x.beginPath();G.pen.forEach((q,i)=>x[i?'lineTo':'moveTo'](...q));x.fillStyle='rgba(23,105,224,.08)';x.fill();if(G.las==='box')x.closePath();x.lineWidth=2*k;x.setLineDash([7*k,5*k]);x.stroke();x.restore()}
  if(G.zo)for(const p of prims(G.zo))paintP(x,p);
  if(G.box){const [a,b,f]=G.box;x.lineWidth=1.5*k;if(f){x.globalAlpha=.25;x.fillStyle=f;x.fillRect(a[0],a[1],b[0]-a[0],b[1]-a[1]);x.globalAlpha=1}x.strokeRect(a[0],a[1],b[0]-a[0],b[1]-a[1])}
  if(G.pre){x.lineWidth=2*k;x.beginPath();x.moveTo(...G.pre[0]);x.lineTo(...G.pre[1]);x.stroke()}
}
function liveTo(a,b){if(g&&g.dash){lx.lineDashOffset=g.dlen||0;g.dlen=(g.dlen||0)+Math.hypot(b[0]-a[0],b[1]-a[1])}lx.beginPath();lx.moveTo(a[0],a[1]);lx.lineTo(b[0]+(a===b?.01:0),b[1]);lx.stroke()}
function liveEnd(){requestAnimationFrame(()=>{if(g||!liveOn)return;lx.setTransform(1,0,0,1,0,0);lx.clearRect(0,0,liveC.width,liveC.height);liveOn=false})}
// Safari otherwise holds back or drops quick pencil strokes while it waits for its own gestures
for(const t of ['touchstart','touchmove'])st.addEventListener(t,e=>{if(!e.target.closest('#nav,#rulb,#ruler button')&&e.cancelable) // a prevented touch never becomes a click: every button on the drawing has to be left out here
    e.preventDefault()},{passive:false});
let penDown=null,penUp=-1e9;
// the button is there once a pen has been used on this device
function fingerBtn(){const b=$('fgr');b.hidden=!SET.pen;b.classList.toggle('on',!!SET.finger);b.setAttribute('aria-pressed',!!SET.finger)}
/* Only this switch decides what a finger does. On: it picks marks and moves the page, the pen draws. Off (and wherever no pen
   was ever used): a finger is as good as a pen. The words always follow the tool in hand. */
const fm=()=>!!SET.finger&&!!SET.pen;if(SET.pen&&SET.finger===undefined)SET.finger=true;
const fDoes=()=>tool==='sel'?{lasso:'直接圈选',box:'直接拉框选',tap:'点一下选中'}[selMode()]:tool==='ink'?'直接写和画':tool==='rub'?'直接擦':tool==='fill'?'直接涂色':tool==='dim'?'直接标尺寸':tool==='line'?'直接画线':tool==='zoom'?'直接拉放大图':'点一下就放';
$('fgr').onclick=()=>{SET.finger=!SET.finger;keep();fingerBtn();panel();tip(SET.finger?'手指选择：开。手指点一下选中，拖动移动画面；触控笔照样画':'手指选择：关。手指和笔一样，'+fDoes()+(tool==='text'||tool==='leg'||(tool==='fill'&&SET.fillMode==='pour')||(tool==='sel'&&selMode()==='tap')?'；拖动移动画面':'；移动画面用两指'),3500)};fingerBtn();
st.addEventListener('pointerdown',e=>{
  if(e.target.closest('#nav')||!vp)return;e.preventDefault();
  ctxOff();lastKind=e.pointerType;lastTap=[e.clientX,e.clientY];
  if(penDown!==null&&e.pointerType==='touch')return; // the palm, while the pen is writing
  if(e.pointerType==='touch'&&e.isPrimary&&ptr.size){ptr.clear();pinch=null;if(g){if(g.undo)g.undo();g=null;liveEnd();draw()}place()} // the first finger of a new touch: any other still listed was never reported as lifted
  if(/^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName))document.activeElement.blur();
  if(e.pointerType==='pen'){if(!SET.pen){SET.pen=1;if(SET.finger===undefined){SET.finger=true;tip('侦测到触控笔：笔用来画，手指用来点选和移动画面。想用手指画，点右上的食指按钮',7000)}keep();fingerBtn();setTimeout(()=>{if(!g)panel()},300)}penDown=e.pointerId;if(g&&g.undo&&g.hid){g.undo();draw()}g=null;later=null;if(pinch){pinch=null;place()}for(const k of ptr.keys())ptr.delete(k);pinch=null} // the palm was there first
  try{st.setPointerCapture(e.pointerId)}catch(_){}ptr.set(e.pointerId,[e.clientX,e.clientY]);
  if(ptr.size===2){$('loupe').hidden=true;if(g&&g.live){g=null;liveEnd()}const was=g&&(g.hid||g.mv&&g.undo);if(g&&g.undo)g.undo();g=null;later=null;liveEnd();if(was)draw();const [a,b]=[...ptr.values()];pinch={d:Math.hypot(a[0]-b[0],a[1]-b[1])||1,m:[(a[0]+b[0])/2,(a[1]+b[1])/2],v:{...V},cool:performance.now()<coolEnd};return}
  if(ptr.size>2||pinch)return;
  const p=pt(e),sr=st.getBoundingClientRect();g={p,c:[e.clientX,e.clientY],mv:false,pen:[p],r:[sr.left,sr.top,sr.width]};pressing(g,e);
  const fs=g.fs=fm()&&tool!=='sel'&&e.pointerType==='touch',as=fs?'sel':tool;g.palm=!!SET.pen&&e.pointerType==='touch'&&(e.width>70||e.height>70||performance.now()-penUp<400);if(g.palm&&!fs){clearTimeout(g.pressT);g=null;return} // 手指选择: the pen keeps its tool, a finger picks marks
  if(e.button===1||e.button===2){g.pan={...V};return}
  if(PK){g.pan={...V};g.pk=true;return}
  if(LP){g.pan={...V};g.lp=true;return}
  if(view){g.pan={...V};g.vw=true;g.fit=fitted;return}
  if(as==='sel'&&!g.palm&&((adding&&sel)||addKey(e))){g.add=true;if(selMode()!=='tap'&&!(fm()&&e.pointerType==='touch'))g.las=selMode();else if(e.pointerType==='mouse')g.las='box';else g.pan={...V};return}
  const mine=(fs||tool==='ink')&&selO()&&handles(selO()).some(h=>Math.hypot(h[0]-p[0],h[1]-p[1])<(PHONE?16:9)/V.s);
  if(!mine&&!fs&&(tool==='ink'||(tool==='rub'&&SET.rubMode!=='box')||brushing())){g.live=true;$('ask').hidden=true;if(sel)select(null);if(tool!=='rub'||(SET.rubMode||'pen')==='pen')ruleStart(g,tool==='ink'?SET.inkW:tool==='rub'?SET.rubW:SET.hiW);liveStart(g.pen[0]);return}
  const o=selO();
  if(o){const R=(PHONE?20:9)/V.s;let b=null,bd=R,bi=0;handles(o).forEach((h,i)=>{const d=Math.hypot(h[0]-p[0],h[1]-p[1]);if(d<bd){bd=d;b=h;bi=i}});
    if(b&&o.t==='grp'){g.s={back:snapG(o),b:bbox(o)};g.h=b[2];g.o=o;g.undo=g.s.back;g.hi=bi;g.off=[b[0]-p[0],b[1]-p[1]];g.blue=true;return}
    if(b){const s=cp(o);g.h=b[2];g.ci=b[3];g.s=s;g.o=o;g.undo=()=>Object.assign(o,s);g.hi=bi;g.off=[b[0]-p[0],b[1]-p[1]];g.blue=!!b[4];if(!g.blue)loupe(b,e);return}} // the point keeps its distance from the finger
  if(o&&!lk(o)&&o.t==='grp'&&(as==='sel'||tool==='ink')&&!g.palm){const b=bbox(o),m=8/V.s;if(p[0]>b.x0-m&&p[0]<b.x1+m&&p[1]>b.y0-m&&p[1]<b.y1+m){g.o=o;g.move=true;g.undo=snapG(o);return}}
  if(tool==='sel'&&selMode()!=='tap'&&!(fm()&&e.pointerType==='touch')&&!(o&&o.t!=='grp'&&hit(p,false,[o]))){g.las=selMode();return} // round several marks; the chosen one can still be dragged
  let h=hit(p,as!=='sel');if(o&&h&&h.o!==o&&live().includes(o)){const m=hit(p,false,[o]);if(m)h=m} // the chosen one keeps the drag when others lie over it
  if(h&&(h.o.id===sel&&!(tool==='line'&&drawn===sel)||tool==='sel')&&!g.palm){const G=g;g.o=h.o;g.seg=h.seg;g.s=cp(h.o);g.move=true;g.undo=()=>{const i=list().indexOf(G.o);if(i>=0)list()[i]=G.s}}
  else if(as==='sel')g.pan={...V};
  else if(tool==='text'||tool==='leg'||(tool==='fill'&&SET.fillMode==='pour')){g.pan={...V};g.tap=true} // where a drag would mean nothing: it moves the page, a tap still acts
});
let hovT=0;const hoverSoon=e=>{if(e)lastHover=e.pointerType==='touch'?null:{x:e.clientX,y:e.clientY};if(!hovT)hovT=requestAnimationFrame(()=>{hovT=0;hover()})};
st.addEventListener('pointermove',hoverSoon);st.addEventListener('pointerleave',()=>{lastHover=null;hoverSoon()});st.addEventListener('pointerup',hoverSoon);
st.addEventListener('pointermove',e=>{
  if(!ptr.has(e.pointerId))return;ptr.set(e.pointerId,[e.clientX,e.clientY]);
  if(pinch&&ptr.size>=2){soon(pinchTo);return}
  if(!g)return;if(!g.far&&Math.hypot(e.clientX-g.c[0],e.clientY-g.c[1])>7){g.far=true;clearTimeout(g.pressT)}
  if(g.live){ // the fast way: no layout reads, no redraw
    if(g.shape){const G=g,q=[(e.clientX-G.r[0]-V.x)/V.s,(e.clientY-G.r[1]-V.y)/V.s];if(!G.go&&Math.hypot(q[0]-G.from[0],q[1]-G.from[1])*V.s<10)return;if(!G.go){G.go=true;G.from=q}soon(()=>{if(g===G)shapeDrag(G,q)});return}
    const E=e.getCoalescedEvents?e.getCoalescedEvents():[],P=g.pen;g.mv=true;resting(g,e);
    for(const c of E.length?E:[e]){const q=rulePt(g,[(c.clientX-g.r[0]-V.x)/V.s,(c.clientY-g.r[1]-V.y)/V.s]),l=P[P.length-1];if(q[0]===l[0]&&q[1]===l[1])continue;liveTo(l,q);P.push(q)}
    return}
  if(g.las)for(const c of e.getCoalescedEvents&&e.getCoalescedEvents().length?e.getCoalescedEvents():[e])g.pen.push([(c.clientX-g.r[0]-V.x)/V.s,(c.clientY-g.r[1]-V.y)/V.s]);
  if(!g.mv&&Math.hypot(e.clientX-g.c[0],e.clientY-g.c[1])<(PHONE?8:4))return;g.mv=true;
  const ev={clientX:e.clientX,clientY:e.clientY,pointerType:e.pointerType};soon(()=>moveTo(ev));
});
// a pencil reports faster than the screen draws: only the newest position is worked out, once per picture
let later=null,ticking=false;
function soon(f){later=f;if(ticking)return;ticking=true;requestAnimationFrame(()=>{ticking=false;const t=performance.now();if(perf.last)perf.gap.push(t-perf.last);perf.last=t;flush();perf.work.push(performance.now()-t)})}
let perf={last:0,gap:[],work:[]},speed=''; // how the last drag went, shown in 设定
function perfEnd(){const a=x=>x.reduce((p,c)=>p+c,0)/x.length;if(perf.gap.length>2)speed=Math.round(1000/a(perf.gap))+' fps，每格计算 '+a(perf.work).toFixed(1)+' ms，最慢一格 '+Math.round(Math.max(...perf.gap))+' ms';perf={last:0,gap:[],work:[]}}
function flush(){const f=later;later=null;if(f)f()}
function pinchTo(){
  if(!pinch||ptr.size<2)return;
  if(pinch.off)return;
  if(!pinch.go){ // fingers never land quite still: nothing moves until they mean it (more so just after an undo, when another tap is likely), then it starts from here without a jump
    const [a,b]=[...ptr.values()],d=Math.hypot(a[0]-b[0],a[1]-b[1])||1,m=[(a[0]+b[0])/2,(a[1]+b[1])/2];if(Math.abs(d-pinch.d)<(pinch.cool?30:8)&&Math.hypot(m[0]-pinch.m[0],m[1]-pinch.m[1])<(pinch.cool?36:8))return;pinch={d,m,v:{...V},go:true,flat:Math.abs(d-pinch.d)<Math.hypot(m[0]-pinch.m[0],m[1]-pinch.m[1])*1.3};return}
  const [a,b]=[...ptr.values()],r=st.getBoundingClientRect(),m=[(a[0]+b[0])/2,(a[1]+b[1])/2],d=Math.hypot(a[0]-b[0],a[1]-b[1])||1;
  // sliding with two fingers: the gap between them always trembles a little, and that mustn't zoom; a clear spread or squeeze does, from where it is now
  if(pinch.flat&&Math.abs(d-pinch.d)>Math.max(22,pinch.d*.16))pinch={d,m,v:{...V},go:true};
  beforeKb=null;const s=pinch.flat?pinch.v.s:Math.max(.15,Math.min(12,pinch.v.s*d/pinch.d)),k=s/pinch.v.s;
  V={s,x:m[0]-r.left-(pinch.m[0]-r.left-pinch.v.x)*k,y:m[1]-r.top-(pinch.m[1]-r.top-pinch.v.y)*k};clampV();place();
}
function moveTo(e){
  if(!g)return;
  if(g.pan){beforeKb=null;V.x=g.pan.x+e.clientX-g.c[0];V.y=g.pan.y+(g.vw&&g.fit?0:e.clientY-g.c[1]);clampV();if(g.vw&&g.fit)fitted=true;place();return} // a swipe between whole pages isn't a zoom
  const p=[(e.clientX-g.r[0]-V.x)/V.s,(e.clientY-g.r[1]-V.y)/V.s];$('pop').hidden=$('ask').hidden=true;
  if(g.h){g.h([p[0]+g.off[0],p[1]+g.off[1]],g.s);liveFrame();if(!g.blue){const H=handles(g.o),q=[p[0]+g.off[0],p[1]+g.off[1]],d=h=>Math.hypot(h[0]-q[0],h[1]-q[1]);let h=H[g.hi];if(g.o.t==='shape'&&g.o.kind!=='poly'||g.o.t==='img')for(const x of H)if(!x[4]&&d(x)<d(h)-.5)h=x;loupe(h,e)}return} // turned inside out, the dot under the finger is another one
  if(g.las){if(g.las==='box')g.pen=rect(g.p[0],g.p[1],p[0]-g.p[0],p[1]-g.p[1]);liveFrame();return}
  if(g.move&&g.o.t==='grp'){g.undo();shift(g.o,p[0]-g.p[0],p[1]-g.p[1]);liveFrame();return}
  if(g.move){const i=list().indexOf(g.o),o=cp(g.s);let dx=p[0]-g.p[0],dy=p[1]-g.p[1];
    if(o.t==='dim'){const n=dimGeo(o).n,d=dx*n[0]+dy*n[1],al=Math.hypot(dx-n[0]*d,dy-n[1]*d);if(al<12/V.s||al<Math.abs(d)*.35){dx=n[0]*d;dy=n[1]*d}} // keep facing what it measures
    shift(o,dx,dy);list()[i]=o;g.o=o;liveFrame();return}
  g.q=p;let at=null;
  if(tool==='rub')g.box=[g.p,p,'#e0241b'];
  else if(tool==='fill'&&SET.fillMode==='pour'){}
  else if(tool==='fill'||tool==='door')g.box=[g.p,p,tool==='fill'?SET.hi:'#1769e0'];
  else if(tool==='dim'){at=SET.dimMode==='one'?snapEnd(g.p,p):p;g.pre=[g.p,at];g.box=SET.dimMode==='chain'&&!ortho(g.p,p,12)?[g.p,p]:null}
  else if(tool==='zoom')g.zo=newZoom(g.p,p);
  else if(tool==='line'){g.pre=ruleLine(g.p,p)||joinLine(g.p,p);at=g.pre[1]}
  liveFrame();if(at)loupe(at,e);
}
// what lies inside the loop, by more than half. Writing made in one go is one mark: only the strokes inside are taken, as a mark of their own
function lasso(poly,more){
  if(poly.length<3)return;const I=q=>inRings([poly],...q),half=A=>A.filter(I).length>A.length/2,S=[],seg=L=>L.slice(1).flatMap((b,i)=>{const a=L[i],n=Math.max(1,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/3));return Array.from({length:n},(_,k)=>[a[0]+(b[0]-a[0])*(k+.5)/n,a[1]+(b[1]-a[1])*(k+.5)/n])}),grid=(x,y,w,h)=>Array.from({length:25},(_,i)=>[x+w*(i%5+.5)/5,y+h*((i/5|0)+.5)/5]);
  for(const o of [...live()]){
    if(o.t==='ink'&&o.strokes.length>1){const yes=o.strokes.map(q=>half(q.length>1?seg(q):q)),n=yes.filter(Boolean).length;if(!n)continue;if(n===o.strokes.length){S.push(o);continue}
      const k={...cp(o),id:nid(),strokes:cp(o.strokes.filter((_,i)=>yes[i]))};if(o.cs){k.cs=cp(o.cs.filter((_,i)=>yes[i]));o.cs=o.cs.filter((_,i)=>!yes[i])}o.strokes=o.strokes.filter((_,i)=>!yes[i]);delete o.nice;delete k.nice;list().splice(list().indexOf(o)+1,0,k);S.push(k);continue}
    const A=prims(o,1).flatMap(q=>q.k==='l'?seg(q.close?[...q.pts,q.pts[0]]:q.pts):q.k==='f'?q.rings.flat():q.k==='i'?grid(q.x,q.y,q.w,q.h):q.k==='z'?grid(q.o.x-q.o.r*.7,q.o.y-q.o.r*.7,q.o.r*1.4,q.o.r*1.4):grid(q.x,q.y-q.z,tw(q.s,q.z),q.z));if(A.length&&half(A))S.push(o)}
  lastInk=null;draw();if(more)addSel(S);else caught(S);if(!S.length)tip('圈里没有标注',1500)}
function up(e){
  if(e.pointerId===penDown){penDown=null;penUp=performance.now()}if(!ptr.has(e.pointerId))return;flush();ptr.delete(e.pointerId);
  if(pinch&&pinch.go&&!pinch.off&&ptr.size===1&&!view){const c=[...ptr.values()][0],q=st.getBoundingClientRect();pinch=null;place();g={p:[0,0],c:[...c],mv:true,far:true,pen:[],r:[q.left,q.top,q.width],pan:{...V}};return} // one finger up: the other carries on moving the page
  if(pinch){if(!ptr.size){pinch=null;place();if(view&&V.s<fitS*1.08)glide(fit)}return}
  perfEnd();const G=g;g=null;$('loupe').hidden=true;if(!G)return;if(!G.mv)drawn=null;liveEnd();if(e.type==='pointercancel'&&!(G.live&&G.mv)){if(G.undo)G.undo();draw();return}
  if(G.hid)draw();
  if(G.pk){if(!G.mv){unpick();const U=under(G.p);if(U.length>1)choose(U,G.c);else if(U.length)select(U[0])}return}
  if(G.vw){
    const dx=e.clientX-G.c[0],dy=e.clientY-G.c[1],W=st.clientWidth,H=st.clientHeight;
    if(!G.mv){ // one tap: the bar; two: closer, or the whole page again
      const t=performance.now(),b=G.c;if(viewTap&&t-viewTap.t<320&&Math.hypot(b[0]-viewTap.x,b[1]-viewTap.y)<40){clearTimeout(viewTap.id);viewTap=null;return glide(()=>fitted?zoomAt(b[0]-G.r[0],b[1]-G.r[1],fitS*2.5):fit())}
      viewTap={t,x:b[0],y:b[1],id:setTimeout(()=>{viewTap=null;if(!REF)$('vw').classList.toggle('off')},330)};return}
    const pw=vp.width*V.s,ph=vp.height*V.s,ok=t=>t>=0&&t<pageN;
    if(G.fit){const t=Math.abs(dx)>55&&Math.abs(dx)>Math.abs(dy)*1.4?cur-Math.sign(dx):cur;if(t!==cur&&ok(t))goPage(t);else glide(fit);return}
    const R=W-(V.x+pw),L=V.x,side=Math.abs(dx)>Math.abs(dy);if(side&&dx<0&&R>70&&ok(cur+1))return void goPage(cur+1);if(side&&dx>0&&L>70&&ok(cur-1))return void goPage(cur-1); // pulled on past the edge
    const x=pw<=W?(W-pw)/2:Math.min(0,Math.max(W-pw,V.x)),y=ph<=H?(H-ph)/2:Math.min(0,Math.max(H-ph,V.y));if(x!==V.x||y!==V.y)glide(()=>{V.x=x;V.y=y;place()});return}
  if(G.lp){if(!G.mv&&LP&&e.type!=='pointercancel')LP.tap(G.p);return}
  if(G.add&&!G.mv){if(e.type==='pointercancel')return;clearTimeout(G.pressT);const h=hit(G.p,false);if(h)return addSel([h.o],true);if(adding){adding=false;panel();tip('加选结束了，选中的还在',1800)}return}
  if(edgeOf&&!G.mv&&e.type!=='pointercancel'&&pickEdge(G.p))return;
  if(G.pan){if(!G.mv&&e.type!=='pointercancel'){if(G.fs){if(!G.palm){const U=under(G.p);if(U.length>1)choose(U,G.c);else select(U[0]||null)}}else if(tool==='sel')select(null);else if(G.tap)tapped(G.p)}return}
  clearTimeout(G.holdT);clearTimeout(G.pressT);if(G.live)ruleEnds(G);if(tool==='ink'&&G.live)return G.shape?shaped(G):inked(G);if(tool==='rub'&&!G.fs)return rub(G);if(brushing()&&!G.fs)return brush(G);
  if(G.las){if(G.mv)return lasso(G.pen,G.add);const U=under(G.p);return U.length>1?choose(U,G.c):select(U[0]||null)}
  if(G.o&&G.o.t==='grp'){if(G.mv){commit();return select(G.o)}if(G.h)return;const U=under(G.p);return U.length>1?choose(U,G.c):select(U[0]||null)}
  if(G.h){if(G.mv){if(G.o.t==='zoom'){SET.zr=r2(G.o.r);keep()}return commit()}
    if(G.ci!==undefined){dropCut(G.o,G.ci);commit();panel();tip('断点已去掉（可以撤销）')}return}
  if(G.move){if(G.mv){commit();select(G.o,segI);return}
    const o=G.o,U=under(G.p);if(U.length>1&&!(o.id===sel&&o.t==='dim'))return choose(U,G.c);
    if(o.t==='dim'&&o.id===sel&&G.seg===undefined){ // a tap on the line of the chosen dimension: a break point there
      if(addCut(o,cutAt(o,G.p))){commit();panel();drawSel();return tip('加了断点，可以拖动；点一下断点就去掉')}}
    select(o,G.seg??(o.id===sel?segI:0));if(G.seg===-1)focT();else if(G.seg!==undefined)foc(segI);return}
  if(G.mv)dragged(G);else tapped(G.p);
}
st.addEventListener('pointerup',up);st.addEventListener('pointercancel',up);
st.addEventListener('contextmenu',e=>{e.preventDefault();const k=e.pointerType||lastKind;if((k==='mouse'||(k!=='touch'&&!PHONE))&&vp&&!view&&!LP&&!PK&&!e.target.closest('#nav'))ctxOpen(e.clientX,e.clientY)});
/* The mouse wheel: where the pointer shows a size (brush, eraser, text about to be put down) or is on the chosen mark, it turns that size;
   with Ctrl, and everywhere else, it zooms. SET.whZoom swaps the two. Touchpads slide and pinch as before. */
const CT=/Mac|iPhone|iPad/.test(navigator.platform)?'⌘':'Ctrl';
const bySize=o=>lk(o)?null:o.t==='text'||o.t==='leg'?['z','大小',o.size+' pt']:/^(line|shape|ink|door)$/.test(o.t)?['w','粗细',r2(o.w||.9)]:null;
const toolSize=()=>tool==='ink'?['i','粗细',SET.inkW]:brushing()?['hw','粗细',SET.hiW]:tool==='rub'&&(SET.rubMode||'pen')==='pen'?['rw','大小',SET.rubW]:tool==='line'?['t','粗细',r2(SET.w)]:tool==='text'||tool==='leg'?['sz','大小',tz()+' pt']:null;
// what a size change at this spot is about: true = the chosen mark, false = the tool in hand, null = nothing
function sizeAt(p){const o=selO();if(o&&bySize(o)&&(toolSize()||(hit(p,true)||{}).o===o))return true; // the panel shows the chosen mark's size: that is the one to turn, also while its text is still empty
  if(!toolSize())return null;return (tool==='text'||tool==='leg')&&hit(p,true)?null:false}
function turnSize(mark,up){
  const o=selO();if(mark&&(!o||!bySize(o)))return;const a=(mark?bySize(o):toolSize())[0]+(up?'+':'-'),h0=hp,now=performance.now();
  {const b=document.createElement('button');b.hidden=true;b.dataset.a=a;P.append(b);b.click();b.remove()}
  if(mark&&turnSize.id===o.id&&now-turnSize.t<900&&hp===h0+1&&hp>1){hist.splice(hp-1,1);hp--;undoBtns()}turnSize.id=mark?o.id:null;turnSize.t=now;
  const q=mark?bySize(selO()):toolSize(),c=$('whb'),h=lastHover;if(!h)return;const b=st.getBoundingClientRect();SET.whN=(SET.whN||0)+1;keep();
  c.innerHTML=`<b>${q[1]} ${q[2]}</b>`+(SET.whN<60&&!SET.whZoom?`<small>${CT} + 滚轮：缩放页面</small>`:'');c.hidden=false;c.style.transform=`translate(${Math.max(6,Math.min(b.width-c.offsetWidth-6,h.x-b.left+18))}px,${Math.max(6,Math.min(b.height-c.offsetHeight-6,h.y-b.top-c.offsetHeight-14))}px)`;
  clearTimeout(turnSize.h);turnSize.h=setTimeout(()=>c.hidden=true,1300)}
// a computer with a touch screen calls itself a touch device (PHONE): what counts for the mouse's own things is that one is being used
let mouse=!PHONE;if(!mouse){const f=e=>{if(e.pointerType!=='mouse')return;mouse=true;removeEventListener('pointermove',f,true);removeEventListener('pointerdown',f,true);rulerDraw();if(vp&&!g&&!typing())panel()};addEventListener('pointermove',f,true);addEventListener('pointerdown',f,true)}
const whHint=()=>!mouse?'':`<div class="l wh">${SET.whZoom?`${CT} + 滚轮：调大小　滚轮：缩放页面`:`滚轮：调大小　${CT} + 滚轮：缩放页面`}</div>`;
let wh={t:-1e9,m:null,n:0}; // one turn stays with what it began on, even when that shrinks away from under the pointer
st.addEventListener('wheel',e=>{e.preventDefault();if(!vp)return;const r=st.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top,dy=e.deltaY*(e.deltaMode===1?33:1),C=e.ctrlKey||e.metaKey,notch=Math.abs(dy)>=50&&!e.deltaX&&!e.shiftKey;
  if(notch&&!view&&!LP&&!PK&&!pend&&!e.target.closest('#nav')&&C===!!SET.whZoom){lastHover={x:e.clientX,y:e.clientY};const now=performance.now();
    if(now-wh.t>700||wh.k!==tool+sel)wh={m:g?null:sizeAt([(x-V.x)/V.s,(y-V.y)/V.s]),k:tool+sel};wh.t=now;if(wh.m!==null){if(!g)turnSize(wh.m,dy<0);return}}
  if(C||notch){const s=Math.max(.15,Math.min(12,V.s*Math.exp(-dy*(e.ctrlKey&&Math.abs(dy)<50?.01:.0016)))),k=s/V.s;V={s,x:x-(x-V.x)*k,y:y-(y-V.y)*k}}else{V.x-=e.deltaX||(e.shiftKey?dy:0);V.y-=e.shiftKey?0:dy}clampV();place()},{passive:false});

/* Two fingers tapped = undo, three = redo. Only a real tap counts: down together, up again at once, hardly moved, no palm
   (wide contact, or a pen that just wrote). It acts when the first finger lifts, not the last. The tiny zoom it may have caused is put back. */
let coolEnd=0; // until then two fingers are expected to tap again, not to zoom
{let q=null,penT=-1e9;const on=new Map();
  st.addEventListener('pointerdown',e=>{if(e.target.closest('#nav'))return;const t=performance.now();if(e.pointerType==='pen'){penT=t;q=null;return}if(e.pointerType!=='touch'||view||SET.taps===false)return;
    if(e.isPrimary)on.clear(); // one that was never reported as lifted
    if(!on.size)q={t,n:0,ok:t-penT>500,cool:t<coolEnd,V:{...V},fit:fitted};on.set(e.pointerId,[e.clientX,e.clientY]);if(!q)return;q.n++;if(t-q.t>Math.max(260,(SET.tapMs||500)*.55)||q.n>3||e.width>110||e.height>110||penDown!==null)q.ok=false;
    for(const p of on.values())if(Math.hypot(p[0]-e.clientX,p[1]-e.clientY)>560)q.ok=false});
  st.addEventListener('pointermove',e=>{if(e.pointerType==='pen'&&e.buttons)penT=performance.now();const p=on.get(e.pointerId);if(p&&q&&Math.hypot(p[0]-e.clientX,p[1]-e.clientY)>(q.cool?30:22))q.ok=false});
  const end=e=>{if(!on.delete(e.pointerId))return;const Q=q;q=null;if(!Q||!Q.ok||Q.n<2||e.type==='pointercancel'||performance.now()-Q.t>(SET.tapMs||500))return;
    on.clear();if(pinch)pinch.off=true;
    coolEnd=performance.now()+(SET.coolMs??1000);later=null;V=Q.V;fitted=Q.fit;place();const d=Q.n===2?-1:1;if(hp+d<0||hp+d>=hist.length)return tip(d<0?'没有可以撤销的了':'没有可以重做的了',1500);step(d);tip(d<0?'撤销':'重做',1200)};
  st.addEventListener('pointerup',end);st.addEventListener('pointercancel',end)}
/* Long press on an empty spot: paste, picture or text right there. It needs a finger that hasn't moved, while 停住变形状 needs
   a stroke already drawn; a pen that writes never opens it. Right click does the same. */
let ctxAt=null,picAt=null;
function ctxOff(){$('ctx').hidden=true}
const lockedAt=p=>list().filter(o=>vis(o)&&o.lock&&hit(p,false,[o])).pop();
function ctxOpen(cx,cy,hint){
  const e=$('ctx'),a=$('app').getBoundingClientRect(),r=st.getBoundingClientRect();ctxAt=[(cx-r.left-V.x)/V.s,(cy-r.top-V.y)/V.s];if(ctxAt[0]<0||ctxAt[1]<0||ctxAt[0]>vp.width||ctxAt[1]>vp.height)return;
  const K=lockedAt(ctxAt);e.innerHTML=(K?`<button data-x="unlock">${pic(UNL)}解锁这个（${esc(kindOf(K)).slice(0,14)}）</button>`:'')+`<button data-x="paste"${clip?'':' disabled'}>${pic(BI.paste)}${clip?'贴上（'+esc(kindOf(clip)).slice(0,14)+'）':'贴上（先复制一个标注）'}</button><button data-x="text">${pic('<path d="M5 6V4h14v2M12 4v16M9 20h6"/>')}加文字</button><button data-x="pic">${pic('<path d="M3 5h18v14H3zM4 17l5-5 4 4 3-3 4 4"/>')}插入图片</button>${PHONE?'<button data-x="cam">'+pic('<path d="M4 8h4l2-3h4l2 3h4v11H4z"/><circle cx="12" cy="13" r="3"/>')+'拍照</button>':''}${hint?'<small>按鼠标右键会更快打开</small>':''}`;e.hidden=false;
  e.style.left=Math.max(8,Math.min(a.width-e.offsetWidth-8,cx-a.left-e.offsetWidth/2))+'px';const up=cy-a.top-e.offsetHeight-26;e.style.top=(up>60?up:Math.min(a.height-e.offsetHeight-8,cy-a.top+26))+'px';try{navigator.vibrate&&navigator.vibrate(12)}catch(_){}}
$('ctx').onclick=e=>{const b=e.target.closest('button');if(!b)return;const k=b.dataset.x,p=ctxAt;ctxOff();
  if(k==='unlock'){const o=lockedAt(p);if(!o)return;delete o.lock;tool='sel';commit();return select(o)}
  if(k==='paste'){const n=cp(clip),q=bbox(n);shift(n,p[0]-(q.x0+q.x1)/2,p[1]-(q.y0+q.y1)/2);tool='sel';addCopy(n)}
  else if(k==='text'){tidy();tool='text';const o=add({t:'text',x:p[0],y:p[1]-6,s:'',size:tz('text'),col:pen('text'),bg:''});select(o);openFull();draw();const i=$('tx');if(i){i.focus({preventScroll:true});setTimeout(()=>reveal(),400)}}
  else{picAt=p;$(k).click()}};
function pressing(G,e){ // started with every single touch; moving or a second finger ends it
  if(view||LP||PK||pend||(e.pointerType==='mouse'&&e.button)||(e.pointerType==='pen'&&tool!=='sel'))return;const x=e.clientX,y=e.clientY;
  G.pressT=setTimeout(()=>{if(g!==G||G.far||ptr.size!==1||G.h||(G.live&&G.shape)||under(G.p).length)return;g=null;later=null;liveEnd();ctxOpen(x,y,e.pointerType==='mouse')},SET.pressMs||600)}
const paintFill=(rings,flat=SET.hiFlat)=>{const n=add({t:'fill',rings:rings.map(r=>r.map(p=>p.map(r2))),col:SET.hi});return flat?flatIn(n):n};
// 重叠不加深 for areas: a box joins the same colour it overlaps; a cell (整格) keeps only the part not coloured yet, so it can still be tapped off on its own
function flatIn(n){
  const b=bbox(n),T=live().filter(o=>o!==n&&o.t==='fill'&&o.col===n.col&&(o.op??1)===(n.op??1)&&(()=>{const q=bbox(o);return q.x0<b.x1&&q.x1>b.x0&&q.y0<b.y1&&q.y1>b.y0})());if(!T.length)return n;
  if(SET.fillMode==='auto'){let R=n.rings;for(const o of T){R=cutOut(R,o.rings);if(!R.length)break}n.rings=R;return n}
  const R=joinPaint([...T.map(o=>o.rings),n.rings],null,0);if(R.length){T.forEach(remove);n.rings=R}return n}
// 填色, the paint bucket: the closed area round a point, with the user's own lines counting as edges too
let bucketD={};
function bucket(p){
  const M=SET.pourOwn===false?[]:list().filter(o=>vis(o)&&o.t!=='fill'&&o.t!=='zoom'&&o.t!=='dim').flatMap(o=>prims(o)).filter(q=>q.k==='l'),sig=cur+JSON.stringify(M);
  if(bucketD.sig!==sig||bucketD.base!==base)bucketD={sig,base,d:{}};
  let got=null;for(const gap of [0,1.2,3]){
    if(got&&(!M.length||gap>1.2))break; // a ring with a small gap inside a closed door: the ring is meant, not the door
    if(!bucketD.d[gap]){const S=Math.min(base.S,2.5),c=document.createElement('canvas');c.width=Math.round(vp.width*S);c.height=Math.round(vp.height*S);const x=c.getContext('2d',{willReadFrequently:true});x.imageSmoothingQuality='high';x.drawImage(base.c,0,0,c.width,c.height);
      x.setTransform(S,0,0,S,0,0);x.lineCap=x.lineJoin='round';for(const q of M)paintP(x,{...q,P:null,ds:'',al:1,col:'#000',w:Math.max(q.w,1)});bucketD.d[gap]=Detect.make(c,S,gap)}
    const D=bucketD.d[gap],l=D.region(...p);if(l){const R=D.rings(l);if(!got||areaR(R)<areaR(got)*.6)got=R}}
  return got}
// the page's lines with the user's own shapes, lines and pictures of lines among them, for 开门 and 尺寸
let ownD={};
function withOwn(){
  if(!base||!det)return det;const M=live().filter(o=>o.t==='shape'||o.t==='line').flatMap(o=>prims(o)).filter(q=>q.k==='l');if(!M.length)return det;
  const sig=cur+JSON.stringify(M);if(ownD.sig!==sig||ownD.base!==base){const S=Math.min(base.S,2.5),c=document.createElement('canvas');c.width=Math.round(vp.width*S);c.height=Math.round(vp.height*S);const x=c.getContext('2d',{willReadFrequently:true});x.imageSmoothingQuality='high';x.drawImage(base.c,0,0,c.width,c.height);
    x.setTransform(S,0,0,S,0,0);x.lineCap=x.lineJoin='round';for(const q of M)paintP(x,{...q,P:null,ds:'',al:1,col:'#000',w:Math.max(q.w,1)});ownD={sig,base,d:Detect.make(c,S)}}
  return ownD.d}
const areaR=R=>Math.abs(R.reduce((n,q)=>{let a=0;for(let i=0;i<q.length;i++){const b=q[(i+1)%q.length];a+=q[i][0]*b[1]-b[0]*q[i][1]}return n+a/2},0));
function pour(p){
  if(!base)return tip('还在分析图纸，请稍等一下');const R=bucket(p);if(!R||!R.length)return tip('这里没有闭合，会漏出去。把缺口画起来，或用「方框」「荧光笔」');
  const A=areaR(R),same=live().filter(o=>o.t==='fill'&&inRings(o.rings,...p)).reverse().find(o=>Math.abs(areaR(o.rings)-A)<A*.12);
  if(same){if(same.col===SET.hi)remove(same);else same.col=SET.hi;sel=null;commit();return panel()}
  const n=paintFill(R,false),b=bbox(n);for(const o of live())if(o!==n&&o.t==='fill'){const q=bbox(o);if(q.x0<b.x1&&q.x1>b.x0&&q.y0<b.y1&&q.y1>b.y0){const k=cutOut(o.rings,n.rings);if(k.length)o.rings=k;else remove(o)}} // paint replaces what was there
  sel=null;commit()}
function cutOut(rings,by){
  let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9;for(const p of rings.flat()){x0=Math.min(x0,p[0]);y0=Math.min(y0,p[1]);x1=Math.max(x1,p[0]);y1=Math.max(y1,p[1])}x0-=1;y0-=1;x1+=1;y1+=1;
  const S=Math.min(4,Math.sqrt(9e6/((x1-x0)*(y1-y0)))),c=document.createElement('canvas');c.width=Math.ceil((x1-x0)*S);c.height=Math.ceil((y1-y0)*S);const x=c.getContext('2d',{willReadFrequently:true}),P=q=>new Path2D(q.map(a=>dstr(a,1)).join(''));
  x.setTransform(S,0,0,S,-x0*S,-y0*S);x.fill(P(rings),'evenodd');x.globalCompositeOperation='destination-out';x.fill(P(by),'evenodd');return Detect.outline(c,S,x0,y0).map(q=>q.map(p=>p.map(r2)))}
if(!/^(auto|pour|box|pen)$/.test(SET.fillMode))SET.fillMode='auto';
const brushing=()=>tool==='fill'&&SET.fillMode==='pen';
// repaint an area at 4 pixels a point, let f change it, and take its outline again
function redo(rings,pts,w,f){
  let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9;for(const p of (rings||[pts]).flat()){x0=Math.min(x0,p[0]);y0=Math.min(y0,p[1]);x1=Math.max(x1,p[0]);y1=Math.max(y1,p[1])}
  const S=4,m=(rings?0:w/2)+1;x0-=m;y0-=m;x1+=m;y1+=m;const c=document.createElement('canvas');c.width=Math.ceil((x1-x0)*S);c.height=Math.ceil((y1-y0)*S);const x=c.getContext('2d',{willReadFrequently:true});
  x.setTransform(S,0,0,S,-x0*S,-y0*S);const P=new Path2D((rings||[]).map(r=>dstr(r,1)).join(''));x.fill(P,'evenodd');
  x.globalCompositeOperation=f;x.lineWidth=w;x.lineCap=x.lineJoin='round';x.stroke(new Path2D(dstr(pts.length>1?pts:[pts[0],[pts[0][0]+.01,pts[0][1]]])));
  return Detect.outline(c,S,x0,y0).map(r=>r.map(p=>p.map(r2)));
}
function brush(G){ // the highlighter pen; a stroke meant to be level comes out level
  let p=G.pen;const a=p[0],b=p[p.length-1],d=ortho(a,b,10),i=d==='h'?1:0;if(!G.raw&&d&&Math.hypot(b[0]-a[0],b[1]-a[1])>15&&p.every(q=>sd(q,a,b)<4)){const m=p.reduce((t,q)=>t+q[i],0)/p.length;p=[[...a],[...b]];p[0][i]=p[1][i]=m}
  if(SET.hiFlat){ // 重叠不加深: the stroke joins the same colour it touches, as one area, so nothing lies twice
    const xs=p.map(q=>q[0]),ys=p.map(q=>q[1]),m=SET.hiW/2+1,X0=Math.min(...xs)-m,X1=Math.max(...xs)+m,Y0=Math.min(...ys)-m,Y1=Math.max(...ys)+m;
    const T=live().filter(o=>o.t==='fill'&&o.col===SET.hi&&(o.op??1)===dop('fill')&&(()=>{const b=bbox(o);return b.x0<X1&&b.x1>X0&&b.y0<Y1&&b.y1>Y0})());
    if(T.length){const R=joinPaint(T.map(o=>o.rings),p,SET.hiW);if(R.length){const k=T[0];k.rings=R;for(const o of T.slice(1))remove(o)}commit();return drawSel()}}
  const R=redo(null,p,SET.hiW,'source-over');if(R.length)add({t:'fill',rings:R,col:SET.hi});commit();drawSel();
}
// the areas and the new stroke painted as one, and its outline taken again
function joinPaint(sets,pts,w){
  let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9;for(const q of [...sets.flat(2),...(pts||[])]){x0=Math.min(x0,q[0]);y0=Math.min(y0,q[1]);x1=Math.max(x1,q[0]);y1=Math.max(y1,q[1])}const m=w/2+1;x0-=m;y0-=m;x1+=m;y1+=m;
  const S=Math.min(4,Math.sqrt(1.6e7/((x1-x0)*(y1-y0)))),c=document.createElement('canvas');c.width=Math.ceil((x1-x0)*S);c.height=Math.ceil((y1-y0)*S);const x=c.getContext('2d',{willReadFrequently:true});
  x.setTransform(S,0,0,S,-x0*S,-y0*S);for(const R of sets)x.fill(new Path2D(R.map(a=>dstr(a,1)).join('')),'evenodd');
  if(pts){x.lineWidth=w;x.lineCap=x.lineJoin='round';x.stroke(new Path2D(dstr(pts.length>1?pts:[pts[0],[pts[0][0]+.01,pts[0][1]]])))}return Detect.outline(c,S,x0,y0).map(q=>q.map(p=>p.map(r2)))}
let pend=null; // an area marked for rubbing, waiting for 擦掉
function unpend(){if(pend){pend=null;drawSel()}}
function ask(){ // the two buttons beside it
  const e=$('ask');e.hidden=!pend||!vp||!!pinch||!!(g&&g.mv);if(e.hidden)return;const a=$('app').getBoundingClientRect(),r=st.getBoundingClientRect(),X=pend.map(q=>q[0]*V.s+V.x+r.left-a.left),Y=pend.map(q=>q[1]*V.s+V.y+r.top-a.top),w=e.offsetWidth,h=e.offsetHeight,t=Math.min(...Y),b=Math.max(...Y),lo=$('top').offsetHeight+52,d=$('dock').hidden?null:$('dock').getBoundingClientRect(),hi=(d&&!$('dock').classList.contains('up')?d.top-a.top:a.height)-h-8;
  e.style.left=Math.max(8,Math.min(a.width-w-8,(Math.min(...X)+Math.max(...X))/2-w/2))+'px';e.style.top=Math.max(lo,Math.min(hi,b+14<=hi?b+14:t-h-14))+'px'}
function rub(G){
  if(pend&&!G.mv&&!G.sure)return unpend();
  if(!G.mv){const h=hit(G.p,true);if(h&&h.o.t!=='ink'){remove(h.o);commit();panel();return tip('删掉了（可以撤销）')}}
  const how=SET.rubMode||'pen';let poly=null;
  if(how==='box'){if(!G.mv||!G.q)return;const a=G.p,b=G.q;poly=[a,[b[0],a[1]],b,[a[0],b[1]]]}else if(how==='lasso'){poly=G.pen;if(poly.length<4)return}
  const p=poly||G.pen,R=poly?4:SET.rubW/2,near=poly?q=>inRings([poly],...q):q=>{for(let i=0;i<p.length;i++)if(sd(q,p[Math.max(0,i-1)],p[i])<R)return true;return false},rx=p.map(q=>q[0]),ry=p.map(q=>q[1]),X0=Math.min(...rx)-R,X1=Math.max(...rx)+R,Y0=Math.min(...ry)-R,Y1=Math.max(...ry)+R;let n=0,gone=0;
  if(poly&&areaR([poly])<4)return;
  if(poly&&SET.rubAsk!==false&&!G.sure){pend=poly;return drawSel()}
  pend=null;
  for(const o of live()){
    const b=bbox(o);if(o.t!=='fill'&&o.t!=='ink'){ // the rest can't be cut: it goes when it lies in the area
      if(poly&&[[b.x0,b.y0],[b.x1,b.y0],[b.x1,b.y1],[b.x0,b.y1],[(b.x0+b.x1)/2,(b.y0+b.y1)/2]].filter(near).length>=4){remove(o);gone++}continue}
    if(b.x1<X0||b.x0>X1||b.y1<Y0||b.y0>Y1)continue;
    if(o.t==='fill'){const r=poly?cutOut(o.rings,[poly]):redo(o.rings,p,SET.rubW,'destination-out');n++;if(r.length)o.rings=r;else remove(o)}
    else{const out=[],cs=[];for(let si=0;si<o.strokes.length;si++){const s=o.strokes[si],put=q=>{out.push(q);if(o.cs)cs.push(o.cs[si])}; // cut the handwriting where the rubber passed
        const f=[s[0]];for(let i=1;i<s.length;i++){const k=Math.ceil(Math.hypot(s[i][0]-s[i-1][0],s[i][1]-s[i-1][1])/(R/2));for(let j=1;j<=k;j++)f.push([r2(s[i-1][0]+(s[i][0]-s[i-1][0])*j/k),r2(s[i-1][1]+(s[i][1]-s[i-1][1])*j/k)])}
        if(!f.some(near)){put(s);continue}n++;let c=[];for(const q of f){if(near(q)){if(c.length>1)put(c);c=[]}else c.push(q)}if(c.length>1)put(c)}
      if(out.length){o.strokes=out;if(o.cs)o.cs=cs}else remove(o)}}
  sel=null;commit();draw();
  if(!poly&&G.mv&&!n){const T=new Set();for(let i=0;i<p.length;i+=3)for(const o of under(p[i]))if(o.t!=='ink'&&o.t!=='fill'&&(o.t!=='img'||o.top))T.add(o.id); // 形状, lines, dimensions, words: whole or not at all
    const A=list().filter(o=>T.has(o.id));if(A.length)tip((A.length>1?A.length+' 个标注':'「'+kindOf(A[0]).slice(0,10)+'」')+'不能只擦一部分，只能整个删掉',6000,['删掉',()=>{let k=0;for(const o of A){const q=list().find(x=>x.id===o.id);if(q){remove(q);k++}}commit();draw();panel();tip('删掉了 '+k+' 个（可以撤销）')}])}
  if(poly)tip(n||gone?'擦掉了（可以撤销）':'这一块没有可以擦的标注');
}
/* Dimensions for a shape or line, only when asked: what = w, h, wh or l. They sit outside it, empty, the first ready to type in. */
let dimNext=[];
function measure(o,what){
  const mk=(a,b,out)=>{const L=Math.hypot(...out)||1,g=11/L,d=newDim([a[0]+out[0]*g,a[1]+out[1]*g],[b[0]+out[0]*g,b[1]+out[1]*g],[],1,'tick'),n=dimGeo(d).n;if(n[0]*out[0]+n[1]*out[1]<0)d.side=-1;return d},D=[];
  if(o.t==='line'){const [a,b]=o.pts,u=[b[0]-a[0],b[1]-a[1]];let n=[u[1],-u[0]];if(n[1]>0||(n[1]===0&&n[0]>0))n=[-n[0],-n[1]];D.push(mk(a,b,n))}
  else{let q;if(o.kind==='poly'){const b=bbox(o);q=[[b.x0,b.y0],[b.x1,b.y0],[b.x1,b.y1],[b.x0,b.y1]]}else q=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([i,j])=>spin(o,i*o.rx,j*o.ry));const v=(a,b)=>[a[0]-b[0],a[1]-b[1]];if(what.includes('w'))D.push(mk(q[0],q[1],v(q[0],q[3])));if(what.includes('h'))D.push(mk(q[0],q[3],v(q[0],q[1])))}
  if(Array.isArray(what)){D.length=0;const c=outlineOf(o),n=c.length;let A=0;c.forEach((p,i)=>{const q=c[(i+1)%n];A+=p[0]*q[1]-q[0]*p[1]});for(const i of what){const a=c[i],b=c[(i+1)%n],z=A>0?1:-1;D.push(mk(a,b,[(b[1]-a[1])*z,(a[0]-b[0])*z]))}}
  if(what==='dia'){const d=mk([o.x-o.rx,o.y-o.ry],[o.x+o.rx,o.y-o.ry],[0,-1]);d.pre='Ø';D.splice(0,9,d)}if(what==='rad'){const d=newDim([o.x,o.y],[o.x+o.rx,o.y],[],1,'arrow');d.pre='R';D.splice(0,9,d)}
  D.forEach(d=>add(d));commit();dimNext=D.slice(1).map(d=>d.id);more2='';qdim=false;select(D[0]);foc(0)}
const measRow=o=>o.t==='line'?R(B('d2-l','加长度')):o.kind==='ellipse'&&Math.abs(o.rx-o.ry)<.5?R(B('d2-dia','直径 Ø'),B('d2-rad','半径 R')):R(B('d2-w','总宽'),B('d2-h','总高'),B('d2-wh','宽和高'),o.star||o.kind==='ellipse'?'':B('d2-pick','点选一条边')+B('d2-all','每条边'));
let edgeOf=null; // the shape whose sides are being tapped to get a dimension
function pickEdge(p){
  const o=list().find(q=>q.id===edgeOf);if(!o||tool!=='sel'){edgeOf=null;return false}
  const c=outlineOf(o),n=c.length;let b=-1,d=24/V.s;c.forEach((q,i)=>{const e=o.open&&i===n-1?1e9:sd(p,q,c[(i+1)%n]);if(e<d){d=e;b=i}});if(b<0||list().some(q=>q.t==='dim'&&sd(p,q.a,q.b)<d)){edgeOf=null;return false} // a dimension nearer to the finger than any side was meant
  measure(o,[b]);return true}
function nextDim(){const id=dimNext.shift(),o=id&&list().find(q=>q.id===id);if(!o)return false;select(o);foc(0);return true}
/* Hold still at the end of a stroke and it becomes the shape it was meant as: line, circle / oval, square / rectangle,
   other polygon. What isn't clearly one of these stays as written (null). */
/* Puts a polygon straight: sides within tol of level or upright made so, corners nearly level with or above each other
   lined up, and a tip between two lined-up corners put in the middle. */
function squared(P,tol,open){
  const C=P.map(p=>[...p]),n=C.length,D=Math.hypot(Math.max(...C.map(p=>p[0]))-Math.min(...C.map(p=>p[0])),Math.max(...C.map(p=>p[1]))-Math.min(...C.map(p=>p[1])));let any=false;
  for(let t=0;t<2;t++)for(let k=0;k<(open?n-1:n);k++){const p=C[k],q=C[(k+1)%n],a=Math.abs(Math.atan2(q[1]-p[1],q[0]-p[0])),i=Math.min(a,Math.PI-a)<tol?1:Math.abs(a-Math.PI/2)<tol?0:-1;if(i>=0){p[i]=q[i]=(p[i]+q[i])/2;any=true}}
  if(!any)return C; // a tilted shape keeps its angles
  const gap=tol>.2?.1:.065,side=k=>Math.hypot(C[k][0]-C[(k+1)%n][0],C[k][1]-C[(k+1)%n][1]);
  for(const i of [0,1]){const O=C.map((_,k)=>k).sort((a,b)=>C[a][i]-C[b][i]);let G=[O[0]];const end=()=>{if(G.length>1){const old=G.map(k=>C[k][i]),m=(old[0]+old[old.length-1])/2;G.forEach(k=>C[k][i]=m);if(C.some((_,k)=>side(k)<D*.02))G.forEach((k,j)=>C[k][i]=old[j])}}; // never folds a short step away
    for(const k of O.slice(1)){if(C[k][i]-C[G[0]][i]<D*gap)G.push(k);else{end();G=[k]}}end()}
  for(let k=open?1:0;k<(open?n-1:n);k++){const p=C[(k+n-1)%n],v=C[k],q=C[(k+1)%n];for(const i of [0,1]){const L=Math.abs(p[1-i]-q[1-i]),m=(p[1-i]+q[1-i])/2;if(Math.abs(p[i]-q[i])<.01&&Math.abs(v[i]-p[i])>.01&&Math.abs(v[1-i]-m)<L*(tol>.2?.2:.13))v[1-i]=m}}
  return C.map(p=>p.map(r2))}
// dashed lines while a corner is dragged: what it is level with or above, or that it is midway between its neighbours. k = one screen pixel
function guides(x,G,k){
  const o=G.o;if(!o||o.kind!=='poly'||o.star||!G.h||!G.mv||!o.pts[G.hi]||SET.level===false)return;
  const n=o.pts.length,v=o.pts[G.hi],p=o.pts[(G.hi+n-1)%n],q=o.pts[(G.hi+1)%n],b=bbox(o),lo=[b.x0,b.y0],hi=[b.x1,b.y1];x.save();x.lineCap='butt';
  const line=(a,c)=>{for(const [col,w,d] of [['rgba(255,255,255,.5)',2.6,[]],['#e6007e',1.8,[6*k,4*k]]]){x.strokeStyle=col;x.lineWidth=w*k;x.setLineDash(d);x.beginPath();x.moveTo(...a);x.lineTo(...c);x.stroke()}};
  for(const i of [0,1]){const j=1-i,L=o.pts.filter((z,m)=>m!==G.hi&&Math.abs(z[i]-v[i])<.02),mid=!L.length&&!(o.open&&(!G.hi||G.hi===n-1))&&Math.abs((p[i]+q[i])/2-v[i])<.02&&Math.abs(p[i]-q[i])>1;if(!L.length&&!mid)continue;
    const m=mid?[lo[j],hi[j],v[j]]:[...L.map(z=>z[j]),v[j]],a=[...v],c=[...v];a[j]=Math.min(...m)-16*k;c[j]=Math.max(...m)+16*k;line(a,c);
    if(mid){const t=[...v];t[j]=v[j]+(v[j]>(lo[j]+hi[j])/2?1:-1)*22*k;x.setLineDash([]);x.font=`600 ${13*k}px ${FONT}`;x.textAlign=i?(t[0]>v[0]?'left':'right'):'center';x.textBaseline='middle';x.lineWidth=4*k;x.lineJoin='round';x.strokeStyle='#fff';x.fillStyle='#e6007e';x.strokeText('正中',...t);x.fillText('正中',...t)}}
  x.restore()}
const lineUp=(o,i,q)=>{const n=o.pts.length,t=8/V.s,a=o.pts[(i+n-1)%n],b=o.pts[(i+1)%n];return [0,1].map(k=>{const c=[...o.pts.filter((_,j)=>j!==i).map(p=>p[k]),...(o.open&&(!i||i===n-1)?[]:[(a[k]+b[k])/2])].sort((x,y)=>Math.abs(x-q[k])-Math.abs(y-q[k]))[0];return Math.abs(c-q[k])<t?c:q[k]})}; // a dragged corner catches level with, above or midway between the others
// a star, drawn round its outline or in one go with crossing lines: going round, the distance to the middle rises and falls the same number of times
function starOf(Q,cx,cy){
  const N=Q.length,d0=Q.map(p=>Math.hypot(p[0]-cx,p[1]-cy)),d=d0.map((v,i)=>(d0[(i+N-1)%N]+v+d0[(i+1)%N])/3),big=Math.max(...d),s=d.indexOf(big),T=[],V=[];let up=false,hi=s,lo=s;
  for(let j=1;j<=N;j++){const i=(s+j)%N;if(up){if(d[i]>d[hi])hi=i;if(d[i]<d[hi]-big*.2){T.push(hi);up=false;lo=i}}else{if(d[i]<d[lo])lo=i;if(d[i]>d[lo]+big*.2){V.push(lo);up=true;hi=i}}}
  if(up)T.push(hi);const k=T.length;if(k<4||k>8||V.length!==k)return null;
  const x=T.reduce((a,i)=>a+Q[i][0],0)/k,y=T.reduce((a,i)=>a+Q[i][1],0)/k,far=i=>Math.hypot(Q[i][0]-x,Q[i][1]-y),R=T.reduce((a,i)=>a+far(i),0)/k,r=V.reduce((a,i)=>a+far(i),0)/k;
  if(T.some(i=>Math.abs(far(i)/R-1)>.3)||V.some(i=>far(i)>R*(k===4?.55:.68)))return null;
  const st=2*Math.PI/k,A=T.map(i=>Math.atan2(Q[i][1]-y,Q[i][0]-x)).sort((a,b)=>a-b);let t=Math.atan2(A.reduce((q,a)=>q+Math.sin(a*k),0),A.reduce((q,a)=>q+Math.cos(a*k),0))/k;
  if(A.some((a,i)=>{const g=i?a-A[i-1]:a-A[k-1]+2*Math.PI;return g<st*.55||g>st*1.45}))return null;
  const off=t+Math.PI/2-Math.round((t+Math.PI/2)/st)*st;if(Math.abs(off)<Math.min(.2,st*.3))t-=off; // nearly upright: one point straight up
  let q=r/R;if(k===5&&Math.abs(q-.382)<.14)q=.382; // the usual five pointed one
  return {t:'shape',kind:'poly',star:k,pts:Array.from({length:2*k},(_,i)=>{const a=t+i*st/2,l=i%2?R*q:R;return [r2(x+l*Math.cos(a)),r2(y+l*Math.sin(a))]})}}
// straight pieces with corners between them, not closed: a U, an L, steps. Curves are left alone: their bends aren't sharp
function openPoly(P,D){
  const cut=(a,b,t)=>{let m=0,d=t;for(let i=a+1;i<b;i++){const e=sd(P[i],P[a],P[b]);if(e>d){d=e;m=i}}return m?[...cut(a,m,t),...cut(m,b,t).slice(1)]:[a,b]},dir=(a,b)=>Math.atan2(b[1]-a[1],b[0]-a[0]),diff=(a,b)=>Math.abs(Math.atan2(Math.sin(a-b),Math.cos(a-b)));
  const at=cut(0,P.length-1,D*.055),len=(a,b)=>Math.hypot(P[a][0]-P[b][0],P[a][1]-P[b][1]);
  for(let go=true;go&&at.length>2;){go=false;for(let k=1;k<at.length-1;k++){if(diff(dir(P[at[k-1]],P[at[k]]),dir(P[at[k]],P[at[k+1]]))<.42||len(at[k],at[k+1])<D*.1||(k===1&&len(at[0],at[1])<D*.1)){at.splice(k,1);go=true;break}}}
  const n=at.length;if(n<3||n>12)return null;
  const S=at.slice(1).map((e,k)=>{const b=at[k],M=[],A=P[b],Z=P[e],l=len(b,e);for(let i=b;i<=e;i++){const t=((P[i][0]-A[0])*(Z[0]-A[0])+(P[i][1]-A[1])*(Z[1]-A[1]))/l/l;if(t>.18&&t<.82)M.push(P[i])}if(M.length<3)M.splice(0,9,A,[(A[0]+Z[0])/2,(A[1]+Z[1])/2],Z);
    const x=M.reduce((t,p)=>t+p[0],0)/M.length,y=M.reduce((t,p)=>t+p[1],0)/M.length;let a=0,c=0,g=0;for(const p of M){a+=(p[0]-x)**2;c+=(p[1]-y)**2;g+=(p[0]-x)*(p[1]-y)}let t=Math.atan2(2*g,a-c)/2;if(diff(t,dir(A,Z))>Math.PI/2)t+=Math.PI;return {x,y,t,l}});
  const on=(s,p)=>{const u=[Math.cos(s.t),Math.sin(s.t)],d=(p[0]-s.x)*u[0]+(p[1]-s.y)*u[1];return [s.x+u[0]*d,s.y+u[1]*d]},C=[on(S[0],P[0])];
  for(let k=1;k<n-1;k++){const a=S[k-1],b=S[k],q=Math.sin(b.t-a.t),v=P[at[k]];if(Math.abs(q)<.15)return null;
    // sharp? the direction just before and just after the corner must already differ by most of the whole turn
    const near=(i,st,l)=>{let a1=null;for(;i>=0&&i<P.length;i+=st){const d=Math.hypot(P[i][0]-v[0],P[i][1]-v[1]);if(!a1&&d>l*.1)a1=P[i];if(d>l*.4)return [a1,P[i]]}return null},w=Math.min(a.l,b.l),B1=near(at[k],-1,w),F=near(at[k],1,w);
    if(B1&&F&&diff(dir(B1[1],B1[0]),dir(F[0],F[1]))<diff(a.t,b.t)*.68)return null;
    const t=((b.x-a.x)*Math.sin(b.t)-(b.y-a.y)*Math.cos(b.t))/q,c=[a.x+Math.cos(a.t)*t,a.y+Math.sin(a.t)*t];C.push(Math.hypot(c[0]-v[0],c[1]-v[1])>D*.2?v:c)}
  C.push(on(S[n-2],P[P.length-1]));
  const e=P.reduce((t,p)=>t+Math.min(...C.slice(1).map((c,k)=>sd(p,C[k],c))),0)/P.length/D;if(e>.03||e*D>.02*S.reduce((t,q)=>t+q.l,0)/S.length)return null;
  return {t:'shape',kind:'poly',open:true,pts:squared(C,.14,true).map(p=>p.map(r2))}}
function recognise(P){
  const px=1/V.s,pts=[P[0]];for(const p of P)if(Math.hypot(p[0]-pts[pts.length-1][0],p[1]-pts[pts.length-1][1])>1.5*px)pts.push(p);if(pts.length<4)return null;
  { // the pen trembles where it lands and where it is held: those little knots aren't part of the stroke
    const X=pts.map(p=>p[0]),Y=pts.map(p=>p[1]),R=Math.min(16*px,.2*Math.hypot(Math.max(...X)-Math.min(...X),Math.max(...Y)-Math.min(...Y))),far=(p,q)=>Math.hypot(p[0]-q[0],p[1]-q[1])>R;
    let i=1,j=pts.length-2;while(i<pts.length-1&&!far(pts[i],pts[0]))i++;while(j>i&&!far(pts[j],pts[pts.length-1]))j--;const mean=A=>[A.reduce((t,p)=>t+p[0],0)/A.length,A.reduce((t,p)=>t+p[1],0)/A.length],E=pts.slice(j+1);
    if(E.length>6)E.splice(0,E.length>>1,); // the first half of the knot still belongs to arriving there
    pts.splice(j+1,pts.length-1-j,mean(E));pts.splice(1,i-1)}
  const a=pts[0],b=pts[pts.length-1],chord=Math.hypot(b[0]-a[0],b[1]-a[1]);let L=0;for(let i=1;i<pts.length;i++)L+=Math.hypot(pts[i][0]-pts[i-1][0],pts[i][1]-pts[i-1][1]);
  const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]),D=Math.hypot(Math.max(...xs)-Math.min(...xs),Math.max(...ys)-Math.min(...ys));if(D<22*px)return null;
  let LL=0,q0=a;for(const p of [...pts,b]){const z=Math.hypot(p[0]-q0[0],p[1]-q0[1]);if(z>Math.max(6*px,D*.08)||p===b){LL+=z;q0=p}} // its length without the shaking
  if(chord>LL*.8&&chord>D*.85&&pts.every(p=>sd(p,a,b)<Math.max(7*px,chord*.08))&&pts.reduce((t,p)=>t+sd(p,a,b),0)/pts.length<Math.max(3.5*px,chord*.04))return {t:'line',pts:joinLine(a,b).map(p=>p.map(r2)),st:'plain'};
  if(chord>L*.2)return openPoly(pts,D); // not closed
  // evenly spaced points round the ring
  const ring=[...pts,a],N=96,Q=[];let tot=L+chord,k=1,d0=0;for(let i=0;i<N;i++){const want=tot*i/N;for(;;){const s=Math.hypot(ring[k][0]-ring[k-1][0],ring[k][1]-ring[k-1][1]);if(d0+s>=want||k===ring.length-1){const t=s?(want-d0)/s:0;Q.push([ring[k-1][0]+(ring[k][0]-ring[k-1][0])*t,ring[k-1][1]+(ring[k][1]-ring[k-1][1])*t]);break}d0+=s;k++}}
  // oval from the area's moments
  let A=0,cx=0,cy=0;for(let i=0;i<N;i++){const p=Q[i],q=Q[(i+1)%N],c=p[0]*q[1]-q[0]*p[1];A+=c;cx+=(p[0]+q[0])*c;cy+=(p[1]+q[1])*c}A/=2;if(Math.abs(A)<D*D*.04)return null;cx/=6*A;cy/=6*A;
  let xx=0,yy=0,xy=0;for(let i=0;i<N;i++){const p=[Q[i][0]-cx,Q[i][1]-cy],q=[Q[(i+1)%N][0]-cx,Q[(i+1)%N][1]-cy],c=p[0]*q[1]-q[0]*p[1];xx+=(p[0]*p[0]+p[0]*q[0]+q[0]*q[0])*c;yy+=(p[1]*p[1]+p[1]*q[1]+q[1]*q[1])*c;xy+=(p[0]*q[1]+2*p[0]*p[1]+2*q[0]*q[1]+q[0]*p[1])*c}
  xx/=12*A;yy/=12*A;xy/=24*A;let rot=Math.atan2(2*xy,xx-yy)/2;const m=(xx+yy)/2,h=Math.hypot((xx-yy)/2,xy);let rx=2*Math.sqrt(Math.max(0,m+h)),ry=2*Math.sqrt(Math.max(0,m-h));
  const c=Math.cos(rot),s=Math.sin(rot),eE=Q.reduce((n,p)=>{const u=((p[0]-cx)*c+(p[1]-cy)*s)/rx,v=(-(p[0]-cx)*s+(p[1]-cy)*c)/ry,q=Math.hypot(u,v);return n+Math.abs(q-1)/Math.max(q,.2)*Math.hypot(p[0]-cx,p[1]-cy)},0)/N/D;
  const star=starOf(Q,cx,cy);if(star)return star;
  // corners: the ring simplified, nearly straight or very short joints dropped, then each side fitted and the sides crossed
  let R=Detect.simplify(Q,D*.055);const turn=(p,q,w)=>{const a1=Math.atan2(q[1]-p[1],q[0]-p[0]),a2=Math.atan2(w[1]-q[1],w[0]-q[0]);return Math.abs(Math.atan2(Math.sin(a2-a1),Math.cos(a2-a1)))};
  for(let go=true;go&&R.length>3;){go=false;for(let i=0;i<R.length;i++){const n=R.length,p=R[(i+n-1)%n],q=R[i],w=R[(i+1)%n];if(turn(p,q,w)<.42||Math.hypot(w[0]-q[0],w[1]-q[1])<D*.09){R.splice(i,1);go=true;break}}}
  const n=R.length,at=R.map(v=>{let b=0,d=1e9;Q.forEach((p,i)=>{const e=Math.hypot(p[0]-v[0],p[1]-v[1]);if(e<d){d=e;b=i}});return b});let C=null,eP=1;
  if(n>=3&&n<=12){ // above 6 only when it can't be a circle and the sides fit closely
    const S=at.map((i,k)=>{const j=at[(k+1)%n],len=(j-i+N)%N,M=[];for(let q=Math.ceil(len*.15);q<=len*.85;q++)M.push(Q[(i+q)%N]);if(M.length<3)return [R[k],R[(k+1)%n]];const mx=M.reduce((t,p)=>t+p[0],0)/M.length,my=M.reduce((t,p)=>t+p[1],0)/M.length;let a=0,b=0,g=0;for(const p of M){a+=(p[0]-mx)**2;b+=(p[1]-my)**2;g+=(p[0]-mx)*(p[1]-my)}const t=Math.atan2(2*g,a-b)/2;return [[mx,my],[mx+Math.cos(t),my+Math.sin(t)]]});
    C=S.map((l,k)=>{const q=S[(k+n-1)%n],[x1,y1]=q[0],[x2,y2]=q[1],[x3,y3]=l[0],[x4,y4]=l[1],d=(x1-x2)*(y3-y4)-(y1-y2)*(x3-x4);if(Math.abs(d)<1e-6)return R[k];const a1=x1*y2-y1*x2,a2=x3*y4-y3*x4,p=[(a1*(x3-x4)-(x1-x2)*a2)/d,(a1*(y3-y4)-(y1-y2)*a2)/d];return Math.hypot(p[0]-R[k][0],p[1]-R[k][1])>D*.2?R[k]:p});
    eP=Q.reduce((t,p)=>t+Math.min(...C.map((v,k)=>sd(p,v,C[(k+1)%n]))),0)/N/D}
  if(C&&eP<.03&&eP<eE*(n>6?.11:.9)&&(n<=6||eE>.025)){
    const side=C.map((v,k)=>{const w=C[(k+1)%n];return [Math.atan2(w[1]-v[1],w[0]-v[0]),Math.hypot(w[0]-v[0],w[1]-v[1])]});
    if(n===4&&side.every((q,k)=>{const d=Math.abs(Math.atan2(Math.sin(side[(k+1)%4][0]-q[0]),Math.cos(side[(k+1)%4][0]-q[0])));return Math.abs(d-Math.PI/2)<.35})){
      let x=0,y=0;for(const [a,l] of side){x+=Math.cos(4*a)*l;y+=Math.sin(4*a)*l}let t=Math.atan2(y,x)/4;if(Math.abs(t)<.2)t=0;else t=snapTurn(t,.1); // nearly level: level; nearly 45°: 45°
      const mx=C.reduce((q,p)=>q+p[0],0)/4,my=C.reduce((q,p)=>q+p[1],0)/4,u=C.map(p=>Math.abs((p[0]-mx)*Math.cos(t)+(p[1]-my)*Math.sin(t))),v=C.map(p=>Math.abs(-(p[0]-mx)*Math.sin(t)+(p[1]-my)*Math.cos(t)));let w=u.reduce((a,b)=>a+b)/4,g=v.reduce((a,b)=>a+b)/4;if(Math.max(w,g)/Math.min(w,g)<1.13)w=g=(w+g)/2;
      return {t:'shape',kind:'rect',x:r2(mx),y:r2(my),rx:r2(w),ry:r2(g),rot:t}}
    const lg=side.reduce((a,q)=>q[1]>a[1]?q:a),tz=snapTurn(lg[0],.1)-lg[0];if(tz){const x=C.reduce((q,p)=>q+p[0],0)/n,y=C.reduce((q,p)=>q+p[1],0)/n,c=Math.cos(tz),s=Math.sin(tz);C=C.map(p=>[x+(p[0]-x)*c-(p[1]-y)*s,y+(p[0]-x)*s+(p[1]-y)*c])} // the longest side level, upright or at 45°
    if(n>3)C=squared(C,.14);
    return {t:'shape',kind:'poly',pts:C.map(p=>p.map(r2))}}
  if(eE>.035)return null;
  if(rx/ry<1.18){rx=ry=(rx+ry)/2;rot=0}else{const q=Math.PI/2,z=Math.round(rot/q)*q;if(Math.abs(rot-z)<.2)rot=z;else rot=snapTurn(rot,.1)}
  return {t:'shape',kind:'ellipse',x:r2(cx),y:r2(cy),rx:r2(rx),ry:r2(ry),rot}}
// the pen rests: after SET.holdMs the stroke turns into its shape; carrying on without lifting makes it bigger or smaller
function resting(G,e){
  if(SET.hold===false||tool!=='ink'||G.raw)return;const T=SET.holdMs||600,now=performance.now();(G.tr=G.tr||[{t:now,x:e.clientX,y:e.clientY}]).push({t:now,x:e.clientX,y:e.clientY});if(G.look){if(now>G.next)G.look();return}
  // at rest = the average place has stopped moving, however much the hand shakes around it
  const still=()=>{const t0=performance.now()-T,A=G.tr;if(A[0].t>t0)return false;while(A.length>1&&A[1].t<=t0)A.shift();
    const at=t=>{let k=0;while(k<A.length-1&&A[k+1].t<=t)k++;return A[k]},n=24,Q=Array.from({length:n},(_,i)=>at(t0+T*(i+.5)/n)),m=(a,b,k)=>Q.slice(a,b).reduce((s,q)=>s+q[k],0)/(b-a),x=m(0,n,'x'),y=m(0,n,'y');
    return Math.hypot(m(0,n/2,'x')-m(n/2,n,'x'),m(0,n/2,'y')-m(n/2,n,'y'))<5&&Q.every(q=>Math.hypot(q.x-x,q.y-y)<16)};
  const again=ms=>{G.next=performance.now()+ms;clearTimeout(G.holdT);G.holdT=setTimeout(look,ms+20)},look=()=>{if(g!==G||G.shape||G.raw)return;if(!G.mv||!still())return again(50); // looked at with every move; the timer is for a pen so still that nothing is reported
    const o=recognise(G.pen);if(!o)return again(200);G.shape=Object.assign(o,{col:pen(),w:SET.inkW});if(SET.dashI)G.shape.ds=SET.dashI;if(dop('ink')<1)G.shape.op=dop('ink');G.shape0=cp(G.shape);G.from=G.pen[G.pen.length-1];shapeLive(G);try{navigator.vibrate&&navigator.vibrate(12)}catch(_){}};G.look=look;again(50)}
function shapeLive(G){liveClear();liveC.style.opacity=1;for(const p of prims(G.shape))paintP(lx,p)}
function shapeDrag(G,q){
  const s=G.shape0,o=G.shape;if(o.t==='line')o.pts=joinLine(s.pts[0],[s.pts[1][0]+q[0]-G.from[0],s.pts[1][1]+q[1]-G.from[1]],true);
  else{const b=bbox(s),c=[(b.x0+b.x1)/2,(b.y0+b.y1)/2],f=G.from,k=Math.max(.1,Math.hypot(q[0]-c[0],q[1]-c[1])/Math.max(4,Math.hypot(f[0]-c[0],f[1]-c[1])));
    let t=Math.atan2(q[1]-c[1],q[0]-c[0])-Math.atan2(f[1]-c[1],f[0]-c[0]);t=Math.atan2(Math.sin(t),Math.cos(t));if(!G.turn&&Math.abs(t)<.16)t=0;else G.turn=true; // turning starts after about 9°, so plain sizing stays level
    if(o.pts){t=snapTurn(t,.1);const C=Math.cos(t),S=Math.sin(t);o.pts=s.pts.map(p=>{const x=(p[0]-c[0])*k,y=(p[1]-c[1])*k;return [r2(c[0]+x*C-y*S),r2(c[1]+x*S+y*C)]})}else{o.rx=r2(s.rx*k);o.ry=r2(s.ry*k);if(G.turn&&!(o.kind==='ellipse'&&s.rx===s.ry))o.rot=snapTurn((s.rot||0)+t,.1)}}
  shapeLive(G)}
// the shape a piece of handwriting was before 还原, as long as the writing itself is unchanged; else what it looks like
const inkSig=o=>{const b=bbox(o);return [o.strokes.length,o.strokes[0].length,Math.round((b.x1-b.x0)*2),Math.round((b.y1-b.y0)*2)].join()};
function niceOf(o){if(o.t!=='ink'||o.cs)return null;if(o.nice&&o.nice.of===inkSig(o)){const k=cp(o.nice);delete k.of;return k}return o.strokes.length===1?recognise(o.strokes[0]):null}
function shaped(G){ // two steps in the history: as written, then the shape; so one undo gives the handwriting back
  window.stat?.('mark shape',{type:G.shape.t==='line'?'line':G.shape.star?'star':G.shape.open?'open':G.shape.kind});lastInk=null;G.raw=true;inked(G);const k=list()[list().length-1];lastInk=null;const o=G.shape;o.id=nid();o.raw=k.strokes;objs[cur]=list().map(x=>x===k?o:x);commit();select(o);
  tip('变成'+shapeName(o)+'了。白点改形状，蓝方块改大小；不要就点「还原手绘」',SET.seen&&SET.seen.hold?2200:5500);(SET.seen=SET.seen||{}).hold=1;keep()}
function inked(G){ // strokes written close together and soon after each other become one mark
  const o=[G.pen[0]];for(const p of G.pen)if(Math.hypot(p[0]-o[o.length-1][0],p[1]-o[o.length-1][1])>.8/V.s)o.push(p);if(o.length<2)o.push([o[0][0]+.1,o[0][1]]);
  let z=o;const A=o[0],E=o[o.length-1],len=Math.hypot(E[0]-A[0],E[1]-A[1]);if(!G.raw&&SET.level!==false&&len>70&&o.every(p=>sd(p,A,E)<len*.035))z=straight(A,E); // a long stroke meant as a line
  const s=z.map(p=>p.map(r2));let k=lastInk&&Date.now()-lastInk.t<1500&&list().find(x=>x.id===lastInk.id);
  if(k){const b=bbox(k),m=25;if(k.cs||k.lock||(k.ds||'')!==(SET.dashI||'')||(k.op??1)!==dop('ink')||k.col!==pen()||!s.some(p=>p[0]>b.x0-m&&p[0]<b.x1+m&&p[1]>b.y0-m&&p[1]<b.y1+m))k=null}
  if(k)k.strokes.push(s);else k=add({t:'ink',strokes:[s],col:pen(),w:SET.inkW,...(SET.dashI?{ds:SET.dashI}:{})});
  lastInk={id:k.id,t:Date.now()};
  if(vis(k)&&CVD)compose();else if(vis(k)){const si=$('si');let G=si.querySelector(`[data-o="${k.id}"]`);if(!G){si.insertAdjacentHTML('beforeend',`<g data-o="${k.id}"${alpha(k)<1?` opacity="${r2(alpha(k))}"`:''}></g>`);G=si.lastElementChild}G.insertAdjacentHTML('beforeend',svgOf({k:'l',pts:s,col:k.col,w:k.w,ds:k.ds,sm:s.length>2}))} // only the new stroke, not everything again
  commit(true);
}
const legBg=p=>(live().filter(o=>o.t==='fill'&&inRings(o.rings,...p)).pop()||{col:SET.hi}).col; // on a coloured part: that colour
function tapped(p){if(tool!=='door')return tappedIn(p);const was=det;try{det=withOwn();return tappedIn(p)}finally{det=was}}
function tappedIn(p){
  const h=hit(p,true);
  if(tool==='fill'&&SET.fillMode==='pour')return pour(p);
  if(tool==='fill'){
    const f=live().reverse().find(o=>o.t==='fill'&&inRings(o.rings,...p));
    if(f){if(f.col===SET.hi)remove(f);else f.col=SET.hi;sel=null;commit();panel();return}
    if(!det)return tip('还在分析图纸，请稍等一下');
    if(SET.fillMode==='box')return tip('拉一个框来涂');
    const l=det.region(...p);if(!l)return tip('这里没有被线围起来，用「方框」或「荧光笔」来涂');
    paintFill(det.rings(l));sel=null;commit();return;
  }
  if(tool==='door'){
    const d=live().find(o=>o.t==='door'&&inQ(o,p));
    if(d){const n='LRUD'.indexOf(d.dir)+1;if(n>3)remove(d);else d.dir='LRUD'[n];commit();panel();return}
    if(SET.doorMode==='box')return tip('拉一个框来画一扇门');
    if(!det)return tip('还在分析图纸，请稍等一下');
    const l=det.region(...p);if(!l)return tip('这里找不到门的边线',5000,['改用画框',()=>{SET.doorMode='box';keep();panel()}]);
    add({t:'door',q:quad(l),dir:'L',col:pen(),w:SET.w});sel=null;commit();return;
  }
  if(h){const U=under(p).filter(o=>o.t!=='fill'&&o.t!=='img');if(U.length>1&&tool!=='sel')return choose(U);select(h.o,h.seg);if(h.seg===-1)focT();else if(h.seg!==undefined)foc(segI);return}
  if(tool==='text'||tool==='leg'){
    tidy();const o=add(tool==='text'?{t:'text',x:p[0],y:p[1]-6,s:'',size:tz('text'),col:pen(),bg:''}:{t:'leg',x:p[0],y:p[1]-8,...legFor(legBg(p)),size:tz('leg'),col:pen(),bg:legBg(p)});
    select(o);openFull();draw();const i=$('tx');if(i){i.focus({preventScroll:true});setTimeout(()=>reveal(),400)}return;
  }
  if(sel)return select(null);
  if(tool==='zoom'){ // put the circle near the point, where the page is emptiest
    const R=SET.zr,M=R+4,A=list().filter(vis).map(bbox);let best=null;
    for(const d of [R+35,R+80,R+140,R+210])for(let i=0;i<12;i++){const x=p[0]+d*Math.cos(i*Math.PI/6),y=p[1]+d*Math.sin(i*Math.PI/6);if(x<M||y<M||x>vp.width-M||y>vp.height-M)continue;
      const s=d*.6+(det?det.busy(x-R,y-R,x+R,y+R)/3:0)+A.reduce((n,b)=>n+(b.x0<x+R&&b.x1>x-R&&b.y0<y+R&&b.y1>y-R?250:0),0);if(!best||s<best.s)best={s,x,y}}
    const o=add(newZoom(p,best?[best.x,best.y]:[vp.width/2,vp.height/2]));commit();return select(o)}
  tip({dim:SET.dimMode==='chain'?'从柜子左边划到右边（或上到下），会自动分段':'从一边拉到另一边',line:'按住拖动来画'}[tool]||'');
}
function dragged(G){if(tool!=='door'&&tool!=='dim')return draggedIn(G);const was=det;try{det=withOwn();return draggedIn(G)}finally{det=was}}
function draggedIn(G){
  const sl=slack();
  const a=G.p,b=G.q||a,x0=Math.min(a[0],b[0]),x1=Math.max(a[0],b[0]),y0=Math.min(a[1],b[1]),y1=Math.max(a[1],b[1]);
  if(tool==='fill'&&SET.fillMode==='pour')return pour(G.p);
  if(tool==='fill'){
    const L=SET.fillMode==='auto'&&det?det.regionsIn(x0-sl,y0-sl,x1+sl,y1+sl):[];
    if(L.length){const key=o=>JSON.stringify(o.rings[0]),have=new Map(list().filter(o=>o.t==='fill').map(o=>[key(o),o]));
      for(const l of L){const o=paintFill(det.rings(l));if(!o.rings.length){remove(o);continue}const old=have.get(key(o));if(old)remove(old)}}
    else if(x1-x0>2&&y1-y0>2){const s=(d,v,at)=>{if(!det)return v;const q=det.lines(d,at,v-5,v+5,10).sort((m,n)=>Math.abs(m.p-v)-Math.abs(n.p-v))[0];return q?q.p:v},cx=(x0+x1)/2,cy=(y0+y1)/2;
      const X0=s('h',x0,cy),X1=s('h',x1,cy),Y0=s('v',y0,cx),Y1=s('v',y1,cx);paintFill([[[X0,Y0],[X1,Y0],[X1,Y1],[X0,Y1]]])}
    sel=null;commit();drawSel();
  }else if(tool==='door'){
    if(SET.doorMode==='box'){ // one box, one door; its sides go to lines of the drawing close by
      let X0=Math.min(a[0],b[0]),X1=Math.max(a[0],b[0]),Y0=Math.min(a[1],b[1]),Y1=Math.max(a[1],b[1]);if(X1-X0<6||Y1-Y0<6)return;
      const near=(d,at,v)=>{if(!det||SET.level===false)return v;const L=det.lines(d,at,v-9/V.s,v+9/V.s,8).sort((m,n)=>Math.abs(m.p-v)-Math.abs(n.p-v));return L.length?L[0].p:v},mx=(X0+X1)/2,my=(Y0+Y1)/2,q=[near('h',my,X0),near('h',my,X1),near('v',mx,Y0),near('v',mx,Y1)].map(r2);
      if(q[1]-q[0]>4)[X0,X1]=q;if(q[3]-q[2]>4){Y0=q[2];Y1=q[3]}add({t:'door',q:[[X0,Y0],[X1,Y0],[X1,Y1],[X0,Y1]],dir:'L',col:pen(),w:SET.w});sel=null;commit();return}
    const L=det?det.regionsIn(x0-sl,y0-sl,x1+sl,y1+sl).map(l=>({l,b:det.box(l)})).filter(r=>Math.min(r.b.x1-r.b.x0,r.b.y1-r.b.y0)>10):[];
    if(!L.length){add({t:'door',q:[[x0,y0],[x1,y0],[x1,y1],[x0,y1]],dir:'L',col:pen(),w:SET.w});commit();return}
    L.sort((m,n)=>Math.abs(m.b.y0-n.b.y0)>6?m.b.y0-n.b.y0:m.b.x0-n.b.x0);let row=null,i=0,n=0;
    for(const r of L){if(row===null||Math.abs(r.b.y0-row)>6){row=r.b.y0;i=0;n=L.filter(q=>Math.abs(q.b.y0-row)<=6).length}const c=[(r.b.x0+r.b.x1)/2,(r.b.y0+r.b.y1)/2];list().filter(o=>o.t==='door'&&inQ(o,c)).forEach(remove);add({t:'door',q:quad(r.l),dir:i%2||(n>1&&i===n-1)?'R':'L',col:pen(),w:SET.w});i++}
    sel=null;commit();
  }else if(tool==='dim'){
    if(!det&&SET.dimMode==='chain'){drawSel();return tip('还在分析图纸，请稍等一下')}
    const D=makeDims(a,b);if(!D.length){drawSel();return tip('没有找到可以量的线，换个位置，或用「单段」')}
    D.forEach(add);commit();select(D[0]);foc(0);
    if(SET.dimMode==='chain')tip('已分成 '+D.map(d=>d.vals.length+' 段').join('和 ')+'。点蓝色线加断点，点圆点去掉',4500);
  }else if(tool==='zoom'){const o=add(newZoom(a,b));commit();select(o);
  }else if(tool==='line'){const n=add({t:'line',pts:(ruleLine(a,b)||joinLine(a,b)).map(p=>p.map(r2)),st:SET.lineSt,...(SET.e1===undefined?{}:{e0:SET.e0,e1:SET.e1}),col:pen(),w:SET.w,...(SET.dashL?{ds:SET.dashL}:{}),hd:SET.hd||6});commit();drawn=n.id;select(n)}
  else drawSel();
}

/* ---------- bottom panel ---------- */
const TOOLS=[['sel','选择','<path d="M5 3l6 16 2.5-6.5L20 10z"/>'],['fill','涂色','<path d="M4 20h16M7 16l-1-4 9-9 4 4-9 9z"/><path d="M13 5l4 4"/>'],['dim','尺寸','<path d="M3 12h18M3 7v10M21 7v10M14 9v6"/>'],['rub','橡皮','<path d="M8 20l-5-5L14 4l6 6-10 10zM8 20h12M8 9l7 7"/>'],['door','开门','<rect x="5" y="3" width="14" height="18"/><path d="M19 3L5 12l14 9"/>'],['ink','手绘','<path d="M3 17c3-9 6-12 7-10s-4 9-2 10 4-6 6-6-1 6 1 6 3-2 6-4"/>'],['text','文字','<path d="M5 6V4h14v2M12 4v16M9 20h6"/>'],['leg','板材','<rect x="13" y="7" width="8" height="10" fill="currentColor" fill-opacity=".3"/><path d="M4 5c3 0 2 7 5 7-3 0-2 7-5 7"/>'],['zoom','放大','<circle cx="10" cy="10" r="6.5"/><path d="M15 15l6 6M10 7.5v5M7.5 10h5"/>'],['line','线','<path d="M5 19L19 5M12 5h7v7"/>']];
// colours: the fixed ones, then the user's own (SET.my), in a row that slides; the wheel and the opacity stay put beside it
const fixedOf=kind=>(kind==='hi'?HI:PEN).map((c,i)=>((SET.sub||{})[kind]||{})[i]||c);
const own=kind=>((SET.my=SET.my||{})[kind]||(SET.my[kind]=[...(SET.cols||[]),SET[kind==='hi'?'anyHi':'anyPen']].filter((c,i,A)=>c&&!fixedOf(kind).includes(c)&&A.indexOf(c)===i).slice(0,10)));
function pal(kind,val,none,pre='',eye=1){const F=fixedOf(kind),M=own(kind),S=(SET.sub||{})[kind]||{},b=(c,m,i)=>`<button class="c" data-c="${kind}" data-v="${c}"${m?' data-my="1"':''}${S[i]?` data-sub="${i}"`:''} style="background:${c}" aria-pressed="${val===c}" aria-label="颜色 ${c}"></button>`;
  return '<div class="pal"><div class="ps">'+pre+(none?`<button class="c ck" data-c="${kind}" data-v="" aria-pressed="${!val}" aria-label="没有底色" title="没有底色"></button>`:'')+F.map((c,i)=>b(c,0,i)).join('')+(M.length||(val&&!F.includes(val))?'<i></i>':'')+(val&&!F.includes(val)&&!M.includes(val)?b(val):'')+M.map(c=>b(c,1)).join('')+`</div>${eye?`<button class="c eye" data-a="eye" data-eye="${kind}" data-v="${val||''}" title="从图上取色" aria-label="从图上取色">${pic(DROP,'ic')}</button>`:''}<button class="c any" data-any="${kind}" data-v="${val||(M[0]||F[0])}" title="自选颜色" aria-label="自选颜色"></button></div>`}
// pictures for the text buttons, by what they do; the words stay
const BI=(()=>{const w=d=>`<path d="${d}"/>`,f=(d,o)=>`<path d="${d}" fill="currentColor" stroke="none"${o?` fill-opacity="${o}"`:''}/>`,D=' stroke-dasharray="3.300 2.700"',circ='<circle cx="12" cy="12" r="8.500"/>',one='M3 12h18M3 8v8M21 8v8',a1='M4 20L20 4M11 4h9v9',a2='M4 20L20 4M12 4h8v8M12 20H4v-8',rot='M19 12a7 7 0 1 1-2.500-5.400M19.500 3v4.500H15',del='M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',dup='M8 8h12v12H8zM16 8V4H4v12h4',thin='<path d="M3 12h18" stroke-width="1"/>',fat='<path d="M3 12h18" stroke-width="5"/>';
  return {ko:f('M3 4h18v16H3zM7 8v2h3.600v7h2.800v-7H17V8z').replace('<path','<path fill-rule="evenodd"'),'dr-auto':w('M4 4h11v16H4zM15 4L4 12l11 8')+w('M20 3v4M18 5h4M20.500 11v3M19 12.500h3'),'dr-box':`<path d="M4 4h16v16H4z"${D}/>`+w('M20 4L4 12l16 8'),'f-auto':w('M4 4h16v16H4zM12 4v16M4 12h16')+f('M4 4h8v8H4z'),'f-pour':w('M11 4l8 8-7 7a2 2 0 0 1-3 0l-5-5a2 2 0 0 1 0-3zM7.500 3l4 4')+f('M4 13h13.500L12 18.500 10 19z',.5)+f('M20.500 14.500c1.300 1.900 1.800 2.900 1.800 3.900a1.800 1.800 0 0 1-3.600 0c0-1 .5-2 1.800-3.900z'),'f-box':f('M4 6h16v12H4z',.3)+w('M4 6h16v12H4z'),'f-pen':w('M15 4l5 5-8 8-5-5zM7 12l-2 5 2 2 5-2')+'<path d="M3 22h11" stroke-width="3" opacity=".5"/>',
   'd-chain':w('M3 12h18M3 7v10M21 7v10M9 9v6M15 9v6'),'d-one':w(one),thin:w('M6 4h4v16H6zM14 4v16M18 4v16'),'r-pen':w('M8 20l-5-5L14 4l6 6-10 10zM8 9l7 7'),'r-box':`<path d="M4 6h16v12H4z"${D}/>`,'r-lasso':`<path d="M8 18C5 17 3 14.500 3 11c0-4 4-7 9-7s9 3 9 7-4 7-9 7c-1 0-2 2-4 2"${D}/>`,ask:circ+w('M9.500 9.700a2.600 2.600 0 1 1 3.700 2.400c-.8.400-1.200.8-1.200 1.700M12 16.600v.1'),
   level:'<path d="M3 8c3-5 5 4 9 0s6 4 9 0" opacity=".5"/>'+w('M3 17h18'),paste:w('M9 3h6v4H9zM9 5H5v16h14V5h-4M9 12h6M9 16h4'),'sc-':w('M20 4l-6 6M14 5v5h5M4 20l6-6M5 14h5v5'),'sc+':w('M14 10l6-6M15 4h5v5M10 14l-6 6M4 15v5h5'),dup:w(dup),del:w(del),crop:w('M7 3v14h14M3 7h14v14'),send:w('M12 4H5v16h7M10 12h11M17 8l4 4-4 4'),'m-ord':w('M12 4l8 4-8 4-8-4zM4 12l8 4 8-4M4 16l8 4 8-4'),lock:w('M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3'),
   'cutpick':w('M3 12h18M12 3v5')+w('M9.500 5.500L12 8l2.500-2.500M12 10v5'),nocut:w('M3 12h18M3 8v8M21 8v8M9 5l6 14'),'legfor':'<rect x="13" y="7" width="8" height="10" fill="currentColor" fill-opacity=".3"/>'+w('M4 5c3 0 2 7 5 7-3 0-2 7-5 7'),rot:w(rot),turn:w(rot),wide:w('M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5'),even:w('M3 6h18v12H3zM8 10v4M16 10v4M12 10.500v.1M12 13.500v.1'),sq:w('M5 4v15h15M5 14h5v5'),shut:w('M5 6h14v12H5')+`<path d="M5 6v12"${D}/>`,raw:w('M3 14c3-8 5-8 6-2s3 6 5 0 4-5 7-2'),nice:w('M9 4l5.500 9h-11z')+'<circle cx="16.500" cy="16.500" r="4"/>',join:w('M4 6c7 0 6 6 12 6h4M4 18c7 0 6-6 12-6M17 9l3 3-3 3'),
   ed:w('M4 8h9M19 8h1M4 16h2M12 16h8')+'<circle cx="16" cy="8" r="2.600"/><circle cx="9" cy="16" r="2.600"/>','m-cp':w('M8 8h12v12H8z')+w('M16 8V4H4v12h4'),'q-add':w('M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4')+w('M12 8v8M8 12h8'),'m-dim':w('M3 14h18M3 9v10M21 9v10')+w('M10 7l2-1.500V11'),'d2-w':w('M4 11h16v9H4zM4 5h16M4 3v4M20 3v4'),'d2-h':w('M11 4h9v16h-9zM5 4v16M3 4h4M3 20h4'),'d2-wh':w('M9 10h11v10H9zM9 5h11M4 10v10'),'d2-pick':'<path d="M5 19L12 6l7 13z" opacity=".45"/><path d="M12 6l7 13" stroke-width="3.400"/>','d2-all':w('M8.500 16L12 9l3.500 7zM4 18l6-12M14 6l6 12M6 21h12'),'d2-dia':circ+w('M6 18L18 6'),'d2-rad':circ+w('M12 12h8.500'),'d2-l':w(one),
   'z-front':w('M4 4h11v11H4z')+f('M9 9h12v12H9z'),'z-back':f('M4 4h11v11H4z',.35)+w('M9 9h11v11H9z'),'z-up':w('M12 19V5M6 11l6-6 6 6'),'z-down':w('M12 5v14M6 13l6 6 6-6'),side:w('M3 12h18M9 6.500L12 3.500l3 3M9 17.500l3 3 3-3'),tick:w(one),arrow:w('M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4'),tot:w('M3 7h18M3 4v6M21 4v6M3 17h18M3 14v6M21 14v6M12 14v6'),split:w('M3 12h6M15 12h6M12 6v12'),flip:w('M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4'),
   'l-plain':w('M4 20L20 4'),'s-plain':w('M4 20L20 4'),'l-a1':w(a1),'s-a1':w(a1),'l-a2':w(a2),'s-a2':w(a2),'i-':thin,'w-':thin,'i+':fat,'w+':fat,'t-':thin,'t+':fat,'h-':w('M5 12h14M15.500 9l3.500 3-3.500 3'),'h+':w('M4 12h16M12 4l8 8-8 8'),'th-':w('M5 12h14M15.500 9l3.500 3-3.500 3'),'th+':w('M4 12h16M12 4l8 8-8 8'),all:w('M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z')}})();
const DROP='<path d="M19.500 4.500a2.100 2.100 0 0 0-3 0L14 7l-1-1-1.500 1.500 5 5L18 11l-1-1 2.500-2.500a2.100 2.100 0 0 0 0-3zM12.500 8.500L5 16v3h3l7.500-7.500"/>';
const DSH={'':['实线',''],d:['虚线','4.5 4.5'],o:['点线','.01 4.4'],c:['点划线','6 4 .01 4']},dshI=k=>`<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M2.500 12h19" stroke-dasharray="${DSH[k][1]||'none'}"/></svg>`;
const dshB=k=>`<button class="b" data-a="m-ds" aria-pressed="${more2==='ds'}" title="${DSH[k||''][0]}" aria-label="线的样式：${DSH[k||''][0]}">${dshI(k||'')}</button>`;
const pic=(d,c='ic si')=>`<svg class="${c}" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const EYE=on=>pic('<path d="M2.500 12C5 7.700 8.300 5.500 12 5.500s7 2.200 9.500 6.500c-2.500 4.300-5.800 6.500-9.500 6.500S5 16.300 2.500 12z"/><circle cx="12" cy="12" r="3"/>'+(on?'':'<path d="M4 4l16 16"/>'),'ic'),LCK=on=>pic(on?'<path d="M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3"/>':'<path d="M6 11h12v9H6zM8.500 11V7.500a3.500 3.500 0 0 1 6.800-1.200"/>','ic');
// things that are on or off, next to a choice of one: drawn as a switch, so they don't look like one more choice
const SW=(a,t,on)=>`<button class="b tg" data-a="${a}" role="switch" aria-checked="${!!on}"><i></i>${t}</button>`;
const SG=(...b)=>`<div class="sg" role="group">${b.join('')}</div>`; // a choice of one, in one piece
const B=(a,t,on,cls='')=>`<button class="b ${cls}" data-a="${a}"${on===undefined?'':` aria-pressed="${!!on}"`}>${BI[a]?pic(BI[a]):''}${t}</button>`,R=(...x)=>`<div class="r">${x.join('')}</div>`;
/* A size, as one slider: small at the left, big at the right, finer steps near the small end. The pictures at its ends are buttons for a single step. */
const SL={w:[.3,8],t:[.3,8],i:[.4,8],h:[3,60],th:[3,60],z:[4,96],sz:[4,96],hw:[2,60],rw:[2,60]};
const slT=(k,v)=>Math.sqrt(Math.max(0,Math.min(1,(v-SL[k][0])/(SL[k][1]-SL[k][0])))),slV=(k,t)=>{const [a,b]=SL[k],v=a+(b-a)*t*t;return b>8?Math.round(v):Math.round(v*10)/10};
const SLN={h:'箭头大小',th:'箭头大小',z:'字的大小',sz:'字的大小',hw:'笔的粗细',rw:'橡皮大小'};
const slide=(k,v,u='')=>{const n=SLN[k]||'粗细',z=k==='z'||k==='sz',ic=q=>z?`<em style="font-size:${q==='-'?12:19}px">A</em>`:/w$/.test(k)&&k!=='w'?pic(`<circle cx="12" cy="12" r="${q==='-'?3:8}" fill="currentColor" stroke="none"/>`):pic(BI[k+q]);
  return `<span class="sl" data-k="${k}"><button class="sb" data-a="${k}-" aria-label="${n}：小一点" title="小一点">${ic('-')}</button><span class="sd" role="slider" tabindex="0" aria-label="${n}" title="${n}" aria-valuemin="${SL[k][0]}" aria-valuemax="${SL[k][1]}" aria-valuenow="${v}" style="--t:${slT(k,v).toFixed(3)}"><i></i></span><button class="sb" data-a="${k}+" aria-label="${n}：大一点" title="大一点">${ic('+')}</button><b data-u="${u}">${r2(v)}${u}</b></span>`};
const sizer=o=>slide('z',o.size,' pt');
/* What every mark can have done to it: always the same row, in the same order, as the last row of the panel, so the hand learns where they are. Delete is the corner. */
// The bar: three leaves at the left (编辑, 复制 / 移页, 层次), what acts at once at the right (锁定, 删除).
// 编辑 and the others are leaves of the panel: one shows at a time. On phones 编辑 tapped again puts its leaf away (SET.edOff), except where there is something to type.
const folded=o=>!!SET.edOff&&!floats()&&!/^(text|leg|dim)$/.test(o.t),paged=()=>more2==='ord'||more2==='cp',off=(b,t)=>b.replace('<button ',`<button disabled title="${t}" `),LT='锁定了，先解锁',
  leaf=(o,h)=>{const L=lk(o);if(more2==='cp')return `<div class="r ord">${L?off(B('q-add','加选'),LT):B('q-add','加选',adding)}${B('dup','复制')}${L?off(B('send','移到另一页'),LT):pageN>1?B('send','移到另一页'):off(B('send','移到另一页'),'这份只有一页')}</div>`;
    if(L)return folded(o)?'':`<div class="lkd" inert>${h}</div>`;
    return more2==='ord'&&o.t!=='grp'?`<div class="r ord">${B('z-front','最前')+B('z-up','上移')+B('z-down','下移')+B('z-back','最后')}</div>`:folded(o)?'':h};
const acts=o=>{const c=(a,t,x='',k='')=>`<button class="${k}" data-a="${a}"${x}>${pic(BI[a],'ic')}<span>${t}</span></button>`;
  const L=lk(o),no=t=>` disabled title="${t}"`,on=k=>` aria-pressed="${k}"`;
  return `<div class="ab"><div>${c('ed','编辑',on(!paged()&&!folded(o)))}${c('m-cp','复制 / 移页',on(more2==='cp'))}${c('m-ord','层次',L?no(LT):o.t==='grp'?no('一次只能调一个的层次'):on(more2==='ord'))}</div>${c('lock',L?'解锁':'锁定',on(L),L?'lkon':'').replace(L?pic(BI.lock,'ic'):'\0',pic(UNL,'ic'))}${c('del','删除',L?no(LT):'','del')}</div>`};
const UNL='<rect x="5" y="11" width="14" height="9.500" rx="2"/><path d="M8 11V7.500a4 4 0 0 1 7.600-1.700"/>';
const opVal=()=>{const o=selO();return Math.round((o?o.op??1:dop(tool))*100)};
const lev=()=>SW('level','自动拉直',SET.level!==false);
const wid=(k,v)=>slide(k+'w',v);
const num=v=>/^\s*\d+(\.\d+)?\s*$/.test(v)?parseFloat(v):NaN;
// several marks under one tap: ask which
const under=p=>stack().filter(o=>live().includes(o)&&hit(p,false,[o])).reverse();
/* Each candidate has its own colour and number, the same on the drawing and on its card. A card chooses the mark;
   ticking several offers what can be done with them together. The drawing can still be moved meanwhile. */
let PK=null;const PC=['#1769e0','#e0241b','#0b8a43','#e8730c','#8a35c9','#0797a8','#c2187a','#7a5a10'];
function unpick(){if(!PK)return;PK=null;$('pick').hidden=true;drawSel()}
function pickFrame(){
  const k=1/V.s,used=[];let h='',t='';PK.U.forEach((o,i)=>{const b=bbox(o),m=3*k,c=PC[i%PC.length],on=PK.on.has(o.id);
    h+=o.t==='fill'?`<path d="${o.rings.map(q=>dstr(q,1)).join('')}" fill-rule="evenodd" fill="${c}" fill-opacity="${on?.5:.12}" stroke="${c}" stroke-width="${2.2*k}"/>`:`<rect x="${b.x0-m}" y="${b.y0-m}" width="${b.x1-b.x0+2*m}" height="${b.y1-b.y0+2*m}" rx="${3*k}" fill="${c}" fill-opacity="${on?.25:.05}" stroke="${c}" stroke-width="${2.2*k}"/>`;
    let x=b.x0,y=b.y0;while(used.some(q=>Math.hypot(q[0]-x,q[1]-y)<21*k))x+=22*k;used.push([x,y]);t+=`<circle cx="${x}" cy="${y}" r="${10*k}" fill="${c}" stroke="#fff" stroke-width="${1.5*k}"/><text x="${x}" y="${y+4*k}" font-size="${11.5*k}" font-weight="700" text-anchor="middle" fill="#fff" font-family="Arial">${i+1}</text>`});
  return h+t}
function choose(U,c){
  const e=$('pick'),a=$('app').getBoundingClientRect();c=c||lastTap;select(null);PK={U:U.slice(0,16),on:new Set()};const P0=PK;
  e.innerHTML=`<div class="ph2"><b>这里有 ${U.length} 个，点一个来改</b><button class="btn" data-x="1" aria-label="关闭">✕</button></div><div class="cards">${P0.U.map((o,i)=>`<div class="card" style="--k:${PC[i%PC.length]}"><button data-i="${i}" aria-label="选 ${i+1}：${esc(kindOf(o))}"><em>${i+1}</em>${picto(o)}<span>${esc(kindOf(o))}</span></button><label aria-label="勾选 ${i+1}"><input type="checkbox" data-i="${i}"></label></div>`).join('')}</div><div class="r acts" hidden><button class="btn" data-a="join">合并</button><button class="btn" data-a="send">移 / 复制到别页</button><button class="btn x" data-a="del"></button></div>`;
  e.hidden=false;const w=e.offsetWidth,h=e.offsetHeight,B=P0.U.map(bbox),r=st.getBoundingClientRect(),X=q=>r.left-a.left+q*V.s+V.x,Y=q=>r.top-a.top+q*V.s+V.y;
  if(floats()){ // beside the marks, wherever it covers least of them
    const L=X(Math.min(...B.map(b=>b.x0))),T=Y(Math.min(...B.map(b=>b.y0))),Rr=X(Math.max(...B.map(b=>b.x1))),Bt=Y(Math.max(...B.map(b=>b.y1))),lim=(v,lo,hi)=>Math.max(lo,Math.min(Math.max(lo,hi),v)),cx=(L+Rr)/2,cy=(T+Bt)/2;let best=null;
    for(const [x,y] of [[cx-w/2,Bt+18],[cx-w/2,T-h-24],[Rr+18,cy-h/2],[L-w-18,cy-h/2]]){const l=lim(x,8,a.width-w-8),t=lim(y,60,a.height-h-8),s=Math.max(0,Math.min(l+w,Rr)-Math.max(l,L))*Math.max(0,Math.min(t+h,Bt)-Math.max(t,T));if(!best||s<best.s-1)best={s,l,t}}
    e.style.left=best.l+'px';e.style.top=best.t+'px';e.style.bottom=''}
  else{e.style.left='8px';e.style.top='';e.style.bottom='8px';const top=a.bottom-8-h,y=c[1];if(y>top-70){V.y-=y-(top-110);clampV();place()}} // the tapped place stays in view above it
  const sync=()=>{const A=P0.U.filter(o=>P0.on.has(o.id)),q=e.querySelector('.acts');q.hidden=!A.length;q.querySelector('[data-a=join]').hidden=!canJoin(A);q.querySelector('[data-a=send]').hidden=pageN<2;q.querySelector('[data-a=del]').textContent='删除 '+A.length;drawSel()};
  e.querySelector('[data-x]').onclick=unpick;e.querySelectorAll('button[data-i]').forEach(b=>b.onclick=()=>{const o=P0.U[b.dataset.i];unpick();select(o)});
  e.querySelectorAll('input').forEach(q=>q.onchange=()=>{const id=P0.U[q.dataset.i].id;q.checked?P0.on.add(id):P0.on.delete(id);sync()});
  e.querySelectorAll('[data-a]').forEach(b=>b.onclick=()=>{const A=list().filter(o=>P0.on.has(o.id)),k=b.dataset.a;unpick();if(k==='send')return pickPage(A);if(k==='join'){const M=joinMarks(A);if(M&&M.length===1)select(M[0]);return}for(const o of A)remove(o);commit();panel();tip('删掉了 '+A.length+' 个（可以撤销）')});
  drawSel();
}
const picto=o=>{if(o.t==='zoom')return '<svg viewBox="0 0 1 1" aria-hidden="true"></svg>';const b=bbox(o),m=Math.max(2,(b.x1-b.x0)*.04);return `<svg viewBox="${b.x0-m} ${b.y0-m} ${b.x1-b.x0+2*m} ${b.y1-b.y0+2*m}" aria-hidden="true">${prims(o).map(svgOf).join('')}</svg>`};
// one mark out of several: writing and lines keep their colours; highlights join colour by colour
const canJoin=A=>A.length>1&&(A.every(o=>o.t==='fill')||A.every(o=>layOf(o.t)==='ink'));
function joinMarks(A){
  const made=[];
    if(A.every(o=>layOf(o.t)==='ink')){const strokes=[],cs=[];for(const o of A)for(const p of prims(o)){strokes.push(p.close?[...p.pts,p.pts[0]]:p.pts);cs.push([p.col,p.w,!!p.sm,p.ds||''])}made.push([A,{t:'ink',strokes:cp(strokes),col:cs[0][0],w:cs[0][1],cs,op:A[0].op}])}
    else for(const col of new Set(A.map(o=>o.col))){const B=A.filter(o=>o.col===col);if(B.length<2)continue;
      let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9;for(const o of B){const b=bbox(o);x0=Math.min(x0,b.x0);y0=Math.min(y0,b.y0);x1=Math.max(x1,b.x1);y1=Math.max(y1,b.y1)}x0-=1;y0-=1;x1+=1;y1+=1;
      const S=Math.min(4,Math.sqrt(9e6/((x1-x0)*(y1-y0)))),c=document.createElement('canvas');c.width=Math.ceil((x1-x0)*S);c.height=Math.ceil((y1-y0)*S);const x=c.getContext('2d',{willReadFrequently:true});x.setTransform(S,0,0,S,-x0*S,-y0*S);
      for(const o of B)x.fill(new Path2D(o.rings.map(q=>dstr(q,1)).join('')),'evenodd');made.push([B,{t:'fill',rings:Detect.outline(c,S,x0,y0).map(q=>q.map(p=>p.map(r2))),col,op:B[0].op}])}
    if(!made.length){tip('颜色不同的涂色不能合在一起，先改成同一个颜色');return null}
  let n=0;for(const [B,o] of made){n+=B.length;const at=list().indexOf(B[B.length-1]);o.id=nid();list().splice(at,1,o);objs[cur]=list().filter(q=>!B.includes(q))}
  lastInk=null;commit();tip(n+' 个合成了 '+made.length+' 个（可以撤销）');return made.map(m=>m[1])}
/* front and back. Drawn from the back: pictures, highlights, then everything else in the order of the list; a picture
   brought up (top) joins the last group. Highlights let lines through, so they never need to be above them. */
const band=o=>o.t==='img'&&!o.top?0:o.t==='fill'?1:2,stack=()=>[0,1,2].flatMap(k=>list().filter(o=>band(o)===k));
function order(o,how){
  const L=list().filter(x=>x!==o),near=x=>{const a=bbox(x),b=bbox(o);return a.x0<b.x1&&a.x1>b.x0&&a.y0<b.y1&&a.y1>b.y0},put=(x,after)=>{const i=x?L.indexOf(x)+(after?1:0):after?L.length:0;L.splice(i,0,o);objs[cur]=L;draw.sp=null;commit();panel();return true},B=L.filter(x=>band(x)===band(o)),at=list().indexOf(o),pos=x=>list().indexOf(x);
  if(how==='front'){if(o.t==='img')o.top=true;return put(null,true)}
  if(how==='back'){delete o.top;return put(null,false)}
  if(how==='up'){const x=B.find(x=>pos(x)>at&&near(x));if(x)return put(x,true);if(o.t==='img'&&!o.top){o.top=true;return put(null,false)}}
  else{const x=B.filter(x=>pos(x)<at&&near(x)).pop();if(x)return put(x,false);if(o.t==='img'&&o.top){delete o.top;return put(null,true)}}
  tip(how==='up'?'上面没有盖住它的了':'下面没有被它盖住的了')}
let more2=''; // which extra row of the panel is open: op / ord
/* the short strip beside a mark: what is needed most. ⋯ opens everything: in place on tablets, in the palette below on phones */
// thickness, and for arrows the size of the head
const stepT=(v,up)=>{const k=v-(up?0:1),d=k<20?1:k<40?2:4;return Math.max(4,Math.min(96,v+(up?d:-d)))},hdOf=o=>r2(o.hd||6),heads=(k,v)=>slide(k,v),widRow0=o=>R(slide('w',o.w||.9)),stepH=(v,up)=>Math.max(3,Math.min(60,Math.round(v*(up?1.25:.8)*2)/2));
// how a line ends, for either end: the pictures point the way the end does
const EI={'':'<path d="M4 12h16"/>',open:'<path d="M4 12h16M14 6l6 6-6 6"/>',solid:'<path d="M4 12h9"/><path d="M12 6.500l9 5.500-9 5.500z" fill="currentColor"/>',hollow:'<path d="M4 12h8"/><path d="M12 6.500l9 5.500-9 5.500z"/>',bar:'<path d="M4 12h16M20 6v12"/>',dot:'<path d="M4 12h12"/><circle cx="18" cy="12" r="3" fill="currentColor"/>'},EN={'':'没有',open:'箭头',solid:'实心箭头',hollow:'空心箭头',bar:'短线',dot:'圆点'};
// Phones: the two ends are two buttons, and a tap lays out the choices of that one (epick); what goes with them shares the row. Wide screens show everything.
let epick=null;
const endPic=(i,k)=>`<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${i?EI[k]:`<g transform="matrix(-1 0 0 1 24 0)">${EI[k]}</g>`}</svg>`,endN=i=>i?'终点':'起点',
  endSet=(E,pre,i)=>SG(...Object.keys(EI).map(k=>`<button class="b e" data-a="${pre}${i}-${k||'none'}" aria-pressed="${E[i]===k}" aria-label="${endN(i)}：${EN[k]}" title="${EN[k]}">${endPic(i,k)}</button>`)),
  endRow=(E,pre,...more)=>floats()?R(...[0,1].map(i=>`<span class="nw"><span class="l">${endN(i)}</span>${endSet(E,pre,i)}</span>`))+R(...more)
    :R(...[0,1].map(i=>`<button class="b ep" data-a="ep-${i}" aria-expanded="${epick===i}" aria-label="${endN(i)}：${EN[E[i]]}"><span>${endN(i)}</span>${endPic(i,E[i])}</button>`),...more)+(epick===null?'':R(endSet(E,pre,epick)));
const icoB=(a,t)=>floats()?B(a,t):B(a,'').replace('<button ',`<button aria-label="${t}" title="${t}" `); // a picture says it all where room is short
const widRow=o=>widRow0(o)+(o.t==='line'?endRow(endsOf(o),'e')+(ended(o)?R(heads('h',hdOf(o))):''):'');
const zks=k=>SG(...[2,3,4,6].map(n=>B('k-'+n,n+'×',k===n)))+`<span class="num"><input type="text" inputmode="decimal" id="zk" value="${Math.round(k*100)}" aria-label="放大百分之几" title="直接输入，鼠标滚轮也可以调"><i>%</i></span>`;
const QI={add:'<path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4"/><path d="M12 8v8M8 12h8"/>',leg:'<rect x="13" y="7" width="8" height="10" fill="currentColor" fill-opacity=".3"/><path d="M4 5c3 0 2 7 5 7-3 0-2 7-5 7"/>',wid:'<path d="M4 6h16" stroke-width="1"/><path d="M4 11.500h16" stroke-width="2.600"/><path d="M4 18h16" stroke-width="4.600"/>',crop:'<path d="M7 3v14h14M3 7h14v14"/>',type:'<path d="M5 6V4h14v2M12 4v16M9 20h6"/>',num:'<path d="M3 12h18M3 7v10M21 7v10"/><path d="M9 4l2-1v5"/>',dup:'<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',del:'<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>',more:'<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>'};
// how 选择 picks: one by one, a loop, a box. With a pen the loop is the usual one; a finger alone needs dragging to move the page
const selMode=()=>SET.selMode||(SET.pen?'lasso':'tap'),ARW='<path d="M12.500 11.500l8 3.200-3.500 1.300-1.300 3.500z" fill="currentColor" stroke-width="1.500"/>',SELI={tap:'<path d="M5 3l14 8-6 1.500L9.500 19z"/>',
  lasso:'<path d="M9.500 17C5.500 16.300 3 13.700 3 10.300 3 6.300 6.900 3.500 11.700 3.500c4.600 0 8.300 2.300 8.300 6" stroke-dasharray="3.300 2.700"/>'+ARW,box:'<path d="M10 18H4V4h15v6" stroke-dasharray="3.300 2.700"/>'+ARW};
const selBtn=(k,t)=>B('sm-'+k,`<svg class="ic si" viewBox="0 0 24 24" aria-hidden="true">${SELI[k]}</svg>${t}`,selMode()===k);
const newEnds=()=>endsOf({st:SET.lineSt,e0:SET.e0,e1:SET.e1});
const plusQ=()=>`<button class="q" data-a="q-add" aria-pressed="${adding}" aria-label="加选" title="加选${!mouse?'':'（或按住 '+CT+' 点）'}"><svg viewBox="0 0 24 24" aria-hidden="true">${QI.add}</svg></button>`;
function quick(o){
  const b=(a,i,t)=>`<button class="q${a==='del'?' qd':''}" data-a="${a}" aria-label="${t}" title="${t}"><svg viewBox="0 0 24 24" aria-hidden="true">${QI[i]}</svg></button>`,hi=o.t==='fill'||o.t==='leg',c=o.t==='leg'?o.bg:o.col;
  if(lk(o))return `<div class="qk"><span class="qn">锁定了</span><button class="q qt" data-a="lock">解锁</button>${b('dup','dup','复制')}${b('q-more','more','更多选项')}</div>`;
  if(o.t==='grp'){const A=items(o),k=A.every(x=>x.t==='fill')?'hi':'pen';return `<div class="qk"><span class="qn">${A.length} 个</span><button class="q" data-a="q-col" aria-label="颜色" title="颜色" aria-pressed="${qcol}"><i style="background:${A[0].col||'#888'}"></i></button>${tool==='sel'||fm()?plusQ():''}${b('dup','dup','复制')}${b('del','del','删除')}${b('q-more','more','更多选项')}</div>`+kinds(o)+(qcol?R(pal(k,A[0].col)):'')}
  return `<div class="qk">${o.t==='img'?b('crop','crop','裁剪 / 去背'):`<button class="q" data-a="q-col" aria-label="颜色" title="颜色" aria-pressed="${qcol}"><i style="background:${c}"></i></button>`}${o.t==='dim'?b('q-edit','num','填数字'):o.t==='text'||o.t==='leg'?b('q-edit','type','打字'):o.t==='shape'||o.t==='line'?b('q-dim','num','加尺寸'):o.t==='fill'?b('legfor','leg','加板材'):''}${/^(line|shape|ink|door)$/.test(o.t)?b('q-wid','wid',o.t==='line'?'粗细和两头的样式':'粗细'):''}${o.raw?'<button class="q qt" data-a="raw">还原</button>':o.nice&&niceOf(o)?'<button class="q qt" data-a="nice">变图形</button>':''}${tool==='sel'||fm()?plusQ():''}${b('dup','dup','复制')}${b('del','del','删除')}${b('q-more','more','更多选项')}</div>`+(qcol&&o.t!=='img'?R(pal(hi?'hi':'pen',c)):'')+(qdim&&(o.t==='shape'||o.t==='line')?measRow(o):'')+(qwid?widRow(o):'')}
function palScroll(){
  $('pan').querySelectorAll('.ps').forEach(q=>{const c=q.querySelector('[aria-pressed=true]');if(c&&c.offsetLeft+c.offsetWidth>q.clientWidth-20)q.scrollLeft=c.offsetLeft-q.clientWidth/2;q.onwheel=e=>{if(!e.deltaX&&q.scrollWidth>q.clientWidth){q.scrollLeft+=e.deltaY;e.preventDefault()}}});}
function openFull(){if(!selO()||!beside()||full)return;if(floats())full=true;else{autoFold=true;fold(false)}panel()}
const tall1=()=>{const t=$('tx');if(t&&t.rows===1){t.style.height='auto';t.style.height=Math.min(112,t.scrollHeight+2)+'px'}}; // one line, more as they are typed
// new contents around the box being typed in, which itself stays: taken out for a moment it would lose the keyboard
let panOf=null;
function setPan(h){
  const a=document.activeElement,same=panOf===sel;panOf=sel;if(!(same&&a&&P.contains(a)&&/^(tx|lx)$/.test(a.id))){P.innerHTML=h;return}
  const t=document.createElement('div');t.innerHTML=h;if(!t.querySelector('#'+a.id)){P.innerHTML=h;return}
  const sync=(o,n)=>{if(o===a){if(a.value!==n.value)a.value=n.value;return}const c=[...o.children],k=c.find(x=>x.contains(a)),N=[...n.children],m=N.findIndex(x=>x.id===a.id||x.querySelector('#'+a.id)),K=N[m];for(const x of c)if(x!==k)x.remove();N.slice(0,m).forEach(x=>o.insertBefore(x,k));o.append(...N.slice(m+1));sync(k,K)};
  sync(P,t)}
function panel(){const T=document.activeElement,at=T&&P.contains(T)&&/^(tx|lx)$/.test(T.id)?[T.id,T.selectionStart,T.selectionEnd,sel]:null;panelDraw();tall1();if(at&&at[3]===sel&&$(at[0])&&document.activeElement!==$(at[0])){const t=$(at[0]);t.focus({preventScroll:true});t.setSelectionRange(at[1],at[2])}}
let hintK='';
function panelDraw(){
  hoverSoon();
  {const q=$('bar').querySelector('[data-t=sel] svg'),m=selMode();if(q.dataset.m!==m){q.dataset.m=m;q.innerHTML=SELI[m]}}
  $('mini').innerHTML=$('bar').querySelector(`[data-t=${tool}] svg`).outerHTML;$('bar').querySelectorAll('[data-t]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.t===tool));st.classList.toggle('pan',tool==='sel');
  const o=selO(),home=o&&beside()?$('pop'):$('dock');let h='';
  if($('pan').parentNode!==home){if(home===$('pop'))home.append($('pan'));else home.insertBefore($('pan'),$('bar'))}
  $('pop').classList.toggle('short',!!o&&home===$('pop')&&!full);
  if(o&&home===$('pop')&&!full){$('pan').innerHTML=quick(o);palScroll();pop();return sizeSoon()}
  if(o&&o.t==='grp'){const A=items(o),k=A.every(x=>x.t==='fill')?'hi':'pen';h=R(`<span class="l">选了 ${A.length} 个</span>`,pal(k,A.every(x=>x.col===A[0].col)?A[0].col:''))+kinds(o)+R(canJoin(A)?B('join','合并'):'',B('sc-','缩小'),B('sc+','放大'));h=leaf(o,h)+acts(o);$('pan').innerHTML=h;palScroll();pop();return sizeSoon()}
  if(!o){
    if(tool==='sel'){const m=selMode();h=R(SG(selBtn('lasso','圈选'),selBtn('tap','点选'),selBtn('box','框选')),clip?B('paste','贴上'):'')+`<div class="l">${{tap:'点一个标注来改；空白处拖动移动画面，双指放大。'+(!mouse?'选中后按方框 ＋，可以再加选别的':`按住 ${CT} 或 Shift 点，可以加选；按住再拖是拉框`),lasso:'圈住要选的，可以一次选很多个；只圈到几笔字就只选那几笔。点一下也能选。',box:'拉一个框，一次选很多个。'}[m]}${m==='tap'?'':fm()?'手指拖动是移动画面。':'双指移动画面。'}</div>`}
    if(tool==='fill')h=R(pal('hi',SET.hi))+R(SG(B('f-auto','整格',SET.fillMode==='auto'),B('f-pour','填色',SET.fillMode==='pour'),B('f-box','方框',SET.fillMode==='box'),B('f-pen','荧光笔',SET.fillMode==='pen')),(brushing()?wid('h',SET.hiW):'')+(SET.fillMode==='pour'?SW('pown','我画的线也算边',SET.pourOwn!==false):SW('hiflat','重叠不加深',SET.hiFlat)))+`<div class="l">${{auto:'点一格就涂，再点取消；拉框一次涂多格',pour:SET.pourOwn===false?'像油漆桶：点一下填满闭合的范围，只看图纸本身的线；再点取消':'像油漆桶：点一下填满闭合的范围，你自己画的线和圈也算边；再点取消',box:'框多大就涂多大，边会贴到附近的线',pen:'像荧光笔那样划；横竖会自动拉直'}[SET.fillMode]}。涂多了用「橡皮」擦</div>`;
    if(tool==='dim')h=R(SG(B('d-chain','自动分段',SET.dimMode==='chain'),B('d-one','单段',SET.dimMode==='one')),SET.dimMode==='chain'?SW('thin','薄板也分',SET.thin):'')+R(pal('pen',pen()))+`<div class="l">${SET.dimMode==='chain'?'横着或竖着划过柜子；斜拉一个框住整个柜子，宽和高一次标好':'从一边拉到另一边，两头会贴到线上'}</div>`;
    if(tool==='door'){const x=SET.doorMode==='box';h=R(SG(B('dr-auto','自动识别',!x),B('dr-box','画框',x)))+R(pal('pen',pen()))+`<div class="l">${x?'拉一个框就是一扇门，框边会贴到图上的线。':'点图上的一扇门，就画上开门线；拉框可以一次画几扇，自动两扇一对。'}再点门里面，尖角换边：左 → 右 → 上 → 下 → 拿掉。</div>`}
    if(tool==='ink')h=R(pal('pen',pen()),slide('i',SET.inkW),...(floats()?[]:[lev(),dshB(SET.dashI)]))+(floats()?R(lev(),dshB(SET.dashI)):'')+`<div class="l">${fm()?'笔直接写；手指点一下选中，拖动移动画面':'直接在图上写，手指和笔都可以。双指移动和放大'}</div>`;
    if(tool==='zoom')h=R(zks(SET.zk),pal('pen',pen()))+'<div class="l">按住要放大的地方，拖到空白处放手；或点一下自动放旁边</div>';
    if(tool==='rub'){const m=SET.rubMode||'pen';h=R(SG(B('r-pen','涂擦',m==='pen'),B('r-box','拉框',m==='box'),B('r-lasso','圈选',m==='lasso')),m==='pen'?wid('r',SET.rubW):SW('ask','擦之前先确认',SET.rubAsk!==false))+`<div class="l">${{pen:'来回涂，擦掉碰到的涂色和手绘',box:'拉一个框，擦掉框里的',lasso:'随手圈一块，擦掉圈里的'}[m]}${m==='pen'?'':'；尺寸、文字这类整个在里面才会删'}。点一下也能删掉一个标注</div>`}
    if(tool==='text')h=R(pal('pen',pen()),slide('sz',tz(),' pt'))+'<div class="l">点图上的位置，然后打字；拖动就是移动画面</div>';
    if(tool==='leg')h=R('<span class="l">底色</span>',pal('hi',SET.hi),slide('sz',tz(),' pt'))+'<div class="l">点图上放一个「部件 → 板材编号」。点在涂了色的地方，底色会跟着它；同色用过的编号会自动填上</div>';
    if(tool==='line')h=(floats()?R(SG(...[['plain','直线'],['a1','箭头'],['a2','双箭头']].map(([k,t])=>B('l-'+k,t,SET.e1===undefined&&SET.lineSt===k))),lev())+endRow(newEnds(),'te'):endRow(newEnds(),'te',lev()))+R(pal('pen',pen()),slide('t',SET.w),dshB(SET.dashL),newEnds().some(Boolean)?heads('th',SET.hd||6):'')+'<div class="l">画完可以马上改样式、拖两端；再拉就是下一条。接近横或竖会自动变成全直，两头贴到图上的线</div>';
  }else if(o.t==='dim'){
    const g=dimGeo(o);
    h=`<div class="seg">${o.vals.map((v,i)=>`<div><input type="text" inputmode="${SET.abc?'text':'decimal'}" enterkeyhint="next" autocomplete="off" data-i="${i}" value="${esc(v)}" aria-label="第 ${i+1} 段"><button class="fx" data-a="segx" data-i="${i}" tabindex="-1" hidden></button>${i<o.vals.length-1?`<button data-a="join" data-i="${i}" title="把第 ${i+1} 段和第 ${i+2} 段合成一段">合并</button>`:''}</div>`).join('')}</div>`
      +R(B('nx','下一格 →'),B('abc',SET.abc?'123':'Abc'),B('cutpick','点图加断点'),icoB('split','这段分一半'),o.cuts.length?icoB('nocut','只留一段'):'',o.vals.length>1?'':B('more','其他设定 '+(SET.more?'▴':'▾')))
      +(o.vals.length>1?`<div class="r tot">${SW('tot','总长',o.tot)}<span class="ti"><input type="text" id="tsum" inputmode="decimal" enterkeyhint="next" autocomplete="off" value="${esc(o.sum||'')}" aria-label="总长，空着就自动加"><button class="fx" data-a="sumx" tabindex="-1" aria-label="清空总长，改回自动加" title="清空，改回自动加" hidden>✕</button></span><span id="sum" role="status"></span>${B('more','其他 '+(SET.more?'▴':'▾'))}</div><div class="l">总长空着，就把分段加起来；先填总长，就告诉你还剩多少</div>`:'')
      +`<div class="sty"${SET.more?'':' hidden'}>`+R(B('side','数字换边'),SG(B('tick','工字',o.st==='tick'),B('arrow','箭头',o.st==='arrow')),sizer(o))+R(pal('pen',o.col))+'</div>';
  }else if(o.t==='fill')h=R(pal('hi',o.col))+R(B('legfor','加板材'),B('all','这一色全部换（所有页）'))+'<div class="l">拖圆点改形状</div>';
  else if(o.t==='text')h=`<div class="tt"><div class="r one"><textarea id="tx" rows="1" placeholder="打字…" ${noG}>${esc(o.s)}</textarea>${sizer(o)}</div>`+recents(o)+R('<span class="l">字</span>',pal('pen',o.ko&&o.bg?'':o.col,0,o.bg?`<button class="c ck" data-a="ko" aria-pressed="${!!o.ko}" aria-label="透明字" title="透明字：从字里看到底下的图纸"></button>`:''))+R('<span class="l">底</span>',pal('hi',o.bg,1))+'</div>';
  else if(o.t==='leg')h=`<div class="tt"><div class="r" style="flex-wrap:nowrap"><textarea id="lx" rows="3" aria-label="部件" placeholder="部件" ${noG}>${esc(o.left)}</textarea><textarea id="tx" rows="3" aria-label="板材" placeholder="板材编号" ${noG}>${esc(o.s)}</textarea></div>`+recents(o)+R('<span class="l">底色</span>',pal('hi',o.bg))+R(sizer(o))+'</div>';
  else if(o.t==='zoom')h=R(zks(o.k),slide('w',o.w||.9))+R(pal('pen',o.col))+'<div class="l">拖圆圈换位置；拖箭头尖换指的地方；拖蓝方块改大小</div>';
  else if(o.t==='line')h=endRow(endsOf(o),'e',icoB('flip','反方向'),o.raw?B('raw','还原手绘'):'',B('m-dim','加尺寸 '+(more2==='dim'?'▴':'▾')))+R(pal('pen',o.col))+R(slide('w',o.w||.9),dshB(o.ds),ended(o)?heads('h',hdOf(o)):'');
  else if(o.t==='img')h=R(B('crop','裁剪 / 去背'),B('m-op','◐ '+opVal()+'%',more2==='op'),B('rot','转 90°'),bent(o)?B('even','回到原比例'):'',B('wide','放到最大'))+'<div class="l">蓝方块等比例改大小，四边的白点只拉宽或拉高</div>';
  else h=R(pal('pen',o.col))+R(o.t==='door'?B('turn','换方向'):'',o.raw?B('raw','还原手绘'):o.t==='ink'&&niceOf(o)?B('nice','变图形'):'',o.t==='shape'?B('m-dim','加尺寸 '+(more2==='dim'?'▴':'▾')):'',o.t==='shape'&&!o.star&&(o.kind==='poly'||o.rot)?B('sq','摆正'):'',o.open?B('shut','闭合'):'',o.t==='shape'||o.t==='ink'?icoB('sc-','缩小')+icoB('sc+','放大'):'',slide('w',o.w||.9),o.t==='shape'||o.t==='ink'?dshB(o.ds):'');
  if(o||['fill','dim','door','ink','text','zoom','line'].includes(tool)){const bt=B('m-op','◐ '+opVal()+'%',more2==='op'),i=h.indexOf('class="c any"');
    if(i>0){const j=h.indexOf('</button>',i)+9;h=h.slice(0,j)+bt+h.slice(j)}else if(!h.includes('data-a="m-op"'))h+=R(bt);
    if(more2==='op')h+=`<div class="r op"><span class="l">不透明度</span><input type="range" id="opr" min="10" max="100" step="5" value="${opVal()}" aria-label="不透明度"><span class="l" id="opv">${opVal()}%</span></div>`}
  if(more2==='ds'&&(o?/^(ink|line|shape)$/.test(o.t):/^(ink|line)$/.test(tool))){const c=(o?o.ds:tool==='ink'?SET.dashI:SET.dashL)||'';h+=R(SG(...Object.keys(DSH).map(k=>`<button class="b dsk" data-a="ds-${k}" aria-pressed="${c===k}">${dshI(k)}<small>${DSH[k][0]}</small></button>`)))}
  if(o&&more2==='dim'&&(o.t==='shape'||o.t==='line'))h+=measRow(o);
  if(o?bySize(o):toolSize())h+=o?!mouse||o.t==='leg'||o.t==='text'&&!floats()?'':whHint().replace('滚轮：调大小','鼠标放在它上面滚轮：调大小'):whHint();
  // phones: what a tool does is spelled out the first few times, then the room goes to the drawing (tapping the tool again says it once more)
  {const k=o?'o-'+o.t:tool+(tool==='fill'?SET.fillMode:tool==='rub'?SET.rubMode:''),N=SET.hn=SET.hn||{};if(k!==hintK){hintK=k;N[k]=Math.min(9,(N[k]||0)+1);keep()}P.classList.toggle('few',N[k]>3)}
  if(o)h=leaf(o,h)+acts(o);
  setPan(h);sum();
  palScroll();pop();sizeSoon(); // the box being typed in may just have gone, without a focusout
}
const noG='spellcheck="false" data-gramm="false" data-gramm_editor="false" data-enable-grammarly="false"';
// words used before, offered while the box is still empty (tapping one fills it); kept on this device only
const recents=o=>SET.recent.length&&!o.s.trim()?`<div class="rc"><small>最近用过</small><div>${SET.recent.map((s,i)=>`<button class="b" data-a="rec" data-i="${i}">${esc(s.replace(/\n/g,' '))}</button>`).join('')}</div><button class="b" data-a="recx" aria-label="清掉最近用过的字" title="清掉">✕</button></div>`:'';
// total so far, and an estimate for the empty ones from the proportions on the drawing (grey, never saved)
function sum(){const e=$('sum'),o=selO();if(!e||!o||o.t!=='dim')return;const T=[0,...o.cuts,1],S=dimSum(o),giv=!isNaN(S.want);let n=0,l=0,k=0,u=0;o.vals.forEach((v,i)=>{const x=num(v),w=T[i+1]-T[i];if(x){n+=x;l+=w;k++}else if(!String(v).trim())u+=w});
  $('pan').querySelectorAll('.seg input').forEach((f,i)=>{f.placeholder=giv?(S.rest>0&&S.left?(S.left===1?'='+S.rest:'≈'+Math.round(S.rest*(T[i+1]-T[i])/(u||1))):'第'+(i+1)+'段'):l?'≈'+Math.round(n/l*(T[i+1]-T[i])):'第'+(i+1)+'段';const b=f.nextElementSibling,est=!f.value&&/^[≈=]/.test(f.placeholder);b.hidden=!f.value&&!est;b.textContent=f.value?'✕':'✓';b.classList.toggle('go',!!est);b.title=f.value?'清空这一格':giv&&S.left===1?'填入剩下的长度':'用这个估计的数字';b.setAttribute('aria-label',b.title)});
  const f=$('tsum');f.placeholder=S.full?'='+S.n:'自动';f.nextElementSibling.hidden=!f.value;
  e.className=!giv?'':S.bad?'bad':S.left?'go':'ok';e.textContent=S.odd&&o.sum?'有文字，算不了':!giv?(k&&S.left?'已填 '+S.n:''):S.rest<0?'多了 '+r2(-S.rest):!S.left?(S.rest?'少了 '+S.rest:'✓ 刚好'):S.rest?'还剩 '+S.rest:'没剩了'}
/* Enter or 下一格 in the last empty box: what is left goes in */
function takeRest(o){const f=P.querySelector(`.seg input[data-i="${segI}"]`),m=f&&!f.value&&/^=(.+)$/.exec(f.placeholder);if(m){o.vals[segI]=m[1];commit();panel();drawSel()}}
function focT(){openFull();const f=$('tsum');if(!f)return foc(segI);f.focus({preventScroll:true});f.select();reveal();setTimeout(()=>reveal(),400)}
// the words last used with this colour, anywhere in the file
const legFor=c=>{const k=objs.flatMap(L=>L||[]).filter(o=>o.t==='leg'&&o.bg===c&&o.s.trim()).pop();return {left:k?k.left:SET.legL||'E/P\nS/H\nABS',s:k?k.s:''}};
function grpAct(o,a){
  const A=items(o);if(a.startsWith('gk-'))return toggleKind(o,a.slice(3));
  if(a==='del'){A.forEach(remove);sel=grp=null;commit();panel();return tip('删掉了 '+A.length+' 个（可以撤销）')}
  if(a==='dup'){clip=copyOf(o);const n=copyOf(o);shift(n,12,12);addCopy(n);return tip('已复制；换到别页后，在「选择」里可以贴上')}
  if(a==='send')return pickPage(A);if(a==='join'){const M=joinMarks(A);if(M&&M.length)selectAll(M);return}
  if(a==='sc-'||a==='sc+'){const b=bbox(o);A.forEach(x=>scaleBy(x,a==='sc+'?1.1:1/1.1,(b.x0+b.x1)/2,(b.y0+b.y1)/2));commit();drawSel()}}
const setZk=k=>{SET.zk=r2(k);const o=selO();if(o&&o.t==='zoom'){o.k=SET.zk;draw()}keep()};
const setCol=(kind,c)=>{const o=selO();
  if(o&&o.t==='grp'){for(const x of items(o))if(kind==='hi'?x.t==='fill':x.t!=='fill'&&x.t!=='img'){x.col=c;delete x.cs}commit();return panel()}
  if(kind==='hi'){if(c)SET.hi=c;if(o){if(o.t==='fill')o.col=c;else if('bg' in o)o.bg=c}}else{SET.pens[o?o.t:tool]=c;if(o&&o.t!=='fill'){o.col=c;delete o.cs;delete o.ko}}
  keep();if(o)commit();panel()};
const P=$('pan');
P.addEventListener('pointerdown',e=>{if(e.target.closest('button')&&/^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName))e.preventDefault()}); // keep the keyboard up
/* 5 the mouse wheel over a size or thickness, its buttons or its number, turns it up and down. One turn is one step back in 撤销 */
let whAt=0,whKey='',whT=0;
P.addEventListener('wheel',e=>{
  if(!e.deltaY)return;let b=(e.target.closest('.sl')||{querySelector(){}}).querySelector('[data-a]')||e.target.closest('[data-a]'),z=e.target.closest('.num'),k='';const pm=x=>x&&x.dataset&&/^(.+)[-+]$/.exec(x.dataset.a||'');
  if(e.defaultPrevented)return; // a row of colours that slides
  if(!z){if(!b&&e.target.classList.contains('l')){b=e.target.previousElementSibling;if(!pm(b))b=null}const two=m=>m&&P.querySelector(`[data-a="${m[1]}+"]`)&&P.querySelector(`[data-a="${m[1]}-"]`);let m=pm(b);
    if(!two(m)){ // anywhere else on a chosen mark's panel: its first size
      const t=e.target.closest('textarea,input');if(!selO()||P.scrollHeight>P.clientHeight+1||(t&&(t.type==='range'||t.scrollHeight>t.clientHeight+2)))return;m=[...P.querySelectorAll('[data-a$="-"]')].map(pm).find(two);if(!m)return}
    k=m[1]}else k='%';
  pinPop();
  e.preventDefault();const now=performance.now(),same=whKey===k&&now-whT<900;if(!same)whAt=0;whAt+=e.deltaY;if(Math.abs(whAt)<(e.deltaMode?1:40))return;const up=whAt<0;whAt=0;whKey=k;whT=now;const h0=hp;
  if(z){const o=selO();setZk(Math.max(1,Math.min(20,Math.round(((o&&o.t==='zoom'?o.k:SET.zk)+(up?.1:-.1))*10)/10)));if(o)commit();panel()}else P.querySelector(`[data-a="${k}${up?'+':'-'}"]`).click();
  if(same&&hp===h0+1&&hp>1){hist.splice(hp-1,1);hp--;undoBtns()}},{passive:false});
/* dragging it: the mark (or the size shown on the drawing) follows at once, one step in 撤销 when let go */
let sld=null;
function slideTo(x){
  const S=sld,b=S.el.getBoundingClientRect(),v=slV(S.k,Math.max(0,Math.min(1,(x-b.left-11)/(b.width-22)))),o=S.o,k=S.k;if(v===S.v)return;S.v=v;
  S.el.style.setProperty('--t',slT(k,v).toFixed(3));S.el.setAttribute('aria-valuenow',v);const n=S.el.parentNode.querySelector('b');n.textContent=v+n.dataset.u;
  if(k==='w'){o.w=v;if(S.cs)o.cs=S.cs.map(c=>[c[0],Math.max(.3,Math.min(8,r2(c[1]+v-S.w))),c[2]]);if(o.t!=='ink')SET.w=v}else if(k==='h')SET.hd=o.hd=v;else if(k==='z')o.size=setTz(o.t,v,o.id);
  else if(k==='sz')setTz(tool,v);else SET[{t:'w',i:'inkW',th:'hd',hw:'hiW',rw:'rubW'}[k]]=v;
  if(o){pinPop();clearTimeout(pinT);soon(draw)}else{const r=st.getBoundingClientRect();lastHover={x:r.left+r.width/2,y:r.top+r.height*.36};hoverSoon()}}
P.addEventListener('pointerdown',e=>{const el=e.target.closest('.sd');if(!el||e.button)return;e.preventDefault(); // the keyboard stays up
  const k=el.parentNode.dataset.k,o=/^[whz]$/.test(k)?selO():null;sld={el,k,o,v:null,w:o&&(o.w||.9),cs:o&&o.cs&&cp(o.cs),id:e.pointerId};try{el.setPointerCapture(e.pointerId)}catch(_){}el.classList.add('on');slideTo(e.clientX)});
P.addEventListener('pointermove',e=>{if(sld&&e.pointerId===sld.id)slideTo(e.clientX)});
for(const t of ['pointerup','pointercancel'])P.addEventListener(t,e=>{if(!sld||e.pointerId!==sld.id)return;const o=sld.o;sld.el.classList.remove('on');sld=null;flush();keep();if(o){commit();pinPop()}else{lastHover=null;hoverSoon()}panel();if(o&&typing())setTimeout(()=>reveal(),30)});
P.addEventListener('keydown',e=>{const el=e.target.closest('.sd'),u={ArrowRight:1,ArrowUp:1,ArrowLeft:-1,ArrowDown:-1}[e.key];if(!el||!u)return;e.preventDefault();e.stopPropagation();const k=el.parentNode.dataset.k;P.querySelector(`[data-a="${k}${u>0?'+':'-'}"]`).click();const n=P.querySelector(`.sl[data-k="${k}"] .sd`);if(n)n.focus()});
let holdT,held=false; // hold one of your own colours to drop it
P.addEventListener('pointerdown',e=>{held=false;const b=e.target.closest('[data-my],[data-sub]');clearTimeout(holdT);if(b)holdT=setTimeout(()=>{held=true;const k=b.dataset.c;if(b.dataset.sub){delete SET.sub[k][b.dataset.sub];keep();panel();return tip('换回原来的颜色了')}SET.my[k]=own(k).filter(c=>c!==b.dataset.v);keep();panel();tip('拿掉了这个颜色')},650)});
for(const t of ['pointerup','pointercancel','pointerleave'])P.addEventListener(t,()=>clearTimeout(holdT));P.addEventListener('pointermove',e=>{if(Math.abs(e.movementX)>3)clearTimeout(holdT)});P.addEventListener('contextmenu',e=>{if(e.target.closest('.ps'))e.preventDefault()});
P.addEventListener('click',e=>{
  if(held){held=false;return}
  const b=e.target.closest('button');if(!b)return;if(b.dataset.c)return setCol(b.dataset.c,b.dataset.v);
  if(b.dataset.eye)return eyeOn(b.dataset.eye,b.dataset.v);
  if(b.dataset.any){const k=b.dataset.any;return colorPick(b.dataset.v,c=>{if(!fixedOf(k).includes(c))SET.my[k]=[c,...own(k).filter(q=>q!==c)].slice(0,10);setCol(k,c)})}
  const a=b.dataset.a,o=selO(),i=+b.dataset.i;if(!a)return;
  if(a==='ed'){if(paged()){more2='';SET.edOff=false}else if(floats())full=false;else SET.edOff=!folded(o)&&!/^(text|leg|dim)$/.test(o.t);keep();return panel()}if(a==='q-add'){adding=!adding;if(adding&&tool!=='sel'&&!fm())tool='sel';panel();return tip(adding?'点别的标注，一个一个加进来；再点一下就拿掉。按一次 ＋ 结束':'加选结束了，选中的还在',adding?5000:1800)}if(a==='q-col'){qcol=!qcol;qdim=qwid=false;return panel()}if(a==='q-dim'){qdim=!qdim;qcol=qwid=false;return panel()}if(a==='q-wid'){qwid=!qwid;qcol=qdim=false;return panel()}if(a==='q-more')return openFull();if(a==='q-edit'){openFull();const t=$('tx');if(o.t==='dim')foc(segI);else if(t){t.focus();t.setSelectionRange(t.value.length,t.value.length)}return}
  if(o&&a==='lock')return toggleLock(o);if(lk(o)&&a!=='dup'&&a!=='m-cp')return;if(a==='dup'&&more2==='cp'){keepLeaf=true;queueMicrotask(()=>keepLeaf=false)}
  if(o&&a==='m-cp'){more2=more2==='cp'?'':'cp';return panel()}
  if(o&&o.t==='grp')return grpAct(o,a);
  if(a.startsWith('ds-')){const v=a.slice(3);if(o){if(v)o.ds=v;else delete o.ds;if(o.cs)o.cs=o.cs.map(c=>[c[0],c[1],c[2],v]);commit()}if((o?o.t:tool)==='line')SET.dashL=v;else if(!o)SET.dashI=v}
  if(a.startsWith('sm-'))SET.selMode=a.slice(3);if(a.startsWith('dr-'))SET.doorMode=a.slice(3);
  if(a.startsWith('ep-')){const i=+a[3];epick=epick===i?null:i;return panel()}
  if(a.startsWith('f-'))SET.fillMode=a.slice(2);else if(a.startsWith('r-')){SET.rubMode=a.slice(2);unpend()}else if(a==='ask'){SET.rubAsk=SET.rubAsk===false;unpend()}else if(a.startsWith('d-')&&a!=='del')SET.dimMode=a.slice(2);else if(a.startsWith('l-')){SET.lineSt=a.slice(2);delete SET.e0;delete SET.e1}else if(/^te[01]-/.test(a)){const t={st:SET.lineSt,e0:SET.e0,e1:SET.e1},v=a.slice(4);setEnd(t,+a[2],v==='none'?'':v);SET.lineSt=t.st;SET.e0=t.e0;SET.e1=t.e1}
  else if(/^[hr]w[-+]$/.test(a)){const k=a[0]==='h'?'hiW':'rubW';SET[k]=Math.max(2,Math.min(60,SET[k]+(a[2]==='+'?1:-1)*(SET[k]>=12?4:2)))}
  else if(a==='level')SET.level=SET.level===false;
  else if(a.startsWith('k-')){SET.zk=+a.slice(2);if(o){o.k=SET.zk;commit()}}
  else if(a==='thin')SET.thin=!SET.thin;
  else if(a==='hiflat')SET.hiFlat=!SET.hiFlat;else if(a==='pown')SET.pourOwn=SET.pourOwn===false;
  else if(a==='i-'||a==='i+')SET.inkW=Math.max(.4,Math.min(8,r2(SET.inkW+(a==='i+'?.4:-.4))));
  else if(a==='t-'||a==='t+')SET.w=Math.max(.3,Math.min(8,r2(SET.w+(a==='t+'?.3:-.3))));
  else if(a==='sz-'||a==='sz+')setTz(tool,stepT(tz(),a==='sz+'));
  else if(a==='th-'||a==='th+')SET.hd=stepH(SET.hd||6,a==='th+');
  else if(a==='abc'){SET.abc=!SET.abc;keep();panel();return foc(segI)}
  else if(a==='m-op'||a==='m-ord'||a==='m-dim'||a==='m-ds'){more2=more2===a.slice(2)?'':a.slice(2);if(more2)setTimeout(()=>$('pan').scrollTop=1e4)}
  else if(a==='more')SET.more=!SET.more;
  else if(a==='nx'){if(inTot&&$('tsum')){inTot=false;const e=o.vals.findIndex(v=>!String(v).trim());return foc(Math.max(0,e))}takeRest(o);return segI===o.vals.length-1&&nextDim()?0:foc((segI+1)%o.vals.length)}
  else if(a==='paste'&&clip){addCopy(cp(clip));return}
  else if(o){
    if(a==='del'){remove(o);commit();return panel()}
    if(a==='crop')return cropPic(o);if(a==='even'){const m=picOf(o.key),h=o.w*m.naturalHeight/m.naturalWidth;o.y+=(o.h-h)/2;o.h=h;commit();return select(o)}if(a==='rot')return rotate(o);
    if(a==='d2-pick'){edgeOf=o.id;tool='sel';qdim=false;more2='';panel();return tip('点要量的那条边，可以一条接一条；点别的地方就结束',4000)}
    if(a==='d2-all')return measure(o,outlineOf(o).map((_,i)=>i).slice(0,o.open?-1:undefined));if(a.startsWith('d2-'))return measure(o,a.slice(3));
    if(a==='raw'){const k={t:'ink',strokes:o.raw,col:o.col,w:o.w,id:nid()};if(o.ds)k.ds=o.ds;if(o.op!==undefined)k.op=o.op;k.nice=cp(o);delete k.nice.raw;k.nice.of=inkSig(k);
      objs[cur]=list().map(x=>x===o?k:x);lastInk=null;commit();select(k);return tip('变回手绘了；点「变图形」可以再换回来')}
    if(a==='nice'){const k=niceOf(o);if(!k)return;k.id=nid();k.raw=o.strokes;k.col=o.col;k.w=o.w;delete k.ds;if(o.ds)k.ds=o.ds;delete k.op;if(o.op!==undefined)k.op=o.op;objs[cur]=list().map(x=>x===o?k:x);lastInk=null;commit();select(k);return tip('变成'+shapeName(k)+'了')}
    if(a==='shut'){delete o.open;commit();return select(o)}
    if(a==='sq'){if(o.kind==='poly')o.pts=squared(o.pts,.3,o.open);else o.rot=Math.round((o.rot||0)/(Math.PI/2))*(Math.PI/2);commit();return select(o)}
    if(a==='sc-'||a==='sc+'){const k=a==='sc+'?1.1:1/1.1,b=bbox(o),cx=(b.x0+b.x1)/2,cy=(b.y0+b.y1)/2,m=p=>{p[0]=r2(cx+(p[0]-cx)*k);p[1]=r2(cy+(p[1]-cy)*k)};if(o.strokes)o.strokes.forEach(q=>q.forEach(m));else if(o.pts)o.pts.forEach(m);else{o.rx*=k;o.ry*=k}}
    if(a==='wide'){const k=Math.min((vp.width-40)/o.w,(vp.height-40)/o.h);o.w*=k;o.h*=k;o.x=(vp.width-o.w)/2;o.y=(vp.height-o.h)/2}
    if(a==='dup'){clip=cp(o);const n=cp(o);shift(n,12,12);add(n,1);commit();select(n);return tip('已复制；换到别页后，在「选择」里可以贴上')}
    if(a==='send')return pickPage([o]);if(a.startsWith('z-')&&a.length>2)return order(o,a.slice(2));
    if(a.startsWith('s-'))o.st=a.slice(2);if(/^e[01]-/.test(a)){const v=a.slice(3);setEnd(o,+a[1],v==='none'?'':v);SET.lineSt=o.st;SET.e0=o.e0;SET.e1=o.e1}if(a==='flip'){o.pts.reverse();if(!ended(o))setEnd(o,1,'open')}
    if(a==='join')dropCut(o,i);
    if(a==='split'){const T=[0,...o.cuts,1];addCut(o,(T[segI]+T[segI+1])/2);tip('加了断点，拖圆点到要的位置')}
    if(a==='cutpick')return tip('点蓝色线上要分开的地方，可以一直加；点圆点就去掉那个断点',6000);
    if(a==='nocut'){const k=o.vals.map(num),t=o.sum||(k.every(v=>!isNaN(v)&&v)?String(r2(k.reduce((x,v)=>x+v,0))):'');delete o.sum;o.cuts=[];o.vals=[t];segI=0}
    if(a==='segx'){const f=P.querySelector(`.seg input[data-i="${i}"]`),g=/^[≈=](.+)$/.exec(f.placeholder);o.vals[i]=f.value?'':g?g[1]:'';commit();panel();drawSel();return foc(i)}
    if(a==='sumx'){delete o.sum;commit();panel();drawSel();return focT()}
    if(a==='side')o.side*=-1;if(a==='tot')SET.tot=o.tot=!o.tot;if(a==='tick'||a==='arrow')o.st=a;
    if(a==='z-'||a==='z+'){o.size=setTz(o.t,stepT(o.size,a==='z+'),o.id);if(typing())setTimeout(()=>reveal(),30)}
    if((a==='w-'||a==='w+')&&o.t!=='img'){o.w=Math.max(.3,Math.min(8,r2(o.w+(a==='w+'?.3:-.3))));if(o.cs)o.cs=o.cs.map(c=>[c[0],Math.max(.3,Math.min(8,r2(c[1]+(a==='w+'?.3:-.3)))),c[2],c[3]]);if(o.t!=='ink')SET.w=o.w}
    if(a==='h-'||a==='h+')SET.hd=o.hd=stepH(o.hd||6,a==='h+');
    if(a==='ko'){if(o.ko)delete o.ko;else o.ko=1}
    if(a==='turn')o.dir='LRUD'[('LRUD'.indexOf(o.dir)+1)%4];
    if(a==='legfor'){const b=bbox(o),k=add({t:'leg',x:0,y:0,...legFor(o.col),size:tz('leg'),col:pen('leg'),bg:o.col}),q=bbox(k),w=q.x1-q.x0,h=q.y1-q.y0;shift(k,(b.x1+8+w<vp.width?b.x1+8:Math.max(4,b.x0-8-w))-q.x0,Math.max(4,Math.min(vp.height-h-4,(b.y0+b.y1-h)/2))-q.y0);commit();select(k);openFull();if(!k.s){const t=$('tx');if(t)t.focus({preventScroll:true})}else tip('同一个颜色用过「'+k.s.replace(/\n/g,' ')+'」，先帮你填上');return}
    if(a==='all')return recolor(o.col);
    if(a==='rec'){o.s=SET.recent[i];commit();panel();const t=$('tx');t.focus({preventScroll:true});t.setSelectionRange(t.value.length,t.value.length);return}
    if(a==='recx'){SET.recent=[];keep();return panel()}
    commit();
  }
  keep();panel();drawSel();
});
function foc(j){openFull();const f=P.querySelector(`.seg input[data-i="${j}"]`);if(f){f.focus({preventScroll:true});f.select();f.scrollIntoView({inline:'center',block:'nearest'});reveal();setTimeout(()=>reveal(),400)}}
// keep the part being filled in on screen (the panel or the keyboard may have covered it)
/* Brings the chosen mark into what can really be seen: above the palette and the keyboard, below the buttons. A mark that fits is shown
   whole, of a larger one the middle. loose = only when it is (nearly) out of sight, for a mark just picked. */
function reveal(loose){
  const o=selO();if(!o||!vp||g||pinch||view)return;let b;if(o.t==='dim'){const q=dimGeo(o),c=q.at(((q.T[segI]||0)+(q.T[segI+1]??1))/2);b={x0:c[0]-12/V.s,x1:c[0]+12/V.s,y0:c[1]-12/V.s,y1:c[1]+12/V.s}}else b=bbox(o);
  const r=st.getBoundingClientRect(),v=window.visualViewport,vt=lift&&v?v.offsetTop:0,vb=lift&&v?vt+v.height:innerHeight,up=document.body.classList.contains('kb')?0:$('nav').getBoundingClientRect().bottom-r.top,d=$('dock').getBoundingClientRect(),dk=!$('dock').hidden;
  let T=Math.max(up,vt-r.top)+12,B=Math.min(r.height,vb-r.top)-12,L=12,R=r.width-12;if(dk&&!floats())B=Math.min(B,d.top-r.top-12);
  const X0=b.x0*V.s+V.x,X1=b.x1*V.s+V.x,Y0=b.y0*V.s+V.y,Y1=b.y1*V.s+V.y,cx=(X0+X1)/2;
  if(dk&&floats()&&cx+r.left>d.left-20&&cx+r.left<d.right+20){if($('dock').classList.contains('up'))T=Math.max(T,d.bottom-r.top+12);else B=Math.min(B,d.top-r.top-12)}if(B<T+30)B=T+30;
  if(loose){const w=Math.min(X1,R)-Math.max(X0,L),h=Math.min(Y1,B)-Math.max(Y0,T);if(w>Math.min(24,(X1-X0)*.6)&&h>Math.min(24,(Y1-Y0)*.6))return}
  const go=(a,z,lo,hi)=>z-a<=hi-lo?(a<lo?lo-a:z>hi?hi-z:0):((a+z)/2<lo||(a+z)/2>hi?(lo+hi)/2-(a+z)/2:0),dx=go(X0,X1,L,R),dy=go(Y0,Y1,T,B);
  if(Math.abs(dx)>1||Math.abs(dy)>1){if(PHONE&&typing()&&!beforeKb)beforeKb={V:{...V},f:fitted,p:cur};glide(()=>{V.x+=dx;V.y+=dy;fitted=false;place()})}}
function recolor(from){ // pick a colour, then every fill and label of this one changes
  P.innerHTML=R('<span class="l">把所有页的</span>',`<span class="c" style="background:${from}"></span>`,'<span class="l">换成：</span>')+R(pal('hi','',0,'',0).replace(/data-c="hi"/g,'data-to="1"').replace('data-any="hi"','data-anyto="1"'),B('x','取消'));
  const go=c=>{let n=0;for(const L of objs)for(const o of L||[]){if(o.t==='fill'&&o.col===from){o.col=c;n++}if(o.bg===from){o.bg=c;n++}}commit();panel();tip('换了 '+n+' 处')};
  P.querySelectorAll('[data-to]').forEach(b=>b.onclick=e=>{e.stopPropagation();go(b.dataset.v)});P.querySelector('[data-anyto]').onclick=e=>{e.stopPropagation();colorPick(from,go)};
}
const glass=()=>$('app').style.setProperty('--pa',SET.pa+'%');glass();
P.addEventListener('input',e=>{const t=e.target,o=selO();if(t.id==='zk'){const v=parseFloat(t.value.replace(',','.'));if(v>=100&&v<=2000)setZk(v/100);return}if(t.id==='opr'){const v=t.value/100;$('opv').textContent=t.value+'%';P.querySelector('[data-a=m-op]').textContent='◐ '+t.value+'%';if(!o){(SET.ops=SET.ops||{})[tool]=v;keep()}if(o){if(v<1)o.op=v;else delete o.op;$('pg').querySelectorAll(`[data-o="${o.id}"]`).forEach(n=>n.setAttribute('opacity',r2(alpha(o))))}return}
  if(!o)return;
  if(t.id==='tsum'){if(t.value.trim())o.sum=t.value.trim();else delete o.sum}else if(t.dataset.i)o.vals[+t.dataset.i]=t.value;else if(t.id==='tx')o.s=t.value;else if(t.id==='lx'){o.left=t.value;SET.legL=t.value;keep()}draw();sum();if(t.id==='tx'||t.id==='lx'){tall1();clearTimeout(growT);growT=setTimeout(()=>{if(typing())reveal()},300)}});let growT;
P.addEventListener('change',e=>{const t=e.target;if(t.id==='zk'){commit();return panel()}if(t.id==='tx'&&t.value.trim()){SET.recent=[t.value.trim(),...SET.recent.filter(s=>s!==t.value.trim())].slice(0,12);keep()}commit()});
let inTot=false; // the total was the last box typed in
P.addEventListener('focusin',e=>{if(e.target.id==='tsum')inTot=true;if(e.target.dataset.i&&e.target.tagName==='INPUT'){inTot=false;segI=+e.target.dataset.i;drawSel()}});
P.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.id==='tsum'){e.preventDefault();const o=selO(),i=o.vals.findIndex(v=>!String(v).trim());commit();if(i<0)e.target.blur();else foc(i);return}
  if(e.key==='Enter'&&e.target.dataset.i){e.preventDefault();const o=selO();segI=+e.target.dataset.i;takeRest(o);if(segI<o.vals.length-1)foc(segI+1);else{commit();if(!nextDim()&&document.activeElement)document.activeElement.blur()}}if(e.key==='Escape')e.target.blur()});
$('bar').innerHTML='<button class="u" data-u="-1" aria-label="撤销"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 4.5L4 9l4.5 4.5M4.5 9H14a5 5 0 0 1 0 10h-3.5"/></svg></button><button class="u" data-u="1" aria-label="重做"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M15.5 4.5L20 9l-4.5 4.5M19.5 9H10a5 5 0 0 0 0 10h3.5"/></svg></button>'+TOOLS.map(([k,t,s])=>`<button data-t="${k}"><svg viewBox="0 0 24 24" aria-hidden="true">${s}</svg>${t}</button>`).join('');
$('bar').onclick=e=>{const b=e.target.closest('button');if(b&&b.dataset.t===tool&&!sel&&P.classList.contains('few')&&!floats()){const t=[...P.querySelectorAll('div.l:not(.wh)')].map(x=>x.textContent).join('');if(t)tip(t,5000)}epick=null;if(b&&b.dataset.u)return step(+b.dataset.u);if(b)unpick();if(b&&LP)LP.close();if(b){pend=null;autoFold=full=qcol=false;tool=b.dataset.t;sel=null;{const k=layOf(tool),n=(LAY.find(l=>l[0]===k)||[])[1];if(n&&(lay.hide[k]||lay.lock[k])){delete lay.hide[k];delete lay.lock[k];layBtn();tip('「'+n+'」图层已打开')}}lastInk=null;tidy();draw();panel()}};
function tidy(){objs=objs.map(L=>(L||[]).filter(o=>!(o.t==='text'&&!o.s.trim())))} // text boxes left empty

/* ---------- the palette: moved by its grip, folded into a round button in a corner ---------- */
// places are fractions of the free space, so it stays inside and keeps to its edge when it or the window changes size
const floats=()=>matchMedia('(min-width:700px)').matches,beside=()=>floats()||DK.mini, // a chosen mark's options go next to it, on phones only while the palette is folded
  DK=SET.dock=Object.assign({x:.5,y:1,mini:false,mx:1,my:1},SET.dock);
function area(){const a=$('app'),t=$('top').offsetHeight;return {w:a.clientWidth,h:a.clientHeight-lift,t:t+50}}
function dock(){
  const d=$('dock'),m=$('mini'),A=area(),M=8,set=(e,fx,fy)=>{e.style.left=M+fx*Math.max(0,A.w-e.offsetWidth-2*M)+'px';e.style.top=A.t+fy*Math.max(0,A.h-A.t-e.offsetHeight-M)+'px'};
  if(folding)return;d.hidden=DK.mini;m.hidden=!DK.mini;if((!!selO()&&beside())!==($('pan').parentNode===$('pop')))setTimeout(panel);else setTimeout(pop);
  if(DK.mini)return set(m,DK.mx,DK.my);
  if(floats()){d.classList.toggle('up',DK.y<.4);set(d,DK.x,DK.y)}else{d.classList.remove('up');d.style.left=d.style.top=''}
}
// the chosen mark's options sit beside it: above if there is room, else below, right, left; away while it is being moved
// while a size is being changed the panel stays where it is, so its buttons don't slide away from the pointer: until the mouse leaves it, or a moment after the last tap
let pin=null,pinT=0,inPop=false;
function pinPop(){if(P.parentNode!==$('pop')||$('pop').hidden||!sel)return;pin=sel;clearTimeout(pinT);if(!inPop)pinT=setTimeout(unpin,1500)}
function unpin(){if(!pin)return;clearTimeout(pinT);pin=null;const e=$('pop'),x=e.offsetLeft,y=e.offsetTop;pop();const dx=x-e.offsetLeft,dy=y-e.offsetTop;if(!e.hidden&&(dx||dy)&&!calm.matches)e.animate([{transform:`translate(${dx}px,${dy}px)`},{transform:'none'}],{duration:180,easing:'ease-out'})}
$('pop').addEventListener('pointerenter',e=>{if(e.pointerType==='mouse'){inPop=true;clearTimeout(pinT)}});
$('pop').addEventListener('pointerleave',e=>{if(e.pointerType==='mouse'){inPop=false;if(pin){clearTimeout(pinT);pinT=setTimeout(unpin,250)}}});
P.addEventListener('click',e=>{const b=e.target.closest('[data-a]');if(b&&b.hidden)return;if(b&&/[-+]$/.test(b.dataset.a))pinPop();else if(b&&/^(q-|m-)/.test(b.dataset.a)){pin=null;clearTimeout(pinT)}},true);
function pop(){
  if(pend)ask();
  const e=$('pop'),o=vp&&selO(),on=o&&$('pan').parentNode===e&&!(g&&g.mv)&&!pinch;e.hidden=!on;if(!on){pin=null;return}
  const a=$('app').getBoundingClientRect(),r=st.getBoundingClientRect(),A=area(),b=bbox(o),X=r.left-a.left+V.x,Y=r.top-a.top+V.y,w=e.offsetWidth,h=e.offsetHeight,G=PHONE?20:14,M=8,top=$('top').offsetHeight+M;
  const lim=(v,lo,hi)=>Math.max(lo,Math.min(Math.max(lo,hi),v)),R={l:X+b.x0*V.s,r:X+b.x1*V.s,t:Y+b.y0*V.s,b:Y+b.y1*V.s},cx=(R.l+R.r)/2,cy=(R.t+R.b)/2;
  const boxes=[[R.l-6,R.t-6,R.r+6,R.b+6],...[DK.mini?'mini':'dock','nav'].map(i=>{const q=$(i).getBoundingClientRect();return [q.left-a.left,q.top-a.top,q.right-a.left,q.bottom-a.top]})];
  if(pin===sel){e.style.left=lim(e.offsetLeft,M,A.w-w-M)+'px';e.style.top=lim(e.offsetTop,top,A.h-h-M)+'px';return}pin=null;
  let best=null;for(const [x,y] of [[cx-w/2,R.t-h-G],[cx-w/2,R.b+G],[R.r+G,cy-h/2],[R.l-w-G,cy-h/2]]){
    const l=lim(x,M,A.w-w-M),t=lim(y,top,A.h-h-M),s=boxes.reduce((n,q)=>n+Math.max(0,Math.min(l+w,q[2])-Math.max(l,q[0]))*Math.max(0,Math.min(t+h,q[3])-Math.max(t,q[1])),0);
    if(!best||s<best.s-1)best={s,l,t}}
  e.style.left=best.l+'px';e.style.top=best.t+'px';
}
// folding: the palette shrinks into the round button, and grows out of it again
let folding=0,foldN=0;
function fold(on){
  if(DK.mini===on)return;const d=$('dock'),m=$('mini'),job=++foldN,R=e=>e.getBoundingClientRect(),from=R(on?d:m);
  const clean=()=>{for(const e of [d,m])e.getAnimations().forEach(a=>a.cancel());for(const k of ['position','width','bottom','pointer-events','transform-origin','transform'])d.style.removeProperty(k)};
  clean();DK.mini=on;keep();folding=0;dock();
  if(calm.matches||!from.width)return;
  folding=job;setTimeout(()=>{if(foldN!==job)return;folding=0;clean();dock()},290); // by the clock: an animation stands still in a page not being shown
  const T={duration:270,easing:'cubic-bezier(.3,.8,.3,1)',fill:'forwards'};let D,M;
  if(on){M=R(m);D=from;d.hidden=false;const a=R($('app'));Object.assign(d.style,{position:'absolute',left:D.left-a.left+'px',top:D.top-a.top+'px',width:D.width+'px',bottom:'auto'})}else{M=from;D=R(d)}
  const k=M.width/D.width,small={transform:`translate(${M.left+M.width/2-D.left-D.width*k/2}px,${M.top+M.height/2-D.top-D.height*k/2}px) scale(${k})`,opacity:0},big={transform:'none',opacity:1};
  d.style.transformOrigin='0 0';d.style.pointerEvents='none';d.animate(on?[big,{...small,opacity:.3,offset:.8},small]:[small,{opacity:1,offset:.5},big],T);
  if(on)m.animate([{transform:'scale(.3)',opacity:0},{transform:'scale(.3)',opacity:0,offset:.45},{transform:'none',opacity:1}],T);
}
const frac=(p,size,lo,hi)=>{const s=hi-lo-size;return s>0?Math.max(0,Math.min(1,(p-lo)/s)):.5};
for(const id of ['grip','mini']){
  const el=$(id);let s=null;
  el.addEventListener('pointerdown',e=>{if(e.target.closest('#foldb'))return;e.preventDefault();const b=(id==='grip'?$('dock'):el).getBoundingClientRect(),a=$('app').getBoundingClientRect();try{el.setPointerCapture(e.pointerId)}catch(_){}s={x:e.clientX,y:e.clientY,l:b.left-a.left,t:b.top-a.top,w:b.width,h:b.height,ax:a.left,ay:a.top,mv:false}});
  el.addEventListener('pointermove',e=>{if(!s)return;const dx=e.clientX-s.x,dy=e.clientY-s.y;if(!s.mv&&Math.hypot(dx,dy)<7)return;s.mv=true;const A=area();
    if(id==='mini'){DK.mx=frac(s.l+dx,s.w,8,A.w-8);DK.my=frac(s.t+dy,s.h,A.t,A.h-8)}else if(floats()){DK.x=frac(s.l+dx,s.w,8,A.w-8);DK.y=frac(s.t+dy,s.h,A.t,A.h-8)}else{$('dock').style.transform=`translateY(${Math.max(0,dy)}px)`;return}dock()});
  const end=e=>{if(!s)return;const S=s,A=area(),px=e.clientX-S.ax,py=e.clientY-S.ay,dy=e.clientY-S.y;s=null;
    const D=$('dock'),back=()=>{const t=D.style.transform;D.style.transform='';if(t&&!DK.mini)D.animate([{transform:t},{transform:'none'}],{duration:180,easing:'ease-out'})};
    if(e.type==='pointercancel'){back();keep();return dock()}
    if(id==='mini'){if(!S.mv)return fold(false);DK.mx=DK.mx<.5?0:1;DK.my=DK.my<.5?0:1;keep();return dock()}
    const cx=Math.min(px,A.w-px)<110,cy=py<A.t+70||A.h-py<110; // let go in a corner
    if(!S.mv||(floats()?cx&&cy:dy>40)){if(S.mv&&floats()){DK.mx=px<A.w/2?0:1;DK.my=py<A.h/2?0:1;DK.x=.5;DK.y=DK.my}fold(true);return}back();
    if(DK.y>.82)DK.y=1;if(DK.y<.15)DK.y=0;if(Math.abs(DK.x-.5)<.12)DK.x=.5;keep();dock()};
  el.addEventListener('pointerup',end);el.addEventListener('pointercancel',end);
  el.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();fold(id==='grip')}});
}
$('foldb').onclick=()=>{autoFold=false;fold(true)};
new ResizeObserver(()=>dock()).observe($('dock'));new ResizeObserver(()=>dock()).observe($('app'));

$('ask').onclick=e=>{const b=e.target.closest('button');if(!b||!pend)return;if(b.dataset.y){const q=pend,was=SET.rubMode;SET.rubMode='lasso';rub({mv:true,pen:q,p:q[0],sure:true});SET.rubMode=was}else unpend()};

/* ---------- top bar and keys ---------- */
$('full').onclick=()=>viewOn(true);$('vf').onclick=()=>{SET.fs=SET.fs===false;keep();fsBtn();if(SET.fs)goFull();else if(document.fullscreenElement){fsKeep=true;document.exitFullscreen().catch(()=>{fsKeep=false})}};$('vx').onclick=()=>viewOn(false);$('vz').onclick=()=>glide(fit);$('vp').onclick=()=>goPage(cur-1);$('vn').onclick=()=>goPage(cur+1);$('vt').onclick=()=>{if(REF)return pickPage();SET.strip=SET.strip===false;keep();viewBar()};$('vs').onclick=e=>{const b=e.target.closest('button');if(b)goPage(+b.dataset.p)};
$('undo').onclick=()=>step(-1);$('redo').onclick=()=>step(1);$('prev').onclick=()=>goPage(cur-1);$('next').onclick=()=>goPage(cur+1);$('fit').onclick=fit;
/* pages by picture, list or number. A page's name is the user's (pnames) or comes from its own heading (ptitles);
   pages without one follow the page before: Kitchen, Kitchen (2)… */
let pnames=[],ptitles=[],tbase=[];
/* 全屏: the finished page alone. Swipe or ‹ › to turn pages, tap to hide the bar, the strip jumps. */
var view=false;let viewTap=null;
function viewOn(on){
  if(on===view||(on&&!vp))return;if(on){if(LP)LP.close();unpick();pend=null;select(null);tidy()}view=on;document.body.classList.toggle('view',on);$('vw').hidden=!on;$('vw').classList.remove('off');draw.sp=null;draw();
  const el=document.documentElement;try{if(on&&SET.fs!==false&&el.requestFullscreen&&!document.fullscreenElement)goFull();if(!on&&document.fullscreenElement)document.exitFullscreen().catch(()=>{})}catch(_){}
  refMode();if(on)viewBar();else{dock();if(!det&&vp)analyse()}for(const t of [0,250,700])setTimeout(()=>{if(vp&&(on?view&&!g:!view))fit()},t)}
// Chrome on Android shows its own "how to leave" note at the bottom for some seconds; a page can't shorten it, only keep clear of it
function goFull(){document.documentElement.requestFullscreen().then(()=>{if(PHONE){$('vw').classList.add('note');clearTimeout(goFull.t);goFull.t=setTimeout(()=>$('vw').classList.remove('note'),6000)}}).catch(()=>{})}
const fsBtn=()=>{const b=$('vf'),can=!!document.documentElement.requestFullscreen;b.hidden=!can;b.setAttribute('aria-pressed',SET.fs!==false);b.title=b.ariaLabel=SET.fs!==false?'改成只收起工具':'改成浏览器全屏'};
let fsKeep=false;document.addEventListener('fullscreenchange',()=>{if(!document.fullscreenElement&&view&&!fsKeep)viewOn(false);fsKeep=false});
async function viewBar(){
  if(!view)return;$('vt').innerHTML=cur+1+(REF?'':' / '+pageN)+`<span> ${esc(pname(cur))}</span>`;$('vp').disabled=!cur;$('vn').disabled=cur>=pageN-1;fsBtn();const s=$('vs');s.hidden=SET.strip===false;
  if(s.hidden){for(const i of [cur+1,cur-1])if(i>=0&&i<pageN)await thumbOf(i).catch(()=>{});return} // the next pages ready for the slide
  if(s.childElementCount!==pageN||s.doc!==doc){s.doc=doc;s.innerHTML=Array.from({length:pageN},(_,i)=>`<button data-p="${i}" aria-label="第 ${i+1} 页"><span></span><small>${i+1}</small></button>`).join('')}
  s.querySelectorAll('button').forEach((b,i)=>b.setAttribute('aria-current',i===cur));const c=s.children[cur];if(c)s.scrollTo({left:c.offsetLeft-s.clientWidth/2+c.offsetWidth/2,behavior:'smooth'});
  const my=s.job=(s.job||0)+1;for(const i of Array.from({length:pageN},(_,i)=>i).sort((a,b)=>Math.abs(a-cur)-Math.abs(b-cur))){const q=await thumbOf(i).catch(()=>null);if(s.job!==my||!view)return;const b=s.children[i];if(q&&b)b.firstElementChild.replaceChildren(q)}}

const pname=n=>{const of=k=>pnames[k]||ptitles[k]||'';if(of(n))return of(n);let k=n,c=1;while(k-->0){const t=of(k);if(t==='空白页')continue;c++;if(t)return t+' ('+c+')'}return ''}; // an inserted blank page doesn't pass its name on
const here=()=>{const t=pname(cur);$('fn').textContent=name+(t?' · '+t:'')};
async function readTitles(){
  const d=doc,T=[];for(let n=0;n<pageN;n++){try{const c=await (await d.getPage(n+1)).getTextContent(),L=[];let y=null;for(const t of c.items){if(!t.str.trim())continue;if(y===null||Math.abs(t.transform[5]-y)>3)L.push('');y=t.transform[5];L[L.length-1]+=t.str}
      const A=L.map(x=>x.trim()).filter(x=>x&&x.length<=40);T[n]=((A.length&&A.length<=2?A[A.length-1]:A[0])||'').replace(/[:：]$/,'')}catch(_){T[n]=''}if(doc!==d)return}
  ptitles=T;here();if(view)viewBar()}
async function thumbOf(n){ // the page small, with its marks
  const d=doc;if(!tbase[n]){const w=(await d.getPage(n+1)).getViewport({scale:1}).width;let c=await render(n,Math.max(1,400/w));if(doc!==d)return null;const k=300/c.width,q=document.createElement('canvas');q.width=300;q.height=Math.round(c.height*k);const x=q.getContext('2d');x.imageSmoothingQuality='high';x.drawImage(c,0,0,q.width,q.height);tbase[n]={c:q,s:300/w}}
  const b=tbase[n],c=document.createElement('canvas');c.width=b.c.width;c.height=b.c.height;const x=c.getContext('2d');x.drawImage(b.c,0,0);x.setTransform(b.s,0,0,b.s,0,0);x.lineCap=x.lineJoin='round';paintAll(x,(objs[n]||[]).filter(vis).flatMap(o=>prims(o)).filter(p=>p.k!=='z'));return c}
$('pno').onclick=()=>pickPage();
function pickPage(send,at=cur){ // send: the marks to put on the page chosen; without it, the page is chosen first (`at`) and the bar below says what to do with it; a second tap opens it
  const V3=[['pic','缩略图'],['list','清单'],['num','页码']],v=SET.pv||'pic',N=Array.from({length:pageN},(_,i)=>i),cnt=i=>(objs[i]||[]).length;
  const nm=i=>`<span class="pn"><b>${i+1}</b> <span>${esc(pname(i))}</span></span>`,ed=i=>send?(i===cur?'<small>这一页</small>':''):`<button class="pe" data-e="${i}" aria-label="改第 ${i+1} 页的名字">✎</button>`;
  const cb=typeof send==='function'?send:null;if(cb)send=null;if(send&&!send.length)return;const mv=SET.sendMove!==false;
  dlg(`<div class="ph"><h2>${send?'放到哪一页？':cb?'参照哪一页？':'页面'}</h2><div class="r" style="margin:0">${V3.map(([k,t])=>`<button class="btn" data-v="${k}" aria-pressed="${v===k}">${t}</button>`).join('')}</div></div>${send?`<div class="r sd"><button class="btn" data-m="1" aria-pressed="${mv}">移动</button><button class="btn" data-m="" aria-pressed="${!mv}">复制</button><span class="l">${send.length} 个标注，点一页就放过去</span></div>`:''}<div class="pg-${v}" id="pgs">${N.map(i=>v==='num'?`<button class="btn${i===(send||cb?cur:at)?' pri':''}" data-p="${i}"${send&&i===cur?' disabled':''}>${i+1}${cnt(i)?'•':''}</button>`
    :`<div class="pc${i===(send||cb?cur:at)?' on':''}"><button class="pt" data-p="${i}" data-t="${i}"${send&&i===cur?' disabled':''} aria-label="第 ${i+1} 页"></button><div class="pl">${nm(i)}${ed(i)}</div>${v==='list'?`<small>${cnt(i)?cnt(i)+' 个标注':'还没标注'}</small>`:cnt(i)?'<i title="有标注"></i>':''}</div>`).join('')}</div><p class="note" style="margin:10px 0 0">${send?'放过去后会跳到那一页，位置不变。可以撤销。':cb?'':'再点一次就打开。'+(v==='num'?'有 • 的页已经有标注。':(pageN>1?(PHONE?'按住再拖':'拖动')+'可以换位置。':'')+'点 ✎ 改名字。'+(v==='pic'?'红点 = 有标注。':''))}</p>${send||cb?'':pageB()}`);
  const D=$('dlg');D.classList.add('wide');const open=D.firstElementChild;const bar=!send&&!cb,to=async f=>{D.hidden=true;if(at!==cur)await goPage(at);f&&f()};
  const say=()=>{if(!bar)return;$('pgat').innerHTML=`<b>第 ${at+1} 页</b> ${esc(pname(at))}${at===cur?' <small>· 现在这页</small>':''}`;D.querySelectorAll('[data-p]').forEach(b=>{const on=+b.dataset.p===at;if(v==='num')b.classList.toggle('pri',on);else b.closest('.pc').classList.toggle('on',on);b.setAttribute('aria-pressed',on)})};say();
  if(bar){$('pggo').onclick=()=>to();$('papb').onclick=()=>to(()=>paperDlg());$('pgsw').onclick=()=>{D.hidden=true;swapTo=at;$('swap').click()}; // the file window only opens straight from the tap: the page is turned after
    $('pgrm').onclick=()=>{const m=cnt(at);if(confirm(`删除第 ${at+1} 页${m?'和上面的 '+m+' 个标注':''}？不能撤销。`))to(()=>pages('rm'))}}
  D.querySelectorAll('[data-v]').forEach(b=>b.onclick=()=>{SET.pv=b.dataset.v;keep();pickPage(cb||send,at)});
  if(bar&&v!=='num'&&pageN>1)dragTiles($('pgs'),async(a,z)=>{const G=$('pgs'),A=[...G.children],y=G.scrollTop;G.insertBefore(A[a],z>a?A[z].nextSibling:A[z]);G.classList.add('busy');await movePage(a,z);if(D.hidden||$('pgs')!==G)return;pickPage(undefined,z);$('pgs').scrollTop=y});
  D.querySelectorAll('[data-m]').forEach(b=>b.onclick=()=>{SET.sendMove=!!b.dataset.m;keep();D.querySelectorAll('[data-m]').forEach(q=>q.setAttribute('aria-pressed',q===b))});
  D.querySelectorAll('[data-p]').forEach(b=>b.onclick=()=>{if(bar&&+b.dataset.p!==at){at=+b.dataset.p;return say()}D.hidden=true;if(cb)cb(+b.dataset.p);else if(send)sendTo(send,+b.dataset.p,SET.sendMove!==false);else goPage(+b.dataset.p)});
  D.querySelectorAll('[data-e]').forEach(b=>b.onclick=()=>{const i=+b.dataset.e,l=b.parentNode,f=document.createElement('input');f.type='text';f.value=pname(i);f.maxLength=40;f.setAttribute('aria-label','名字');l.replaceChildren(f);f.focus();f.select();
    let done=false;const ok=s=>{if(done)return;done=true;if(s){const t=f.value.trim();pnames[i]=t===ptitles[i]?'':t;here();autosave()}D.querySelectorAll('.pl').forEach((q,k)=>{const z=q.querySelector('.pn');if(z)z.outerHTML=nm(k)});l.innerHTML=nm(i);l.append(b);say()};
    f.onblur=()=>ok(true);f.onkeydown=e=>{e.stopPropagation();if(e.key==='Enter')ok(true);if(e.key==='Escape')ok(false)}});
  const c=D.querySelector('.pc.on');if(c)c.scrollIntoView({block:'center'});
  if(v!=='num')(async()=>{for(const i of N.sort((a,b)=>Math.abs(a-cur)-Math.abs(b-cur))){if(D.hidden||D.firstElementChild!==open)return;const q=await thumbOf(i).catch(()=>null),b=open.querySelector(`[data-t="${i}"]`);if(q&&b)b.replaceChildren(q)}})();
};

function layBtn(){$('cv').style.opacity=lay.base??1;$('lay').classList.toggle('on',(lay.base??1)<1||LAY.some(l=>lay.hide[l[0]]||lay.lock[l[0]]))}
const icon=k=>k==='img'?'<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.8"/><path d="M4 18l5.5-5.5 4 4 3-3L21 17"/></svg>':`<svg viewBox="0 0 24 24" aria-hidden="true">${(TOOLS.find(t=>t[0]===(k==='note'?'text':k))||[])[2]||''}</svg>`;
const shapeName=o=>o.t==='line'?'直线':o.kind==='ellipse'?(Math.abs(o.rx-o.ry)<.5?'圆形':'椭圆'):o.kind==='rect'?(Math.abs(o.rx-o.ry)<.5?'正方形':'长方形'):o.open?'折线':o.star?(o.star===5?'星形':o.star+' 角星'):o.pts.length===3?'三角形':o.pts.length+' 边形';
const kindOf=o=>{const v=(o.vals||[]).filter(x=>String(x).trim());return {grp:()=>items(o).length+' 个标注',fill:()=>'涂色',dim:()=>'尺寸 '+(v.length?v.join(' / '):o.vals.length+' 段，没填数字'),door:()=>'开门线',text:()=>o.s.replace(/\n/g,' ')||'文字',leg:()=>(o.left+' → '+o.s).replace(/\n/g,' '),line:()=>o.st==='plain'?'直线':'箭头',shape:()=>shapeName(o),ink:()=>'手绘 '+o.strokes.length+' 笔',img:()=>'图片',zoom:()=>'放大 '+o.k+'×'}[o.t]()};
/* The layer sheet doesn't block the drawing: with a list open its marks carry the list's numbers, and a tap on the drawing
   picks them (again at the same place = the next one underneath). LP is there while the sheet is open. */
let LP=null;const LS={h:0,x:null,y:null}; // height on phones, place on tablets
$('lay').onclick=()=>{
  if(LP)return LP.close();pend=null;unpick();
  let open='',small=false;const pick=new Set();select(null);
  const mine=k=>list().filter(o=>layOf(o.t)===k),has=k=>objs.reduce((n,L)=>n+(L||[]).filter(o=>layOf(o.t)===k).length,0);
  const frame=()=>{ // numbers and red shapes over the drawing
    const k=1/V.s,used=[];let h='';
    for(const o of list())if(pick.has(o.id)){const b=bbox(o),m=3*k;h+=o.t==='fill'?`<path d="${o.rings.map(q=>dstr(q,1)).join('')}" fill-rule="evenodd" fill="#e0241b" fill-opacity=".45" stroke="#e0241b" stroke-width="${2.5*k}"/>`:`<rect x="${b.x0-m}" y="${b.y0-m}" width="${b.x1-b.x0+2*m}" height="${b.y1-b.y0+2*m}" fill="#e0241b" fill-opacity=".14" stroke="#e0241b" stroke-width="${2.5*k}"/>`}
    if(open&&!lay.hide[open])mine(open).forEach((o,i)=>{const b=bbox(o);let x=(b.x0+b.x1)/2,y=(b.y0+b.y1)/2;while(used.some(q=>Math.hypot(q[0]-x,q[1]-y)<19*k))x+=20*k;used.push([x,y]);
      h+=`<circle cx="${x}" cy="${y}" r="${10*k}" fill="${pick.has(o.id)?'#e0241b':'#222'}" stroke="#fff" stroke-width="${1.5*k}"/><text x="${x}" y="${y+4*k}" font-size="${11*k}" font-weight="700" text-anchor="middle" fill="#fff" font-family="Arial">${i+1}</text>`});
    return h};
  const kill=f=>{let n=0;objs=objs.map((L,i)=>(L||[]).filter(o=>{const x=f(o,i);if(x)n++;return !x}));pick.clear();draw.sp=null;commit();panel();show();tip('删掉了 '+n+' 个（可以撤销）')};
  const merge=()=>{const M=joinMarks(list().filter(o=>pick.has(o.id)));if(M){pick.clear();M.forEach(o=>pick.add(o.id));show()}};
  const size=()=>{const d=$('dlg').firstElementChild,b=$('lb');b.hidden=small;$('lm').textContent=small?'▴':'▾';
    if(floats()){d.style.height='';d.style.left=d.style.top='';if(LS.x!==null){d.style.left=Math.max(0,Math.min(innerWidth-120,LS.x))+'px';d.style.top=Math.max(0,Math.min(innerHeight-60,LS.y))+'px'}}
    else{d.style.left=d.style.top='';d.style.height=small?'':(LS.h||Math.round(innerHeight*.45))+'px'}};
  const cnt=()=>{$('dk').hidden=!pick.size;$('sn2').hidden=!pick.size||pageN<2;$('lg').classList.toggle('has',!!pick.size);$('mg').hidden=pick.size<2||!(open==='fill'||open==='ink');$('dk').textContent='删除 '+pick.size;$('dlg').querySelectorAll('[data-id]').forEach(c=>c.checked=pick.has(c.dataset.id));drawSel()};
  const seen=o=>{ // move the drawing when the sheet covers the mark just ticked
    const d=$('dlg').firstElementChild.getBoundingClientRect(),q=st.getBoundingClientRect(),b=bbox(o),x=q.left+V.x+(b.x0+b.x1)/2*V.s,y=q.top+V.y+(b.y0+b.y1)/2*V.s,f=floats();
    const L=f&&d.left<q.width/3?d.right:q.left,B=f?q.bottom-90:Math.min(q.bottom,d.top);let dx=0,dy=0;if(x<L+20)dx=L+60-x;if(x>q.right-20)dx=q.right-60-x;if(y<q.top+60)dy=q.top+90-y;if(y>B-20)dy=Math.max(q.top+70,B-50)-y;
    if(dx||dy){V.x+=dx;V.y+=dy;clampV();place()}};
  const show=()=>{
    const top=$('lb')?$('lb').scrollTop:0;for(const id of [...pick])if(!list().some(o=>o.id===id))pick.delete(id);
    dlg(`<div id="lg"><i></i><div><b>图层</b><button class="btn" id="mg" hidden>合并</button><button class="btn" id="sn2" hidden>移 / 复制</button><button class="btn x" id="dk" hidden></button><button class="btn" id="lm" aria-label="缩小或展开"></button><button class="btn" id="sx" aria-label="关闭">✕</button></div></div><div id="lb">`
      +(open?`<p class="note" style="margin:0 0 6px">直接在图上点也可以选；重叠的，同一个地方再点一次就选下一个。</p>`:'')
      +LAY.map(([k,n])=>{const M=mine(k),A=has(k),lk=lay.lock[k];return `<div class="ly">${icon(k)}<b>${n}</b><small>${M.length}</small><button class="btn" data-h="${k}" aria-pressed="${!lay.hide[k]}" aria-label="${n}：${lay.hide[k]?'已隐藏，点一下显示':'显示中，点一下隐藏'}" title="${lay.hide[k]?'已隐藏':'显示中'}">${EYE(!lay.hide[k])}</button><button class="btn" data-l="${k}" aria-pressed="${!!lk}" aria-label="${n}：${lk?'已锁定，点一下解锁':'没锁，点一下锁定'}" title="${lk?'已锁定':'没锁'}">${LCK(lk)}</button><button class="btn" data-o="${k}" aria-expanded="${open===k}"${A?'':' disabled'}>清单 ${open===k?'▴':'▾'}</button></div>`
      +(open===k&&A?`<div class="lys"><div class="op"><small>整层不透明度</small><input type="range" data-lop="${k}" min="10" max="100" step="5" value="${Math.round((lay.op[k]??1)*100)}" aria-label="整层不透明度"><small>${Math.round((lay.op[k]??1)*100)}%</small></div>${M.map((o,i)=>`<label><input type="checkbox" data-id="${o.id}"${lk||o.lock?' disabled':''}><em>${i+1}</em>${picto(o)}<span>${esc(kindOf(o))}</span><button class="lk" data-k="${o.id}" aria-label="${o.lock?'解锁':'锁定'}" aria-pressed="${!!o.lock}">${LCK(o.lock)}</button></label>`).join('')||'<small>这一页没有</small>'}
        ${lk?'<small>锁定了，先解锁才能删除</small>':`<div class="r">${M.length>1?`<button class="btn" id="al">全选</button>`:''}${M.length?`<button class="btn x" id="dp">删这页整层（${M.length}）</button>`:''}${A>M.length?`<button class="btn x" id="da">删所有页（${A}）</button>`:''}</div>`}</div>`:'')}).join('')
      +(()=>{const v=Math.round((lay.base??1)*100);return `<div class="ly" style="margin-top:12px;border-top:1px solid var(--line);padding-top:10px"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h9l4 4v14H6zM15 3v4h4M9 12h7M9 16h7"/></svg><b>原图纸</b><small></small><button class="btn" data-base aria-pressed="${v>0}" aria-label="原图纸：${v?'显示中，点一下隐藏':'已隐藏，点一下显示'}" title="${v?'显示中':'已隐藏'}">${EYE(v>0)}</button></div><div class="lys"><div class="op"><small>不透明度</small><input type="range" id="bop" min="0" max="100" step="5" value="${v}" aria-label="原图纸不透明度"><small>${v}%</small></div><small>调淡或隐藏，方便看自己的标注。储存时会照画面上的样子存，也可以选择还原。</small></div>`})()
      +'<p class="note" style="margin:10px 0 0">隐藏和锁定对所有页有效。储存时会问要不要还原；锁定的不会被选到、移动或擦掉。</p>'+(()=>{const a=list().length,b=objs.reduce((n,L)=>n+(L||[]).length,0);return b?`<div class="r clr"><button class="btn x" data-clr="page"${a?'':' disabled'}>清空这一页（${a}）</button><button class="btn x" data-clr="all">清空所有页（${b}）</button></div>`:''})()+'</div>');
    LP=me;$('dlg').classList.add('side');$('lb').scrollTop=top;size();cnt();
    const on=(q,f)=>$('dlg').querySelectorAll(q).forEach(b=>b.onclick=()=>f(b));
    $('dlg').querySelectorAll('[data-lop]').forEach(q=>{q.oninput=()=>{const v=q.value/100;if(v<1)lay.op[q.dataset.lop]=v;else delete lay.op[q.dataset.lop];q.nextElementSibling.textContent=q.value+'%';draw.sp=null;draw()};q.onchange=autosave});
    $('dlg').querySelectorAll('[data-k]').forEach(b=>b.onclick=e=>{e.preventDefault();const o=list().find(q=>q.id===b.dataset.k);if(!o)return;if(o.lock)delete o.lock;else{o.lock=1;pick.delete(o.id)}commit();show()});
    const base=v=>{if(v<1)lay.base=v;else delete lay.base;layBtn()};$('bop').oninput=e=>{const v=+e.target.value;base(v/100);e.target.nextElementSibling.textContent=v+'%'};$('bop').onchange=()=>{autosave();show()};
    on('[data-base]',()=>{if((lay.base??1)>0){lay.base0=lay.base??1;base(0)}else{base(lay.base0||1);delete lay.base0}autosave();show()});
    $('sx').onclick=me.close;$('lm').onclick=()=>{small=!small;size()};
    on('[data-h],[data-l]',b=>{const w=b.dataset.h?'hide':'lock',k=b.dataset.h||b.dataset.l;if(lay[w][k])delete lay[w][k];else lay[w][k]=1;if(lay.lock[k])pick.clear();sel=null;layBtn();draw();panel();autosave();show()});
    on('[data-o]',b=>{open=open===b.dataset.o?'':b.dataset.o;pick.clear();show();const q=$('dlg').querySelector('.lys');if(q)$('lb').scrollTop+=q.previousElementSibling.getBoundingClientRect().top-$('lb').getBoundingClientRect().top-6});
    $('dlg').querySelectorAll('[data-id]').forEach(c=>c.onchange=()=>{if(c.checked){pick.add(c.dataset.id);seen(list().find(o=>o.id===c.dataset.id))}else pick.delete(c.dataset.id);cnt()});
    on('[data-clr]',b=>clearAll(b.dataset.clr==='all'));
    on('#mg',merge);on('#sn2',()=>pickPage(list().filter(o=>pick.has(o.id))));on('#al',()=>{const M=mine(open).filter(o=>!o.lock),all=M.every(o=>pick.has(o.id));M.forEach(o=>all?pick.delete(o.id):pick.add(o.id));cnt()});
    on('#dk',()=>kill((o,i)=>i===cur&&pick.has(o.id)));on('#dp',()=>kill((o,i)=>i===cur&&!o.lock&&layOf(o.t)===open));on('#da',()=>kill(o=>!o.lock&&layOf(o.t)===open));
    const g=$('lg');let s=null;
    g.onpointerdown=e=>{if(e.target.closest('button'))return;e.preventDefault();const d=$('dlg').firstElementChild.getBoundingClientRect();try{g.setPointerCapture(e.pointerId)}catch(_){}s={x:e.clientX,y:e.clientY,l:d.left,t:d.top,h:d.height,mv:false}};
    g.onpointermove=e=>{if(!s)return;const dx=e.clientX-s.x,dy=e.clientY-s.y;if(!s.mv&&Math.hypot(dx,dy)<7)return;s.mv=true;if(floats()){LS.x=s.l+dx;LS.y=s.t+dy}else{const h=s.h-dy;small=h<120;if(!small)LS.h=Math.min(innerHeight-70,h)}size()};
    g.onpointerup=g.onpointercancel=()=>{if(s&&!s.mv){small=!small;size()}s=null};
  };
  const me={frame,show,close(){LP=null;$('dlg').hidden=true;drawSel()},
    tap(p){ // on the drawing
      const at=stack().filter(o=>vis(o)&&!o.lock&&!lay.lock[layOf(o.t)]&&hit(p,false,[o])).reverse();if(!at.length)return;
      if(!open||!at.some(o=>layOf(o.t)===open)){if(pick.size)return;open=layOf(at[0].t);pick.add(at[0].id);return show()}
      const A=at.filter(o=>layOf(o.t)===open),n=A.find(o=>!pick.has(o.id));if(n)pick.add(n.id);else A.forEach(o=>pick.delete(o.id));cnt();
      const c=n&&$('dlg').querySelector(`[data-id="${n.id}"]`);if(c&&!small)c.scrollIntoView({block:'nearest'})}};
  show()};
async function sendTo(L,n,move){
  const z=(await doc.getPage(n+1)).getViewport({scale:1}),C=L.map(o=>{const c=cp(o);c.id=nid();{const b=bbox(c),dx=Math.min(0,z.width-b.x1),dy=Math.min(0,z.height-b.y1);if(dx||dy)shift(c,Math.max(dx,-b.x0),Math.max(dy,-b.y0))}return c}); // onto a smaller page: kept inside
  (objs[n]||(objs[n]=[])).push(...C);if(move)objs[cur]=list().filter(o=>!L.includes(o));sel=null;lastInk=null;commit();await goPage(n);
  if(C.length===1){tool='sel';select(C[0])}tip((move?'移':'复制')+'到第 '+(n+1)+' 页了'+(pname(n)?'：'+pname(n):''))}
/* ---------- a second page to look at: a small window while editing, half the screen in 全屏 ---------- */
let REF=null;
async function pageImage(n){ // page n with its marks, as one picture
  const w=(await doc.getPage(n+1)).getViewport({scale:1}),S=Math.min(3,Math.sqrt(5e6/(w.width*w.height))),c=await render(n,S),x=c.getContext('2d'),A=(objs[n]||[]).filter(vis).flatMap(o=>prims(o));x.setTransform(S,0,0,S,0,0);x.lineCap=x.lineJoin='round';
  paintAll(x,A.filter(p=>p.k!=='z'));for(const p of A)if(p.k==='z'){const o=p.o,z=await zcrop(o,n);x.save();x.beginPath();x.arc(o.x,o.y,o.r,0,7);x.clip();x.drawImage(z,o.x-o.r,o.y-o.r,2*o.r,2*o.r);x.restore()}
  const q=document.createElement('canvas');q.width=c.width;q.height=c.height;q.getContext('2d').drawImage(c,0,0);
  const L=[q];while(L.length<5&&L[L.length-1].width>260){const a=L[L.length-1],b=document.createElement('canvas');b.width=Math.round(a.width*.62);b.height=Math.round(a.height*.62);const y=b.getContext('2d');y.imageSmoothingQuality='high';y.drawImage(a,0,0,b.width,b.height);L.push(b)} // smaller ones made smoothly: shrunk on the fly, hairlines break up
  return {L,c:q,w:w.width,h:w.height}}
function refToggle(){if(REF)return refClose();if(pageN<2)return tip('只有一页，没有别的页可以参照');REF={n:cur?cur-1:1,v:{s:1,x:0,y:0},fit:1,fitted:true,job:0,sync:false};$('ref').hidden=false;refMode();refShow(REF.n)}
function refClose(){if(!REF)return;REF=null;$('ref').hidden=$('rm').hidden=true;$('rb').replaceChildren();refMode()}
// split left | right or above | below: chosen for each way of holding the screen, else along its long side
const tall=()=>innerHeight>innerWidth,sideBySide=()=>(SET.split||{})[tall()?'p':'l']??!tall();
function refMode(){ // window or half a screen
  {const on=!!REF&&view,h=sideBySide(),c=document.body.classList;c.toggle('split',on);c.toggle('split-h',on&&h);c.toggle('split-v',on&&!h);
    if(on!==($('vt').parentNode===$('vm'))){if(on){$('vm').append($('vp'),$('vt'),$('vn'));$('vz').before($('rl'),$('rd'))}else{$('vb').prepend($('vp'),$('vt'),$('vn'));$('rs').before($('rl'),$('rd'))}}
    $('rd').innerHTML=`<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="${h?'M3 12h18':'M12 4v16'}"/></svg>`;$('rd').title=$('rd').ariaLabel=h?'改成上下分屏':'改成左右分屏'}{const b=$('vc');if(!b.ic)b.ic=b.innerHTML;b.setAttribute('aria-pressed',!!REF);b.innerHTML=REF&&view?'单页':b.ic;b.title=b.ariaLabel=REF?'回到单页':'分屏比较'}if(view)viewBar();$('refb').classList.toggle('on',!!REF);if(!REF){if(vp&&view)setTimeout(()=>view&&fit(),60);return}
  $('ref').hidden=!!REF.min&&!view;$('rm').hidden=!REF.min||view;if(!$('rm').hidden)return refChip();
  const e=$('ref').style;if(view)e.left=e.top=e.width=e.height='';else{const a=$('app'),W=a.clientWidth,H=a.clientHeight,f=SET.ref||(floats()?{x:.01,y:.14,w:.34,h:.6}:{x:.02,y:.14,w:.7,h:.42}),w=Math.max(184,Math.min(W-16,f.w*W)),h=Math.max(170,Math.min(H-70,f.h*H));e.width=w+'px';e.height=h+'px';e.left=Math.max(4,Math.min(W-w-4,f.x*W))+'px';e.top=Math.max(56,Math.min(H-60,f.y*H))+'px'}
  setTimeout(()=>{if(!REF)return;refFit();if(view)fit()},60)}
async function refShow(n){
  if(!REF)return;const R=REF,job=++R.job;R.n=Math.max(0,Math.min(pageN-1,n));$('rt').innerHTML=R.n+1+`<span> ${esc(pname(R.n))}</span>`;$('rp').disabled=!R.n;$('rn').disabled=R.n>=pageN-1;
  const i=await pageImage(R.n).catch(()=>null);if(!i||REF!==R||R.job!==job)return;const same=R.img&&R.img.w===i.w&&R.shown===R.n;R.img=i;R.shown=R.n;if(R.min&&!view)refChip();if(same)refPlace();else refFit()}
// made small: a thumbnail at the side, out of the way of the drawing; a tap brings the window back as it was
function refChip(){
  const m=$('rm'),a=$('app'),q=SET.refm||{r:1,y:.3};if(REF.img){const c=document.createElement('canvas'),L=REF.img.L[REF.img.L.length-1];c.width=L.width;c.height=L.height;c.getContext('2d').drawImage(L,0,0);m.firstElementChild.replaceChildren(c)}
  m.lastElementChild.textContent=REF.n+1;m.style.left=(q.r?a.clientWidth-m.offsetWidth-6:6)+'px';m.style.top=Math.max(104,Math.min(a.clientHeight-m.offsetHeight-8,q.y*a.clientHeight))+'px'}
function refMin(on){
  if(!REF||view||!!REF.min===on)return;const A=on?$('ref'):$('rm'),B=on?$('rm'):$('ref'),a=A.getBoundingClientRect(),keepV={...REF.v},f=REF.fitted;REF.min=on;refMode();
  if(!on)setTimeout(()=>{if(REF&&!f){REF.v=keepV;REF.fitted=false;refPlace(true)}},70); // refMode fits the page; put the zoom back
  if(calm.matches)return;const b=B.getBoundingClientRect();if(b.width)B.animate([{transformOrigin:'0 0',transform:`translate(${a.left-b.left}px,${a.top-b.top}px) scale(${a.width/b.width},${a.height/b.height})`,opacity:.4},{transformOrigin:'0 0',transform:'none',opacity:1}],{duration:220,easing:'cubic-bezier(.2,.8,.2,1)'})}
{const m=$('rm');let q=null;m.addEventListener('pointerdown',e=>{e.preventDefault();const r=m.getBoundingClientRect(),a=$('app').getBoundingClientRect();try{m.setPointerCapture(e.pointerId)}catch(_){}q={x:e.clientX,y:e.clientY,l:r.left-a.left,t:r.top-a.top,W:a.width,H:a.height,w:r.width,h:r.height,mv:false}});
  m.addEventListener('pointermove',e=>{if(!q)return;const dx=e.clientX-q.x,dy=e.clientY-q.y;if(!q.mv&&Math.hypot(dx,dy)<7)return;q.mv=true;m.style.left=q.l+dx+'px';m.style.top=Math.max(60,Math.min(q.H-q.h-4,q.t+dy))+'px'});
  const up=e=>{if(!q)return;const Q=q;q=null;if(!Q.mv){if(e.type==='pointerup')refMin(false);return}SET.refm={r:Q.l+e.clientX-Q.x+Q.w/2>Q.W/2?1:0,y:(Q.t+e.clientY-Q.y)/Q.H};keep();refChip()};m.addEventListener('pointerup',up);m.addEventListener('pointercancel',up);
  m.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();refMin(false)}})}
let refT;function refDirty(){if(!REF||REF.n!==cur)return;clearTimeout(refT);refT=setTimeout(()=>REF&&refShow(REF.n),700)} // the page shown is the one being edited
function refPlace(quiet){if(!REF||!REF.img)return;const v=REF.v,i=REF.img,need=i.w*v.s*(devicePixelRatio||1)*.95,c=[...i.L].reverse().find(q=>q.width>=need)||i.L[0];if(c!==i.c||!c.parentNode){i.c=c;$('rb').replaceChildren(c)}i.c.style.transform=`translate(${v.x}px,${v.y}px) scale(${v.s*i.w/i.c.width})`;if(!quiet)refSync(false)}
function refFit(){if(!REF||!REF.img||!$('rb').clientWidth)return;const b=$('rb'),i=REF.img,m=view?16:8,s=Math.min((b.clientWidth-m)/i.w,(b.clientHeight-m)/i.h);if(s<=0)return;REF.fit=s;REF.fitted=true;REF.v={s,x:(b.clientWidth-i.w*s)/2,y:(b.clientHeight-i.h*s)/2};refPlace(true)}
let syncing=false;function refSync(main){ // same zoom and same spot in both, measured against each one's whole-page view
  if(!REF||!REF.sync||!REF.img||!vp||syncing)return;syncing=true;const b=$('rb'),i=REF.img,A=[st.clientWidth,st.clientHeight],B=[b.clientWidth,b.clientHeight];
  if(main){const s=V.s/fitS*REF.fit;REF.v={s,x:B[0]/2-(A[0]/2-V.x)/V.s/vp.width*i.w*s,y:B[1]/2-(A[1]/2-V.y)/V.s/vp.height*i.h*s};REF.fitted=fitted;refPlace(true)}
  else{const v=REF.v,s=v.s/REF.fit*fitS;V={s,x:A[0]/2-(B[0]/2-v.x)/v.s/i.w*vp.width*s,y:A[1]/2-(B[1]/2-v.y)/v.s/i.h*vp.height*s};fitted=REF.fitted;place()}
  syncing=false}
{const b=$('rb'),P2=new Map();let s=null,tapT=0;const pos=()=>{const r=b.getBoundingClientRect();return [...P2.values()].map(p=>[p[0]-r.left,p[1]-r.top])};
  const begin=()=>{const a=pos();s=a.length>1?{z:Math.hypot(a[0][0]-a[1][0],a[0][1]-a[1][1])||1,m:[(a[0][0]+a[1][0])/2,(a[0][1]+a[1][1])/2],v:{...REF.v}}:a.length?{p:a[0],v:{...REF.v},fit:REF.fitted,mv:s&&s.mv}:null};
  for(const t of ['touchstart','touchmove'])b.addEventListener(t,e=>{if(e.cancelable)e.preventDefault()},{passive:false});
  b.addEventListener('pointerdown',e=>{if(!REF||P2.size>1)return;e.preventDefault();try{b.setPointerCapture(e.pointerId)}catch(_){}P2.set(e.pointerId,[e.clientX,e.clientY]);if(P2.size===1)s=null;begin()});
  b.addEventListener('pointermove',e=>{if(!REF||!P2.has(e.pointerId)||!s)return;P2.set(e.pointerId,[e.clientX,e.clientY]);const a=pos(),v=s.v;
    if(s.z&&a.length>1){const m=[(a[0][0]+a[1][0])/2,(a[0][1]+a[1][1])/2],z=Math.max(REF.fit*.6,Math.min(REF.fit*10,v.s*Math.hypot(a[0][0]-a[1][0],a[0][1]-a[1][1])/s.z)),k=z/v.s;s.mv=true;REF.fitted=false;REF.v={s:z,x:m[0]-(s.m[0]-v.x)*k,y:m[1]-(s.m[1]-v.y)*k}}
    else if(s.p){const dx=a[0][0]-s.p[0],dy=a[0][1]-s.p[1];if(!s.mv&&Math.hypot(dx,dy)<7)return;s.mv=true;s.dx=dx;s.dy=dy;REF.v={s:v.s,x:v.x+dx,y:v.y+dy}}
    refPlace(s.fit&&!s.z)});
  const up2=e=>{if(!P2.has(e.pointerId))return;const at=pos()[0];P2.delete(e.pointerId);if(!REF||!s)return;if(P2.size)return begin();const S=s;s=null;
    if(!S.mv){const t=performance.now();if(t-tapT<320){tapT=0;if(REF.fitted){const k=2.5;REF.v={s:REF.v.s*k,x:at[0]-(at[0]-REF.v.x)*k,y:at[1]-(at[1]-REF.v.y)*k};REF.fitted=false;refPlace()}else{refFit();refSync(false)}}else tapT=t;return}
    if(S.fit&&S.p){if(Math.abs(S.dx)>50&&Math.abs(S.dx)>Math.abs(S.dy)*1.4){const n=REF.n-Math.sign(S.dx);if(n>=0&&n<pageN)return refShow(n)}return refFit()}
    if(REF.v.s<REF.fit*1.08){refFit();refSync(false)}};
  b.addEventListener('pointerup',up2);b.addEventListener('pointercancel',up2);
  b.addEventListener('wheel',e=>{if(!REF)return;e.preventDefault();const r=b.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top,v=REF.v,z=Math.max(REF.fit*.6,Math.min(REF.fit*10,v.s*Math.exp(-e.deltaY*.0016))),k=z/v.s;REF.v={s:z,x:x-(x-v.x)*k,y:y-(y-v.y)*k};REF.fitted=false;refPlace()},{passive:false});
  // moving and resizing the window
  for(const id of ['rh','rz']){const h=$(id);let q=null;h.addEventListener('pointerdown',e=>{if(view||e.target.closest('button'))return;e.preventDefault();const r=$('ref').getBoundingClientRect(),a=$('app').getBoundingClientRect();try{h.setPointerCapture(e.pointerId)}catch(_){}q={x:e.clientX,y:e.clientY,l:r.left-a.left,t:r.top-a.top,w:r.width,h:r.height,W:a.width,H:a.height}});
    h.addEventListener('pointermove',e=>{if(!q)return;const dx=e.clientX-q.x,dy=e.clientY-q.y,E=$('ref').style;if(id==='rh'){E.left=Math.max(4,Math.min(q.W-q.w-4,q.l+dx))+'px';E.top=Math.max(56,Math.min(q.H-60,q.t+dy))+'px'}else{E.width=Math.max(184,Math.min(q.W-q.l-4,q.w+dx))+'px';E.height=Math.max(170,Math.min(q.H-q.t-4,q.h+dy))+'px';if(REF&&REF.fitted)refFit()}});
    const done=()=>{if(!q)return;const r=$('ref').getBoundingClientRect(),a=$('app').getBoundingClientRect();q=null;SET.ref={x:(r.left-a.left)/a.width,y:(r.top-a.top)/a.height,w:r.width/a.width,h:r.height/a.height};keep()};h.addEventListener('pointerup',done);h.addEventListener('pointercancel',done)}}
$('refb').onclick=$('vc').onclick=refToggle;$('rx').onclick=refClose;$('ri').onclick=()=>refMin(true);$('rd').onclick=()=>{(SET.split=SET.split||{})[tall()?'p':'l']=!sideBySide();keep();refMode()};$('rp').onclick=()=>refShow(REF.n-1);$('rn').onclick=()=>refShow(REF.n+1);$('rt').onclick=()=>pickPage(n=>refShow(n));
$('rs').onclick=()=>{const a=REF.n,b=cur;if(a===b)return tip('两边现在是同一页，不用对调');goPage(a);refShow(b);tip('对调了：现在编辑第 '+(a+1)+' 页，第 '+(b+1)+' 页变成参照',3500)};$('rl').onclick=()=>{REF.sync=!REF.sync;$('rl').setAttribute('aria-pressed',REF.sync);if(REF.sync)refSync(true);tip(REF.sync?'同步开了：移动或放大一边，另一边会跟到同一个位置。适合比较同一面墙的两张图':'同步关了：两边各自移动',REF.sync?4500:2200)};
addEventListener('resize',()=>{if(REF)setTimeout(refMode,200)});
/* ---------- colour wheel ---------- */
const hsv=c=>{const [r,g,b]=[1,3,5].map(i=>parseInt(c.substr(i,2),16)/255),m=Math.max(r,g,b),d=m-Math.min(r,g,b);let h=0;if(d)h=m===r?((g-b)/d+6)%6:m===g?(b-r)/d+2:(r-g)/d+4;return [h*60,m?d/m:0,m]};
const rgbOf=(h,s,v)=>{const f=n=>{const k=(n+h/60)%6;return Math.round(255*(v-v*s*Math.max(0,Math.min(k,4-k,1))))};return [f(5),f(3),f(1)]},hexOf=a=>'#'+a.map(x=>x.toString(16).padStart(2,'0')).join('');
function colorPick(from,done){
  let [h,s,v]=hsv(/^#[0-9a-f]{6}$/i.test(from)?from:'#ffd500');const R=SET.cols||[],D=Math.min(2,devicePixelRatio||1),W=236;
  dlg(`<h2>选颜色</h2><div class="cw"><canvas id="cw" width="${W*D}" height="${W*D}" role="img" aria-label="色盘，拖动来选"></canvas><label>深浅<input type="range" id="cvv" min="5" max="100" value="${Math.round(v*100)}"></label>
    ${R.length?`<div class="r" style="justify-content:center;margin:0">${R.map(c=>`<button class="c" data-k="${c}" style="background:${c}" aria-label="用过的颜色 ${c}"></button>`).join('')}</div>`:''}<div class="cs"><i style="background:${from}"></i><span>→</span><i id="cn"></i><b id="ch"></b></div></div>
    <div class="r"><button class="btn" id="sx">取消</button><button class="btn pri" id="cok">用这个颜色</button></div>`);
  const c=$('cw'),x=c.getContext('2d'),N=W*D,C=N/2,rad=C-9*D,im=x.createImageData(N,N); // hue round the wheel, stronger towards the edge
  for(let j=0;j<N;j++)for(let i=0;i<N;i++){const dx=i-C,dy=j-C,q=Math.hypot(dx,dy);if(q>rad+1)continue;const a=rgbOf((Math.atan2(dy,dx)*180/Math.PI+360)%360,Math.min(1,q/rad),1),k=(j*N+i)*4;im.data[k]=a[0];im.data[k+1]=a[1];im.data[k+2]=a[2];im.data[k+3]=255*Math.max(0,Math.min(1,rad+1-q))}
  const show=()=>{const col=hexOf(rgbOf(h,s,v));x.putImageData(im,0,0);x.fillStyle=`rgba(0,0,0,${1-v})`;x.beginPath();x.arc(C,C,rad+1,0,7);x.fill();
    const a=h*Math.PI/180,px=C+Math.cos(a)*s*rad,py=C+Math.sin(a)*s*rad;x.beginPath();x.arc(px,py,9*D,0,7);x.fillStyle=col;x.fill();x.lineWidth=3*D;x.strokeStyle='#fff';x.stroke();x.lineWidth=D;x.strokeStyle='#000';x.beginPath();x.arc(px,py,10.5*D,0,7);x.stroke();
    $('cn').style.background=col;$('ch').textContent=col;return col};
  const at=e=>{const r=c.getBoundingClientRect(),dx=(e.clientX-r.left)/r.width*N-C,dy=(e.clientY-r.top)/r.height*N-C;h=(Math.atan2(dy,dx)*180/Math.PI+360)%360;s=Math.min(1,Math.hypot(dx,dy)/rad);if(v<.15){v=1;$('cvv').value=100}show()};let on=false;
  c.onpointerdown=e=>{e.preventDefault();on=true;try{c.setPointerCapture(e.pointerId)}catch(_){}at(e)};c.onpointermove=e=>{if(on)at(e)};c.onpointerup=c.onpointercancel=()=>on=false;
  $('cvv').oninput=e=>{v=e.target.value/100;show()};$('dlg').querySelectorAll('[data-k]').forEach(b=>b.onclick=()=>{[h,s,v]=hsv(b.dataset.k);$('cvv').value=Math.round(v*100);show()});
  $('sx').onclick=()=>$('dlg').hidden=true;$('cok').onclick=()=>{const col=show();SET.cols=[col,...R.filter(q=>q!==col)].slice(0,7);keep();$('dlg').hidden=true;done(col)};show();
}
/* ---------- 尺: a ruler laid on the drawing ----------
   Never part of the drawing. It keeps its place on the page and its size on the screen. Whatever is drawn stops at its edge (the paint itself, not the middle of the brush, ends there) and slides along;
   with 吸附 (SET.rulS) one begun close to an edge runs along it, dead straight. RL = middle (page points) and angle. */
let RL=null;const RH=32; // half its width on the screen
const rulerL=()=>SET.rulL?Math.max(190,Math.min(Math.hypot(st.clientWidth,st.clientHeight),SET.rulL)):Math.min(560,Math.max(250,st.clientWidth*.8)),rulerIn=q=>{const C=Math.cos(RL.a),S=Math.sin(RL.a),x=q[0]-RL.x,y=q[1]-RL.y;return [x*C+y*S,y*C-x*S]},rulerAt=(u,v)=>{const C=Math.cos(RL.a),S=Math.sin(RL.a);return [RL.x+u*C-v*S,RL.y+u*S+v*C]};
// Centimetres on the printed sheet: k per point of the page. A photo or scan bigger than any paper is taken as printed on A4
const PAPER=[['A5',210,148],['A4',297,210],['A3',420,297],['A2',594,420],['A1',841,594],['A0',1189,841],['Letter',279.4,215.9]];
function rulerUnit(){
  const l=Math.max(vp.width,vp.height),s=Math.min(vp.width,vp.height);if(l>3450)return {k:Math.min(29.7/l,21/s),n:'当 A4'};
  const c=2.54/72,f=PAPER.find(q=>Math.abs(l*c-q[1]/10)<.4&&Math.abs(s*c-q[2]/10)<.4);return {k:c,n:f?f[0]:''}}
function rulerMarks(L){
  const u=rulerUnit(),px=V.s/u.k,key=[L,px,u.n].join();if(rulerMarks.k===key)return;rulerMarks.k=key;$('ruu').innerHTML=L>235?'打印尺寸<br>cm'+(u.n?' · '+u.n:''):'';
  const up=(from,min)=>{let e=10**Math.floor(Math.log10(from));for(;;e*=10)for(const m of [1,2,5])if(m*e>=from*.999&&m*e*px>=min)return m*e};let d='',t='';
  {const a=up(1e-3,5),z=Math.pow(10,Math.floor(Math.log10(a)+1e-9)),big=up(a,46),n=Math.min(2000,Math.floor(L/px/a)),B=Math.round(big/a*1e6)/1e6;
    for(let i=1;i<=n;i++){const x=r2(i*a*px),q=i/B,on=Math.abs(q-Math.round(q))<1e-6,h=on?11:Math.abs(q*2-Math.round(q*2))<1e-6?8:5;d+=`M${x} 0v${h}M${x} 64v${-Math.min(h,6)}`;if(on&&x<L-14)t+=`<text x="${x}" y="21">${+(i*a).toFixed(4)}</text>`}
    t+=`<text x="3" y="21" style="text-anchor:start">0 cm</text>`}
  $('rmk').innerHTML=`<path d="${d}" stroke="#3c3228" stroke-width="1"/>${t}`}
function rulerDraw(){const e=$('ruler');e.hidden=!RL||!vp;$('rulb').setAttribute('aria-pressed',!e.hidden);$('rst').setAttribute('aria-pressed',!!SET.rulS);if(e.hidden)return;const L=rulerL();$('rrot').hidden=!mouse;rulerMarks(L);e.style.width=L+'px';e.style.transform=`translate(${RL.x*V.s+V.x-L/2}px,${RL.y*V.s+V.y-RH}px) rotate(${RL.a}rad)`;$('rdeg').textContent=+((((-RL.a*180/Math.PI+45)%180)+180)%180-45).toFixed(1)+'°'}
function rulerTog(){
  const w=st.clientWidth,r=st.getBoundingClientRect(),d=$('dock').getBoundingClientRect(),h=floats()||!d.height?st.clientHeight:Math.min(st.clientHeight,d.top-r.top); // folded away, the palette has no place
  if(RL){const x=RL.x*V.s+V.x,y=RL.y*V.s+V.y;if(x>0&&x<w&&y>40&&y<h){RL=null;rulerDraw();return panel()}} // out of sight: fetched back instead of put away
  const c=pt0(w/2,h*.55);RL={x:c[0],y:c[1],a:RL?RL.a:0};rulerDraw();panel();window.stat?.('mark ruler')}
/* Let go close to a printed line: the nearer edge lies down on it, also when that line is a little askew (up to 2.5°), and the 0 goes
   to a line crossing there. Looked for in a strip of the page along the edge, turned level. flat = the angle was asked for: only moved. */
function rulerStrip(u0,u1,v0,v1){ // brightness of the page in the ruler's own directions
  const w=u1-u0,h=v1-v0,k=Math.min(1600/w,Math.max(base.S*2,V.s)),c=document.createElement('canvas');c.width=Math.max(2,Math.round(w*k));c.height=Math.max(2,Math.round(h*k));const x=c.getContext('2d',{willReadFrequently:true}),C=Math.cos(RL.a),N=Math.sin(RL.a);
  x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.setTransform(k,0,0,k,-u0*k,-v0*k);x.transform(C,-N,N,C,-(RL.x*C+RL.y*N),RL.x*N-RL.y*C);x.drawImage(base.c,0,0,vp.width,vp.height);
  const d=x.getImageData(0,0,c.width,c.height).data,g=new Float32Array(c.width*c.height);for(let i=0;i<g.length;i++)g[i]=d[i*4]*.3+d[i*4+1]*.59+d[i*4+2]*.11;return {g,w:c.width,h:c.height,k}}
function rulerFind(e,flat){
  const L=rulerL(),hl=L/2/V.s,R=16/V.s,s=rulerStrip(-hl,hl,e-R,e+R),step=Math.max(1,Math.floor(s.w/240)),pts=[],thick=Math.max(2.5,2/base.S)*s.k;let cols=0;
  for(let x=0;x<s.w;x+=step){cols++;let m=0;for(let y=0;y<s.h;y++)m=Math.max(m,s.g[y*s.w+x]);if(m<60)continue;
    for(let y=0;y<s.h;y++){if(s.g[y*s.w+x]>=m*.65)continue;const a=y;let n=0,q=0;while(y<s.h&&s.g[y*s.w+x]<m*.65){const z=m-s.g[y*s.w+x];n+=z;q+=z*y;y++}if(a>0&&y<s.h&&y-a<=thick)pts.push([x/s.k-hl,(q/n+.5)/s.k-R,x])}}
  const px=1/V.s,bin=Math.max(.35,1.2*px),near=(m,c,t)=>pts.filter(p=>Math.abs(p[1]-m*p[0]-c)<t);let best=null;
  for(let i=flat?0:-25;i<=(flat?0:25);i++){const m=Math.tan(i*Math.PI/1800),H=new Map();for(const p of pts){const b=Math.round((p[1]-m*p[0])/bin);let a=H.get(b);if(!a)H.set(b,a=[0,0]);a[0]++;a[1]+=p[0]}
    for(const [b,[n,u]] of H){const at=m*u/n+b*bin,sc=n-Math.abs(at)*V.s*cols*.012-Math.abs(i)*.02;if(Math.abs(at)<9*px&&(!best||sc>best.sc))best={sc,m,c:b*bin,n}}}
  if(!best||best.n*step/s.k<Math.max(34*px,hl*.24))return null;
  for(let k=0;k<3;k++){const A=near(best.m,best.c,bin*1.3);if(A.length<6)break;const n=A.length,u=A.reduce((t,p)=>t+p[0],0)/n,v=A.reduce((t,p)=>t+p[1],0)/n,xx=A.reduce((t,p)=>t+(p[0]-u)**2,0),xy=A.reduce((t,p)=>t+(p[0]-u)*(p[1]-v),0);best.m=flat||!xx?0:xy/xx;best.c=v-best.m*u;best.u=u;best.v=v}
  return best.u===undefined?null:{...best,e}}
function rulerSnap(flat){
  if(!RL||!base)return;const q=Math.PI/4,round=w=>{const n=Math.round(RL.a/q)*q;if(Math.abs(RL.a-n)<w)RL.a=n},hb=RH/V.s;
  const F=SET.level===false?[]:[rulerFind(-hb,flat),rulerFind(hb,flat)].filter(Boolean).sort((a,b)=>b.sc-a.sc);
  if(!F.length){round(.026);return rulerDraw()}
  const f=F[0],P=rulerAt(f.u,f.e+f.v);RL.a+=Math.atan(f.m);round(.0022);const d=rulerIn(P)[1]-f.e;RL.x-=Math.sin(RL.a)*d;RL.y+=Math.cos(RL.a)*d;
  const hl=rulerL()/2/V.s,o=Math.sign(f.e),r=9/V.s,a=o>0?hb+3/V.s:-hb-13/V.s,s=rulerStrip(-hl-r,-hl+r,a,a+10/V.s);let z=null,n=0,sum=0; // a line that crosses at the 0
  const dark=x=>{let k=0;for(let y=0;y<s.h;y++)if(s.g[y*s.w+x]<140)k++;return k>s.h*.8};
  for(let x=0;x<=s.w;x++){if(x<s.w&&dark(x)){n++;sum+=x+.5}else if(n){const c=sum/n/s.k-r;if(n/s.k<Math.max(2.5,2/base.S)&&(z===null||Math.abs(c)<Math.abs(z)))z=c;n=sum=0}}
  if(z!==null){RL.x+=Math.cos(RL.a)*z;RL.y+=Math.sin(RL.a)*z}rulerDraw()}
// G = the stroke; w = its width. Where the pen may go from here
function ruleStart(G,w){
  if(!RL)return;const [u,v]=rulerIn(G.p),hb=RH/V.s,hl=rulerL()/2/V.s,out=Math.abs(v)-hb;G.rw=w;G.ru=[u,v];G.rs=Math.abs(v)>=hb?Math.sign(v):0;
  if(!SET.rulS){if(Math.abs(u)<hl&&G.rs&&out<w/2){G.raw=true;G.pen=[rulerAt(u,G.rs*(hb+w/2))]}return}
  if(Math.abs(u)<hl+8/V.s&&out>=0&&out<16/V.s+w/2){G.ruled=G.raw=true;G.pen=[rulerAt(u,G.rs*(hb+w/2))]}}
function rulePt(G,q){
  if(!RL||!G.ru)return q;const hb=RH/V.s,hl=rulerL()/2/V.s,m=hb+G.rw/2,[u,v]=rulerIn(q);if(G.ruled)return rulerAt(u,G.rs*m);
  const [a,b]=G.ru,n=Math.max(1,Math.min(400,Math.ceil(Math.hypot(u-a,v-b)*V.s/6)));let r=q; // step by step, so a quick pen can't jump over it
  for(let i=1;i<=n;i++){const x=a+(u-a)*i/n,y=b+(v-b)*i/n;
    if(Math.abs(x)>=hl){G.rs=Math.abs(y)>=hb?Math.sign(y):0;G.re=Math.sign(x);r=null}
    else if(G.rs){if(y*G.rs<m){r=rulerAt(x,G.rs*m);G.raw=true}else r=null}
    else if(Math.abs(y)<hb){r=rulerAt((G.re||1)*(hl+G.rw/2),y);G.raw=true}else{G.rs=Math.sign(y);r=null}}
  G.ru=[u,v];return r||q}
function ruleEnds(G){if(!G.ruled||G.pen.length<2)return;const U=G.pen.map(q=>rulerIn(q)[0]),i=U.indexOf(Math.min(...U)),j=U.indexOf(Math.max(...U));G.pen=i<j?[G.pen[i],G.pen[j]]:[G.pen[j],G.pen[i]]}
// a line pulled from close to an edge lies along it
function ruleLine(a,b){if(!RL)return null;const [u,v]=rulerIn(a),hb=RH/V.s,o=Math.abs(v)-hb,m=Math.sign(v)*(hb+SET.w/2);return Math.abs(u)<rulerL()/2/V.s+8/V.s&&o>=0&&o<16/V.s?[rulerAt(u,m),rulerAt(rulerIn(b)[0],m)]:null}
{const E=$('ruler'),on=new Map();let s=null,slid=false; // slid: a finger that came down on a button moved the ruler instead
  const go=e=>{const A=[...on.values()];s={v:{...RL},A:A.map(q=>[...q]),L:rulerL(),turn:e.target.id==='rrot'&&A.length===1,mv:s&&s.mv}},long=(d,z)=>{const x=Math.sign(d)*Math.max(0,Math.abs(d)-z);if(x||s.lg){s.lg=1;SET.rulL=Math.round(s.L+x);SET.rulL=Math.round(rulerL())}},near=a=>{const q=Math.PI/4,n=Math.round(a/q)*q;return Math.abs(a-n)<.004?n:a};
  E.addEventListener('pointerdown',e=>{e.stopPropagation();const b=e.target.closest('button');ctxOff();if(e.isPrimary){on.clear();slid=false}if(!b){e.preventDefault();try{E.setPointerCapture(e.pointerId)}catch(_){}}on.set(e.pointerId,[e.clientX,e.clientY]);if(on.size<3)go(e)});
  E.addEventListener('pointermove',e=>{e.stopPropagation();if(!on.has(e.pointerId)||!s||!RL)return;on.set(e.pointerId,[e.clientX,e.clientY]);const A=[...on.values()],B=s.A;if(!s.mv&&A.every((q,i)=>!B[i]||Math.hypot(q[0]-B[i][0],q[1]-B[i][1])<5))return;s.mv=slid=true;
    if(s.turn){const r=st.getBoundingClientRect(),X=RL.x*V.s+V.x+r.left,Y=RL.y*V.s+V.y+r.top;const o=(B[0][1]-Y)*Math.cos(s.v.a)-(B[0][0]-X)*Math.sin(s.v.a),R=Math.hypot(A[0][0]-X,A[0][1]-Y)||1;RL.a=near(Math.atan2(A[0][1]-Y,A[0][0]-X)-Math.asin(Math.max(-1,Math.min(1,o/R))));long(2*(Math.hypot(A[0][0]-X,A[0][1]-Y)-Math.hypot(B[0][0]-X,B[0][1]-Y)),16)} // the end follows the finger: round = turn, out and in = longer, shorter
    else if(A.length>1&&B.length>1){const t=(P,k)=>Math.atan2(P[1][1]-P[0][1],P[1][0]-P[0][0]),m=(P,k)=>(P[0][k]+P[1][k])/2;RL.a=near(s.v.a+t(A)-t(B));RL.x=s.v.x+(m(A,0)-m(B,0))/V.s;RL.y=s.v.y+(m(A,1)-m(B,1))/V.s;const D=P=>Math.hypot(P[1][0]-P[0][0],P[1][1]-P[0][1]);long(D(A)-D(B),24)}
    else{RL.x=s.v.x+(A[0][0]-B[0][0])/V.s;RL.y=s.v.y+(A[0][1]-B[0][1])/V.s}rulerDraw()});
  for(const n of ['pointerup','pointercancel'])E.addEventListener(n,e=>{e.stopPropagation();if(!on.delete(e.pointerId))return;if(on.size)return go({target:E});if(s&&s.mv){rulerSnap();keep()}s=null});
  E.addEventListener('click',e=>{const b=e.target.closest('button');if(!b||!RL||(slid&&e.detail))return;if(b.id==='rdeg'){const q=Math.PI/2,k=RL.a/q;RL.a=(Math.abs(k-Math.round(k))<.001?Math.round(k)+1:Math.round(k))*q;rulerDraw();rulerSnap(1)}else if(b.id==='rst'){SET.rulS=!SET.rulS;keep();rulerDraw();tip(SET.rulS?'吸附：开。从尺边附近下笔，会贴着尺边画成直线':'吸附：关。照样随手画，只是不会画过尺边',3500)}else if(b.id==='ruu')paperDlg();else{RL=null;rulerDraw();panel()}});
  $('rulb').addEventListener('pointerdown',e=>e.stopPropagation());$('rulb').onclick=rulerTog;
  addEventListener('resize',()=>rulerDraw())}
/* ---------- 取色: a colour off the drawing ----------
   The magnifier is dragged from anywhere (it moves as far as the finger, so the finger is never on it), a tap brings it there, two fingers or the wheel zoom.
   Below it: the colour found and the row of colours; the one that was in use is the one replaced, unless another or ＋ 新增 is tapped. Nothing changes before 确认. */
let EY=null;
function eyeOn(kind,from){
  if(!vp||!base)return tip('图还没画好，等一下再按');if($('dlg').hidden===false)$('dlg').hidden=true;
  const F=[...fixedOf(kind),...own(kind)],r=st.getBoundingClientRect();
  EY={kind,from,at:F.includes(from)?from:'',q:[0,0],col:'',P:list().filter(vis).flatMap(o=>prims(o,1)),ptr:new Map};
  document.body.classList.add('eyeing');$('eye').hidden=$('eyec').hidden=false;$('top').inert=true;
  $('eyec').innerHTML=`<div class="eh"><b>取色</b><span>拖动来对准，双指放大</span></div><div class="es"><i style="background:${from||'none'}"${from?'':' class="ck"'}></i><span>→</span><i id="eyn"></i><b id="eyh"></b></div>
    <div class="l" id="eyw">取代哪个色盘？</div><div class="ps"><button class="b" data-at="">＋ 新增</button>${F.map(c=>`<button class="c" data-at="${c}" style="background:${c}" aria-label="取代 ${c}"></button>`).join('')}</div><div class="r"><button class="btn" id="eyx">取消</button><button class="btn pri" id="eyk"></button></div>`;
  $('eyec').querySelectorAll('[data-at]').forEach(b=>b.onclick=()=>{EY.at=b.dataset.at;eyeRow()});$('eyx').onclick=()=>eyeOff();$('eyk').onclick=eyeOk;
  eyeRow();const on=$('eyec').querySelector('.ps [aria-pressed=true]');if(on)on.scrollIntoView({block:'nearest',inline:'center'});
  EY.q=pt({clientX:r.left+r.width/2,clientY:r.top+eyeH()/2});eyeDraw()}
const eyeH=()=>Math.max(80,Math.min(st.clientHeight,$('eyec').getBoundingClientRect().top-st.getBoundingClientRect().top)); // the part of the drawing in sight
function eyeRow(){const has=[...fixedOf(EY.kind),...own(EY.kind)].includes(EY.col);$('eyec').querySelectorAll('[data-at]').forEach(b=>b.setAttribute('aria-pressed',!has&&b.dataset.at===EY.at));$('eyw').textContent=has?'色盘里已经有这个颜色':'取代哪个色盘？';$('eyk').textContent=has?'用这个颜色':EY.at?'确认取代':'确认新增'}
function eyeDraw(){
  if(!EY||!base)return;const c=$('eyeL'),D=devicePixelRatio||1,W=150,N=Math.round(W*D),S=base.S,H=eyeH(),q=EY.q;if(c.width!==N)c.width=c.height=N;
  // stays on the page and in sight
  const lo=pt0(8,8),hi=pt0(st.clientWidth-8,H-8);for(const i of [0,1]){const m=i?vp.height:vp.width;q[i]=Math.max(0,Math.min(m-.01,Math.max(Math.min(lo[i],m-.01),Math.min(Math.max(hi[i],0),q[i]))))}
  const x=c.getContext('2d',{willReadFrequently:true}),z=Math.max(V.s*4,S*5),k=z*D,h=W/2/z,X0=q[0]-h,Y0=q[1]-h,X1=q[0]+h,Y1=q[1]+h;
  x.setTransform(1,0,0,1,0,0);x.globalCompositeOperation='source-over';x.globalAlpha=1;x.fillStyle='#999';x.fillRect(0,0,N,N);x.setTransform(k,0,0,k,-X0*k,-Y0*k);x.imageSmoothingEnabled=false;
  const a=Math.max(0,Math.floor(X0*S)),b=Math.max(0,Math.floor(Y0*S)),e=Math.min(base.c.width,Math.ceil(X1*S)),d=Math.min(base.c.height,Math.ceil(Y1*S)),dim=lay.base??1; // whole pixels of the page
  if(e>a&&d>b){if(dim<1){x.fillStyle='#fff';x.fillRect(a/S,b/S,(e-a)/S,(d-b)/S);x.globalAlpha=dim}x.drawImage(base.c,a,b,e-a,d-b,a/S,b/S,(e-a)/S,(d-b)/S);x.globalAlpha=1}
  x.imageSmoothingEnabled=true;x.lineCap=x.lineJoin='round';paintAll(x,EY.P);
  const m=N>>1,v=x.getImageData(m,m,1,1).data;EY.col=hexOf([v[0],v[1],v[2]]);
  // the ring in the colour found, a little frame round the very spot
  x.setTransform(D,0,0,D,0,0);x.globalCompositeOperation='destination-in';x.fillStyle='#000';x.beginPath();x.arc(W/2,W/2,W/2-1,0,7);x.fill();x.globalCompositeOperation='source-over';
  const ring=(r,w,s)=>{x.lineWidth=w;x.strokeStyle=s;x.beginPath();x.arc(W/2,W/2,r,0,7);x.stroke()};ring(W/2-9,14,EY.col);ring(W/2-2,2.5,'#fff');ring(W/2-16.5,1.5,'#fff');ring(W/2-.6,1,'#777');ring(W/2-17.5,.7,'#777');
  const w=Math.max(6,5*z/S/5);x.lineWidth=3;x.strokeStyle='#fff';x.strokeRect(W/2-w/2,W/2-w/2,w,w);x.lineWidth=1.2;x.strokeStyle='#000';x.strokeRect(W/2-w/2,W/2-w/2,w,w);
  c.style.transform=`translate(${q[0]*V.s+V.x-W/2}px,${q[1]*V.s+V.y-W/2}px)`;$('eyn').style.background=EY.col;$('eyh').textContent=EY.col;eyeRow()}
const pt0=(x,y)=>[(x-V.x)/V.s,(y-V.y)/V.s];
function eyeOff(){if(!EY)return;EY=null;document.body.classList.remove('eyeing');$('eye').hidden=$('eyec').hidden=true;$('top').inert=false;panel();drawSel()}
function eyeOk(){const {kind:k,col,at}=EY,F=fixedOf(k),M=own(k),i=F.indexOf(at),j=M.indexOf(at),has=F.includes(col)||M.includes(col);
  if(!has){if(at&&i>=0)((SET.sub=SET.sub||{})[k]=SET.sub[k]||{})[i]=col;else if(at&&j>=0)M[j]=col;else SET.my[k]=[col,...M].slice(0,10)}
  window.stat?.('mark pick',{to:has?'same':at?'replace':'add'});eyeOff();setCol(k,col);
  tip(has?'色盘里本来就有这个颜色，已经选上':at?'换好了。长按这个颜色可以'+(i>=0?'换回原来的':'拿掉'):'加进色盘了，长按它可以拿掉',3500)}
{const E=$('eye');let s=null,pn=null;const two=()=>{const [a,b]=[...EY.ptr.values()];return {d:Math.hypot(a[0]-b[0],a[1]-b[1])||1,m:[(a[0]+b[0])/2,(a[1]+b[1])/2]}};
  E.addEventListener('pointerdown',e=>{e.preventDefault();e.stopPropagation();if(!EY)return;if(e.isPrimary)EY.ptr.clear();try{E.setPointerCapture(e.pointerId)}catch(_){}EY.ptr.set(e.pointerId,[e.clientX,e.clientY]);
    if(EY.ptr.size===2){s=null;pn={...two(),v:{...V}};return}s={c:[e.clientX,e.clientY],q:[...EY.q],mv:false}});
  E.addEventListener('pointermove',e=>{e.stopPropagation();if(!EY||!EY.ptr.has(e.pointerId))return;EY.ptr.set(e.pointerId,[e.clientX,e.clientY]);
    if(pn){if(EY.ptr.size<2)return;const n=two(),r=st.getBoundingClientRect(),k=Math.max(fitS*.6,Math.min(fitS*24,pn.v.s*n.d/pn.d))/pn.v.s;V.s=pn.v.s*k;V.x=n.m[0]-r.left-(pn.m[0]-r.left-pn.v.x)*k;V.y=n.m[1]-r.top-(pn.m[1]-r.top-pn.v.y)*k;fitted=false;place();return}
    if(!s)return;const dx=e.clientX-s.c[0],dy=e.clientY-s.c[1];if(!s.mv&&Math.hypot(dx,dy)<6)return;s.mv=true;EY.q=[s.q[0]+dx/V.s,s.q[1]+dy/V.s];eyeDraw()});
  for(const n of ['pointerup','pointercancel'])E.addEventListener(n,e=>{e.stopPropagation();if(!EY)return;EY.ptr.delete(e.pointerId);if(pn){if(!EY.ptr.size)pn=null;return}if(s&&!s.mv&&n==='pointerup'){EY.q=pt(e);eyeDraw()}s=null});
  addEventListener('resize',()=>{if(EY)setTimeout(eyeDraw,120)});
  addEventListener('keydown',e=>{if(!EY)return;const u={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];e.stopImmediatePropagation();if(e.key==='Escape')eyeOff();else if(e.key==='Enter'&&e.target.tagName!=='BUTTON'){e.preventDefault();eyeOk()}else if(u){e.preventDefault();EY.q=[EY.q[0]+u[0]/base.S,EY.q[1]+u[1]/base.S];eyeDraw()}},true)}
// everything off one page or all of them, after asking; what is locked stays unless ticked
function clearAll(all){
  const held=o=>o.lock||lay.lock[layOf(o.t)],in_=i=>all||i===cur,A=objs.flatMap((L,i)=>in_(i)?L||[]:[]),K=A.filter(held).length,H=A.filter(o=>!vis(o)).length,pages=objs.filter((L,i)=>in_(i)&&(L||[]).length).length;
  dlg(`<h2>${all?'清空所有页的标注？':'清空这一页的标注？'}</h2><p style="margin:0 0 8px">${all?`${pages} 页，`:`第 ${cur+1} 页${pname(cur)?'（'+esc(pname(cur))+'）':''}，`}一共 ${A.length} 个${H?`，其中 ${H} 个现在是隐藏的`:''}。图纸本身不会动。</p>${K?`<label class="k"><input type="checkbox" id="ck"><span>锁定的 ${K} 个也清掉<small>不勾就保留</small></span></label>`:''}<p class="note" style="margin:0">清空后还可以按「撤销」；关掉这份图纸之后就不能了。</p><div class="r"><button class="btn" id="sx">取消</button><button class="btn pri" id="cy">清空</button></div>`);
  const N=()=>A.length-($('ck')&&$('ck').checked?0:K),upd=()=>{$('cy').textContent='清空 '+N()+' 个';$('cy').disabled=!N()};upd();if($('ck'))$('ck').onchange=upd;
  $('sx').onclick=()=>$('dlg').hidden=true;$('cy').onclick=()=>{const too=$('ck')&&$('ck').checked,n=N();objs=objs.map((L,i)=>in_(i)?(L||[]).filter(o=>!too&&held(o)):L);sel=null;lastInk=null;draw.sp=null;$('dlg').hidden=true;commit();panel();tip('清空了 '+n+' 个（可以按「撤销」）',4500)}}
/* ---------- pictures and pages ---------- */
$('ins').onclick=()=>{
  dlg(`<h2>插入</h2><div class="menu"><button class="btn" data-k="cam">${pic('<path d="M4 8h4l2-3h4l2 3h4v11H4z"/><circle cx="12" cy="13" r="3"/>')}拍照</button><button class="btn" data-k="pic">${pic('<path d="M3 5h18v14H3zM4 17l5-5 4 4 3-3 4 4"/>')}图片<small>放在这一页上，可以选几张</small></button><button class="btn" data-k="addp">${pic('<path d="M9 7V3h7l4 4v11h-5M16 3v4h4M4 7h6l5 5v9H4zM9.500 12.500v5M7 15h5"/>')}PDF 的页<small>从另一个 PDF 选几页加进来，再选加到哪里</small></button><button class="btn" data-k="blank">${pic('<path d="M6 3h8l4 4v14H6zM14 3v4h4M12 11v6M9 14h6"/>')}空白页<small>大小跟现在这页一样，再选加到哪里</small></button></div><div class="r"><button class="btn" id="sx">取消</button></div>`);
  if(!PHONE)$('dlg').querySelector('[data-k=cam]').remove(); // a computer has no camera button to offer
  $('sx').onclick=()=>$('dlg').hidden=true;
  $('dlg').querySelectorAll('[data-k]').forEach(b=>b.onclick=()=>{const k=b.dataset.k;$('dlg').hidden=true;if(k==='blank')addBlank();else $(k).click()})};
$('addp').onchange=async e=>{const f=e.target.files[0];e.target.value='';if(f)addFrom(f)};
let swapTo=null; // the page chosen in the page picker
$('swap').onchange=async e=>{const f=e.target.files[0],n=swapTo;e.target.value='';swapTo=null;if(!f)return;if(n!==null&&n!==cur)await goPage(n);swapFrom(f)};
for(const k of ['cam','pic'])$(k).onchange=async e=>{const F=[...e.target.files];e.target.value='';for(const [i,f] of F.entries())await addPic(f,i)};
const loadImg=u=>new Promise((ok,no)=>{const m=new Image();m.onload=()=>ok(m);m.onerror=no;m.src=u});
function keepPic(m,png,turn){ // at most 1800 px, so files stay small
  const k=Math.min(1,1800/Math.max(m.naturalWidth,m.naturalHeight)),w=Math.round(m.naturalWidth*k),h=Math.round(m.naturalHeight*k),c=document.createElement('canvas');c.width=turn?h:w;c.height=turn?w:h;const x=c.getContext('2d');
  if(!png){x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height)}if(turn){x.translate(h,0);x.rotate(Math.PI/2)}x.drawImage(m,0,0,w,h);
  const key=nid();imgs[key]=png?c.toDataURL('image/png'):c.toDataURL('image/jpeg',.84);picOf(key);kept=0;return {key,w:c.width,h:c.height}}
async function addPic(f,i=0){
  const here=picAt;if(!i)setTimeout(()=>picAt=null);
  const u=URL.createObjectURL(f);let m;try{m=await loadImg(u)}catch(_){return tip('这张图片打不开：'+f.name)}finally{setTimeout(()=>URL.revokeObjectURL(u),1e3)}
  const q=keepPic(m,f.type==='image/png'),r=st.getBoundingClientRect(),w=Math.min(vp.width*.45,q.w),h=w*q.h/q.w,lim=(v,hi)=>Math.max(0,Math.min(Math.max(0,hi),v)),cx=(here?here[0]:(r.width/2-V.x)/V.s)+i*14,cy=(here?here[1]:(r.height/2-V.y)/V.s)+i*14;
  delete lay.hide.img;delete lay.lock.img;layBtn();tool='sel';const o=add({t:'img',key:q.key,w,h,x:lim(cx-w/2,vp.width-w),y:lim(cy-h/2,vp.height-h)});await (picOf(q.key).decode?picOf(q.key).decode().catch(()=>{}):0);commit();select(o);
}
const addImg=u=>{const k=nid();imgs[k]=u;picOf(k);kept=0;return k};
const bent=o=>{const m=picOf(o.key);return !!(m&&m.naturalWidth&&Math.abs(o.w*m.naturalHeight/(o.h*m.naturalWidth)-1)>.02)}; // pulled out of proportion
function cropPic(o){ // the whole picture stays in the file, so it can be cut again or restored
  const id=o.id;Crop.open({src:imgs[o.key0||o.key],mask:o.mk&&imgs[o.mk],fr:o.fr},async R=>{
    const q=list().find(x=>x.id===id);if(!q)return;const f=q.fr||[0,0,1,1],w=q.w/(f[2]-f[0]),h=q.h/(f[3]-f[1]),x=q.x-f[0]*w,y=q.y-f[1]*h,k0=q.key0||q.key; // where the whole picture would lie
    if(R.whole){q.key=k0;delete q.key0;delete q.mk;delete q.fr;Object.assign(q,{x,y,w,h})}else{q.key0=k0;q.key=addImg(R.url);if(R.mask)q.mk=addImg(R.mask);else delete q.mk;q.fr=R.fr;Object.assign(q,{x:x+R.fr[0]*w,y:y+R.fr[1]*h,w:w*(R.fr[2]-R.fr[0]),h:h*(R.fr[3]-R.fr[1])})}
    const m=picOf(q.key);if(m&&m.decode)await m.decode().catch(()=>{});draw.sp=null;commit();select(q)}).catch(e=>{console.warn(e);tip('这张图片打不开')})}
async function rotate(o){const m=picOf(o.key);if(!m)return;delete o.key0;delete o.mk;delete o.fr;const q=keepPic(m,imgs[o.key].startsWith('data:image/png'),true),cx=o.x+o.w/2,cy=o.y+o.h/2;o.key=q.key;[o.w,o.h]=[o.h,o.w];o.x=cx-o.w/2;o.y=cy-o.h/2;commit();select(o)}
/* 换掉这页的图纸: a page of another PDF (or a photo) takes the place of this page; the marks stay. When the new page is another size
   they are scaled with it (same shape) or left where they are. The old page can be put back from the tip, until the file is closed. */
async function readSheets(f){ // another PDF, or a photo laid on a page as big as this one; its marks (editable copy) come apart from the pages
  let b=new Uint8Array(await f.arrayBuffer()),data=null;const H=(...k)=>k.every((v,i)=>b[i]===v);
  try{if(H(0xff,0xd8)||H(0x89,0x50)){const P=await PDFLib.PDFDocument.create(),im=H(0xff,0xd8)?await P.embedJpg(b):await P.embedPng(b),k=Math.min(vp.width/im.width,vp.height/im.height),pg=P.addPage([vp.width,vp.height]);pg.drawImage(im,{x:(vp.width-im.width*k)/2,y:(vp.height-im.height*k)/2,width:im.width*k,height:im.height*k});b=await P.save()}
    else{const u=await unmark(b);b=u.bytes;data=u.data}}catch(e){console.error(e);tip(/encrypt/i.test(e.message)?'这个 PDF 有密码保护':'打不开这个文件');return null}
  try{return {b,data,d:await pdfjsLib.getDocument({data:b.slice(),...DOCOPT}).promise}}catch(e){tip(/encrypt|password/i.test(e.message+e.name)?'这个 PDF 有密码保护':'打不开这个文件');return null}}
async function sheetPics(d){const D=$('dlg'),own=D.firstElementChild;for(const e of D.querySelectorAll('.pc')){if(D.hidden||D.firstElementChild!==own)break;const p=await d.getPage(+e.dataset.i+1),v0=p.getViewport({scale:1}),v=p.getViewport({scale:Math.min(2,240/v0.width)}),c=e.querySelector('canvas');c.width=v.width;c.height=v.height;try{await p.render({canvasContext:c.getContext('2d'),viewport:v,intent:'print'}).promise}catch(_){}}}
const sheetGrid=d=>`<div class="pg-pic sw">${Array.from({length:d.numPages},(_,i)=>`<button class="pc" data-i="${i}"><canvas></canvas><span>${i+1}</span></button>`).join('')}</div>`;
const whereB=()=>{const nm=i=>pname(i)?'（'+esc(pname(i).slice(0,16))+'）':'';return `<label class="awh">加到 <select id="awh"><option value="0">最前面</option>${Array.from({length:pageN},(_,i)=>`<option value="${i+1}"${i===cur?' selected':''}>${i===pageN-1?'最后面，':''}第 ${i+1} 页${nm(i)}后面${i===cur?' · 现在这页':''}</option>`).join('')}</select></label>`};
function addBlank(){dlg(`<h2>加空白页</h2><p class="note" style="margin:0">大小跟现在这页一样。</p>${whereB()}<div class="r"><button class="btn" id="sx">取消</button><button class="btn pri" id="aok">加入</button></div>`);
  const D=$('dlg');$('sx').onclick=()=>D.hidden=true;$('aok').onclick=()=>{D.hidden=true;pages('add',+$('awh').value)}}
/* ＋ → PDF 的页: which pages, and after which one they go; both asked in one sheet */
async function addFrom(f){
  const s=await readSheets(f);if(!s||!vp)return;const n=s.d.numPages,on=new Set(n===1?[0]:[]);
  dlg(`<div class="ph"><h2>加哪几页？</h2>${n>1?'<button class="btn" id="aall">全选</button>':''}</div>${sheetGrid(s.d)}${whereB()}<div class="r"><button class="btn" id="sx">取消</button><button class="btn pri" id="aok"></button></div>`);
  const D=$('dlg'),A=[...D.querySelectorAll('.pc')],upd=()=>{A.forEach((e,i)=>{e.classList.toggle('on',on.has(i));e.setAttribute('aria-pressed',on.has(i))});$('aok').disabled=!on.size;$('aok').textContent=on.size?'加入 '+on.size+' 页':'先选要加的页';if($('aall'))$('aall').textContent=on.size===n?'全不选':'全选'};upd();
  A.forEach((e,i)=>e.onclick=()=>{on.has(i)?on.delete(i):on.add(i);upd()});if($('aall'))$('aall').onclick=()=>{const all=on.size===n;on.clear();if(!all)A.forEach((_,i)=>on.add(i));upd()};
  $('sx').onclick=()=>D.hidden=true;$('aok').onclick=()=>{D.hidden=true;addSheets(s,[...on].sort((a,b)=>a-b),+$('awh').value)};sheetPics(s.d)}
async function addSheets(s,L,at){
  if(paging)return;paging=true;const old={src,hist,hp,objs,pnames,cur};try{
    const pdf=await PDFLib.PDFDocument.load(src,{updateMetadata:false}),O=await PDFLib.PDFDocument.load(s.b,{updateMetadata:false}),Q=await pdf.copyPages(O,L);Q.forEach((q,i)=>pdf.insertPage(at+i,q));
    const b=await pdf.save(),d=await pdfjsLib.getDocument({data:b.slice(),...DOCOPT}).promise,X=s.data||{},key={},k2=k=>key[k]||(key[k]=addImg(X.imgs[k])); // ids and pictures get new names, so nothing here is overwritten
    const M=L.map(i=>((X.objs||[])[i]||[]).map(o=>{o=cp(o);o.id=nid();for(const k of ['key','key0','mk'])if(o[k]&&X.imgs&&X.imgs[o[k]])o[k]=k2(o[k]);return o})),put=a=>{while(a.length<pageN)a.push([]);a.splice(at,0,...cp(M));return a};
    hist=hist.map(h=>JSON.stringify(put(JSON.parse(h))));objs=JSON.parse(hist[hp]);pnames=pnames.slice();while(pnames.length<at)pnames.push('');pnames.splice(at,0,...L.map(i=>(X.pnames||[])[i]||''));while(ptitles.length<at)ptitles.push('');ptitles.splice(at,0,...L.map(()=>''));
    if(REF&&REF.n>=at)REF.n+=L.length;await sheetsIn(b,d,at);panel();window.stat?.('mark addpages',{n:L.length});const H=hist.length;
    tip(`加了 ${L.length} 页，现在在第 ${cur+1} 页`,6000,['拿掉',async()=>{if(paging)return;paging=true;try{if(hist.length!==H||hp!==old.hp)return tip('之后又画了东西，请点上面的页码，选那一页删除');({hist,hp,objs,pnames}=old);refClose();sel=null;ptitles=[];await sheetsIn(old.src,await pdfjsLib.getDocument({data:old.src.slice(),...DOCOPT}).promise,old.cur);panel();tip('拿掉了',1800)}finally{paging=false}}]);
  }catch(e){console.error(e);tip('这份 PDF 加不进去')}finally{paging=false}}
/* a page to another place (dragged in the page picker): its marks in every history step, its name and its small picture go with it */
async function movePage(a,z){
  if(paging||a===z)return false;paging=true;try{
    const pdf=await PDFLib.PDFDocument.load(src,{updateMetadata:false}),pg=pdf.getPage(a),n=pg.node;
    for(const k of ['Resources','MediaBox','CropBox','Rotate']){const K=PDFLib.PDFName.of(k),v=n.get(K)||n.getInheritableAttribute(K);if(v)n.set(K,v)} // what it had from its old place in the page tree
    pdf.removePage(a);pdf.insertPage(z,pg);const b=await pdf.save(),d=await pdfjsLib.getDocument({data:b.slice(),...DOCOPT}).promise;
    const mv=A=>{A=Array.from({length:pageN},(_,i)=>A[i]);A.splice(z,0,A.splice(a,1)[0]);return A},I=mv([...Array(pageN).keys()]),tb=mv(tbase);
    hist=hist.map(h=>JSON.stringify(mv(JSON.parse(h)).map(x=>x||[])));objs=JSON.parse(hist[hp]);pnames=mv(pnames).map(x=>x||'');ptitles=mv(ptitles).map(x=>x||'');cur=I.indexOf(cur);if(REF)REF.n=I.indexOf(REF.n);
    await sheetsIn(b,d,cur,tb);panel();window.stat?.('mark movepage');return true;
  }catch(e){console.error(e);tip('这份 PDF 没办法换页的位置');return false}finally{paging=false}}
/* Tiles of the page picker: pulled with a mouse, or held 0.3 s and pulled with a finger. The tile follows the pointer, a line shows
   where it will go; the others stay where they are until it is let go. done(from, to) */
function dragTiles(G,done){
  let d=null,raf=0;const T=()=>[...G.querySelectorAll('.pc')],off=()=>{if(!d)return;clearTimeout(d.t);cancelAnimationFrame(raf);d.e.classList.remove('lift');d.e.style.transform='';T().forEach(e=>e.classList.remove('bef','aft'));G.classList.remove('dragging');d=null};
  const lift=()=>{d.on=true;d.t=0;d.s0=G.scrollTop;d.e.classList.add('lift');G.classList.add('dragging');try{G.setPointerCapture(d.id)}catch(_){}if(!d.m&&navigator.vibrate)navigator.vibrate(12);step()};
  const aim=()=>{d.e.style.transform=`translate(${d.x-d.x0}px,${d.y-d.y0+G.scrollTop-d.s0}px) scale(1.04)`;
    const A=T(),one=A.length<2||A[1].offsetLeft===A[0].offsetLeft;let best=null,bd=1e9;A.forEach((e,i)=>{if(e===d.e)return;const b=e.getBoundingClientRect(),q=Math.hypot(Math.max(b.left-d.x,0,d.x-b.right),Math.max(b.top-d.y,0,d.y-b.bottom));if(q<bd){bd=q;best=[e,i,one?d.y>(b.top+b.bottom)/2:d.x>(b.left+b.right)/2]}});
    A.forEach(e=>e.classList.remove('bef','aft'));const own=A.indexOf(d.e),o=G.getBoundingClientRect(),h=d.e.offsetLeft+o.left,v=d.e.offsetTop+o.top-G.scrollTop;d.to=own;
    if(d.x>h&&d.x<h+d.e.offsetWidth&&d.y>v&&d.y<v+d.e.offsetHeight||!best)return; // still over its own place
    const s=best[1]+(best[2]?1:0),to=s>own?s-1:s;d.to=to;if(to!==own){best[0].classList.add(best[2]?'aft':'bef');G.classList.toggle('one',one)}};
  const step=()=>{if(!d||!d.on)return;const b=G.getBoundingClientRect(),k=d.y<b.top+44?-1:d.y>b.bottom-44?1:0;if(k)G.scrollTop+=k*7;aim();raf=requestAnimationFrame(step)};
  G.addEventListener('pointerdown',e=>{const c=e.target.closest('.pc');if(!c||e.button||paging||e.target.closest('.pe,input'))return;if(d){off();return}d={e:c,id:e.pointerId,m:e.pointerType==='mouse',x:e.clientX,y:e.clientY,x0:e.clientX,y0:e.clientY};if(!d.m)d.t=setTimeout(()=>d&&lift(),300)});
  G.addEventListener('pointermove',e=>{if(!d||e.pointerId!==d.id)return;d.x=e.clientX;d.y=e.clientY;if(d.on)return;if(Math.hypot(d.x-d.x0,d.y-d.y0)>(d.m?6:9)){if(d.m)lift();else off()}});
  G.addEventListener('pointerup',e=>{if(!d||e.pointerId!==d.id)return;if(!d.on)return off();aim();const from=T().indexOf(d.e),to=d.to;off();G.dataset.drag=1;setTimeout(()=>delete G.dataset.drag,60);if(to!==from)done(from,to)});
  G.addEventListener('pointercancel',off);G.addEventListener('contextmenu',e=>{if(!e.target.closest('input'))e.preventDefault()});
  G.addEventListener('touchmove',e=>{if(d&&d.on&&e.cancelable)e.preventDefault()},{passive:false}); // held long enough: no scrolling any more
  G.addEventListener('click',e=>{if(G.dataset.drag){e.preventDefault();e.stopPropagation()}},true)}
async function sheetsIn(b,d,at,tb){sel=null;lastInk=null;src=b;doc=d;pageN=d.numPages;tzs={};kept=0;thumb=null;tbase=tb||[];det=base=null;draw.sp=null;for(const k in zcache)delete zcache[k];if(REF)refShow(Math.min(REF.n,pageN-1));await goPage(at);readTitles();store()}
async function swapFrom(f){
  const s=await readSheets(f);if(!s)return;const {b,d}=s;
  if(d.numPages===1)return swapPage(b,d,0);
  dlg(`<h2>用哪一页取代第 ${cur+1} 页？</h2>${sheetGrid(d)}<div class="r"><button class="btn" id="sx">取消</button></div>`);
  $('sx').onclick=()=>$('dlg').hidden=true;const D=$('dlg');D.querySelectorAll('.pc').forEach(e=>e.onclick=()=>{D.hidden=true;swapPage(b,d,+e.dataset.i)});sheetPics(d)}
async function swapPage(b,d,i){
  if(paging)return;const z=(await d.getPage(i+1)).getViewport({scale:1}),W=vp.width,Hh=vp.height,same=Math.abs(z.width-W)<1&&Math.abs(z.height-Hh)<1,alike=Math.abs(z.width/z.height-W/Hh)<.03;
  let scale=false;if(!same&&list().length)scale=alike?confirm(`新的一页大小不同（${Math.round(z.width)}×${Math.round(z.height)}，原来 ${Math.round(W)}×${Math.round(Hh)}）。\n标注跟着放大缩小？\n按「取消」就留在原来的位置。`):false;
  paging=true;const old=src,was=cp(list());try{
    const pdf=await PDFLib.PDFDocument.load(src,{updateMetadata:false}),O=await PDFLib.PDFDocument.load(b,{updateMetadata:false}),[q]=await pdf.copyPages(O,[i]);pdf.insertPage(cur,q);pdf.removePage(cur+1);
    const nb=await pdf.save();await swapDoc(nb);
    if(scale){const k=z.width/W;for(const o of list())scaleBy(o,k,0,0);commit()}
    tip(same||!list().length?'换好了，标注都留着':scale?'换好了，标注跟着缩放了':'换好了；新的一页大小不同，标注留在原来的位置',6000,['换回原来的',async()=>{if(paging)return;paging=true;try{await swapDoc(old);objs[cur]=was;commit();tip('换回原来的了',1800)}finally{paging=false}}]);
  }catch(e){console.error(e);tip('这一页换不了')}finally{paging=false}}
async function swapDoc(nb){const d=await pdfjsLib.getDocument({data:nb.slice(),...DOCOPT}).promise;src=nb;doc=d;kept=0;thumb=null;tbase=[];ptitles[cur]='';det=base=null;for(const k in zcache)delete zcache[k];draw.sp=null;await goPage(cur);readTitles();store()}
/* 纸张大小: the page itself is scaled onto another sheet, the marks with it (kept in proportion, white at the sides when the shape differs).
   Content and annotations are scaled, then the page box is laid round them, so nothing has to be redrawn. */
const PICN=pic('<path d="M5 3h9l5 5v13H5zM14 3v5h5M8.500 17.500v-4M8.500 17.500h7M15.500 17.500l-7-4"/>'),papB=()=>`<button class="btn papb" id="papb">${PICN}<span>纸张大小</span><small>${paperName()}</small><b>›</b></button>`,pageB=()=>{const b=(id,d,s,c='')=>`<button class="${c}" id="${id}">${pic(d)}${s}</button>`;return `<div class="pgat" id="pgat" aria-live="polite"></div><div class="pgb">${b('pggo','<path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12z"/><circle cx="12" cy="12" r="3"/>','打开','go')}${b('pgsw','<path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6l-2-2M15 16H9l2 2"/>','取代图纸')}<button id="papb">${PICN}纸张大小</button>${pageN>1?b('pgrm','<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>','删除','del'):'<button id="pgrm" hidden></button>'}</div>`};
const MMP=72/25.4,paperName=()=>{const u=rulerUnit(),m=x=>Math.round(x/MMP);return (u.n&&!u.n.startsWith('当')?u.n+' · ':'')+m(vp.width)+' × '+m(vp.height)+' mm'};
function paperDlg(then){ // then = what to go back to
  if(!vp)return;let v=(PAPER.find(q=>q[0]===rulerUnit().n)||[''])[0];const m=x=>Math.round(x/MMP);
  dlg(`<h2>纸张大小</h2><p class="note" style="margin:0 0 10px">现在：${paperName()}。图纸和标注一起放大缩小，比例不变。</p><div class="ppr">${PAPER.map(q=>`<button class="btn" data-p="${q[0]}">${q[0]}</button>`).join('')}<button class="btn" data-p="cus">自订</button></div>
    <div class="ppc" hidden><label>宽 <input type="text" inputmode="decimal" id="pw" value="${m(vp.width)}"></label><label>高 <input type="text" inputmode="decimal" id="ph" value="${m(vp.height)}"></label><span>mm</span></div>${pageN>1?`<label class="k"><input type="checkbox" id="pall" checked><span>全部 ${pageN} 页<small>不勾就只改第 ${cur+1} 页</small></span></label>`:''}<div class="r"><button class="btn" id="sx">取消</button><button class="btn pri" id="pok">改</button></div>`);
  const D=$('dlg'),val=k=>parseFloat($(k).value.replace(',','.')),good=x=>x>=20&&x<=2000,upd=()=>{D.querySelectorAll('[data-p]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.p===v));D.querySelector('.ppc').hidden=v!=='cus';$('pok').disabled=!v||(v==='cus'&&!(good(val('pw'))&&good(val('ph'))))};upd();
  D.querySelectorAll('[data-p]').forEach(b=>b.onclick=()=>{v=b.dataset.p;upd()});$('pw').oninput=$('ph').oninput=upd;$('sx').onclick=()=>{D.hidden=true;if(then)then()};
  $('pok').onclick=async()=>{const q=PAPER.find(q=>q[0]===v),all=!!($('pall')&&$('pall').checked),S=q?null:[val('pw'),val('ph')];D.hidden=true;await paper(q?q[0]:'',q?(w,h)=>w>h?[q[1],q[2]]:[q[2],q[1]]:()=>S,all);if(then)then()}}
async function paper(name,size,all){ // size(w, h) = the sheet in mm, lying or standing like the page
  if(paging)return;paging=true;const old={src,hist,hp};try{
    refClose();sel=null;lastInk=null;const pdf=await PDFLib.PDFDocument.load(src,{updateMetadata:false}),T={};
    for(let i=0;i<pageN;i++){if(!all&&i!==cur)continue;const pg=pdf.getPage(i),v=(await doc.getPage(i+1)).getViewport({scale:1}),[W,H]=size(v.width,v.height).map(x=>x*MMP),k=Math.min(W/v.width,H/v.height);if(Math.abs(W-v.width)<1.5&&Math.abs(H-v.height)<1.5)continue;
      const [x0,y0,x1,y1]=v.viewBox,turn=v.rotation%180!==0,w=turn?H:W,h=turn?W:H,X=(x0+x1)/2*k-w/2,Y=(y0+y1)/2*k-h/2;
      pg.scaleContent(k,k);pg.scaleAnnotations(k,k);for(const b of ['BleedBox','TrimBox','ArtBox'])pg.node.delete(PDFLib.PDFName.of(b));pg.setMediaBox(X,Y,w,h);pg.setCropBox(X,Y,w,h);T[i]={k,x:(W-v.width*k)/2,y:(H-v.height*k)/2}}
    if(!Object.keys(T).length)return tip('已经是这个大小了',2000);
    const ch=A=>{for(const i in T){const {k,x,y}=T[i];for(const o of A[i]||[]){scaleBy(o,k,0,0);if(o.t!=='img'&&o.w)o.w=Math.max(.2,r2(o.w*k));if(o.cs)o.cs=o.cs.map(c=>[c[0],r2(c[1]*k),c[2],c[3]]);if(o.hd)o.hd=r2(o.hd*k);if(o.t==='dim'&&o.size)o.size=r2(o.size*k);shift(o,x,y)}}return A};
    const nb=await pdf.save();hist=hist.map(h=>JSON.stringify(ch(JSON.parse(h))));objs=JSON.parse(hist[hp]);const rl=RL;RL=null;tzs={};await swapDoc(nb);if(rl)rulerTog();panel();window.stat?.('mark paper',{size:name||'custom'});
    tip('纸张改成 '+paperName(),6000,['改回来',async()=>{if(paging)return;paging=true;try{if(hist.length!==old.hist.length)return tip('之后又画了东西，请点上面的页码 → 纸张大小改回来');hist=old.hist;objs=JSON.parse(hist[hp]);sel=null;RL=null;await swapDoc(old.src);panel();tip('改回来了',1800)}finally{paging=false}}]);
  }catch(e){console.error(e);tip('这份 PDF 改不了纸张大小')}finally{paging=false}}
let paging=false;
async function pages(k,to=cur+1){ // the PDF itself changes; every step of the history gets the page too, so undo keeps working
  if(paging)return;paging=true;try{
    const pdf=await PDFLib.PDFDocument.load(src,{updateMetadata:false}),at=k==='add'?to:cur;if(k==='add')pdf.insertPage(at,[vp.width,vp.height]);else pdf.removePage(at);
    const b=await pdf.save(),d=await pdfjsLib.getDocument({data:b.slice(),...DOCOPT}).promise,ch=a=>{while(a.length<pageN)a.push([]);k==='add'?a.splice(at,0,[]):a.splice(at,1);return a};
    hist=hist.map(h=>JSON.stringify(ch(JSON.parse(h))));objs=ch(objs);src=b;doc=d;pageN=d.numPages;if(REF){if(pageN<2)refClose();else{if(k==='add'?REF.n>=at:REF.n>at)REF.n+=k==='add'?1:-1;refShow(Math.min(REF.n,pageN-1))}}kept=0;thumb=null;tbase=[];for(const a of [pnames,ptitles]){while(a.length<at)a.push('');k==='add'?a.splice(at,0,a===pnames?'空白页':''):a.splice(at,1)}await goPage(k==='add'?at:Math.min(at,pageN-1));store();if(k==='add')tip('加了空白页，现在在第 '+(cur+1)+' 页');
  }catch(e){console.error(e);tip('这份 PDF 没办法改页')}finally{paging=false}}
$('newb').onclick=async()=>{try{await libs()}catch(_){$('err').textContent='PDF 工具载入失败，请检查网络。';return}const pdf=await PDFLib.PDFDocument.create();pdf.addPage([595.28,841.89]);const d=new Date();openDoc((await pdf.save()).buffer,'空白图纸 '+(d.getMonth()+1)+'-'+d.getDate()+'.pdf')};
$('set').onclick=()=>{
  dlg(`<h2>设定</h2><label>工具栏透明度 <b id="pav">${100-SET.pa}%</b><input type="range" id="pa" min="0" max="80" step="5" value="${100-SET.pa}"></label><div class="gsx">${gestHtml()}</div><p class="note" style="margin:8px 0 0">版本 ${VER}${speed?'<br>上一次拖动：'+speed:''}</p><div class="r"><button class="btn" id="dkb">工具栏放回下方</button><button class="btn pri" id="sx">好</button></div>`);
  $('dlg').classList.add('clear');gestBind(); // no dimming, to see the effect
  $('pa').oninput=e=>{SET.pa=100-e.target.value;$('pav').textContent=e.target.value+'%';glass();keep()};
  $('dkb').onclick=()=>{DK.x=.5;DK.y=1;DK.mini=false;keep();dock()};$('sx').onclick=()=>$('dlg').hidden=true};
function dlg(h){LP=null;ctxOff();unpick();$('dlg').className='';$('dlg').innerHTML=`<div role="dialog" aria-modal="true">${h}</div>`;$('dlg').hidden=false}
$('dlg').onclick=e=>{if(e.target===$('dlg')){$('dlg').hidden=true;if(vp)drawSel()}};
$('back').onclick=async()=>{refClose();if(LP)LP.close();await store();doc=null;vp=null;dropOpen();$('app').hidden=true;$('home').hidden=false;recent()};
addEventListener('keydown',e=>{
  if($('app').hidden)return;if(view){const k=e.key;if(k==='Escape')viewOn(false);else if(/^(ArrowRight|PageDown| )$/.test(k)){e.preventDefault();if(cur<pageN-1)goPage(cur+1)}else if(/^(ArrowLeft|PageUp)$/.test(k)){e.preventDefault();if(cur)goPage(cur-1)}return}
  if(!$('dlg').hidden){if(e.key==='Escape'){LP=null;$('dlg').hidden=true;drawSel()}return}if(/^(INPUT|TEXTAREA)$/.test(e.target.tagName))return;const c=e.ctrlKey||e.metaKey,k=e.key.toLowerCase(),o=selO();
  if(!c&&(k==='['||k===']')){if(g)return;if(o&&bySize(o))turnSize(true,k===']');else if(!o&&toolSize())turnSize(false,k===']')}
  else if(c&&k==='z'){e.preventDefault();step(e.shiftKey?1:-1)}else if(c&&k==='y'){e.preventDefault();step(1)}else if(c&&k==='s'){e.preventDefault();saveDlg()}
  else if(c&&k==='c'&&o)clip=copyOf(o);else if(c&&k==='v'&&clip){const n=cp(clip),f=items(n)[0];if(list().some(x=>JSON.stringify({...x,id:0})===JSON.stringify({...f,id:0})))shift(n,12,12);addCopy(n)}
  else if(lk(o)&&(/^(delete|backspace)$/.test(k)||k.startsWith('arrow')))tip('锁定了，先点「解锁」',1800);
  else if((k==='delete'||k==='backspace')&&o){if(o.t==='grp')return grpAct(o,'del');remove(o);commit();panel()}else if(k==='enter'&&pend)$('ask').firstElementChild.click();else if(k==='escape'){if(PK)unpick();else if(pend)unpend();else select(null)}
  else if(k==='pagedown')goPage(cur+1);else if(k==='pageup')goPage(cur-1);
  else if(o&&k.startsWith('arrow')){e.preventDefault();const d=e.shiftKey?5:.5;shift(o,k==='arrowleft'?-d:k==='arrowright'?d:0,k==='arrowup'?-d:k==='arrowdown'?d:0);commit()}
});
// The app always fills the window; nothing is laid out anew when the keyboard comes, so the drawing doesn't jump. Only what is being
// typed in is lifted above it (`lift`), the drawing moves just when the mark would be hidden, and goes back afterwards. Counted only while
// typing: iPadOS can keep reporting the short height after the keyboard is gone.
const typing=()=>{const a=document.activeElement;return !!a&&(a.tagName==='TEXTAREA'||(a.tagName==='INPUT'&&a.type==='text'))};
let lift=0,beforeKb=null;
/* A phone browser slides the whole page up when the keyboard opens, so the top of the app leaves the screen. The app is moved down by the same
   amount: then its top is the top of what can be seen, and the palette sits right above the keyboard. Some browsers make the page shorter instead. */
let tallest=[0,0],slid=0;
function size(){
  const v=window.visualViewport,t=typing();if(tallest[0]!==innerWidth)tallest=[innerWidth,0];if(!t)tallest[1]=innerHeight;else tallest[1]=Math.max(tallest[1],innerHeight);
  const kb=v&&t&&v.scale<1.01&&innerHeight-v.height>100,n=kb?Math.round(innerHeight-v.height):0,off=kb?Math.round(v.offsetTop):0,short=t&&PHONE&&tallest[1]-innerHeight>150,was=document.body.classList.contains('kb'),now=(!!n||short)&&!floats();
  if(off!==slid){slid=off;$('app').style.transform=off?`translateY(${off}px)`:''}
  if(n!==lift||now!==was){lift=n;document.body.classList.toggle('kb',now);$('dock').style.translate=lift&&!floats()?`0 ${-lift}px`:'';dock();if(n||now){clearTimeout(size.t);size.t=setTimeout(()=>reveal(),80);clearTimeout(size.t2);size.t2=setTimeout(()=>reveal(),330)}}
  if(!kb&&!t){if(scrollY||(v&&v.offsetTop))scrollTo(0,0);if(beforeKb&&!g&&!pinch){const b=beforeKb;beforeKb=null;if(vp&&b.p===cur){glide(()=>{V=b.V;fitted=b.f;place()});setTimeout(()=>reveal(true),260)}}}
}
const sizeSoon=()=>{size();setTimeout(size,120);setTimeout(size,500)};
if(window.visualViewport){visualViewport.addEventListener('resize',size);visualViewport.addEventListener('scroll',size)}
for(const t of ['resize','orientationchange','pageshow'])addEventListener(t,sizeSoon);
for(const t of ['focusin','focusout'])document.addEventListener(t,sizeSoon);
// a page shown whole stays whole when the space changes (turning the tablet, split view)
let box=[0,0];new ResizeObserver(()=>{const r=st.getBoundingClientRect();if(!r.width||typing())return;const was=box;box=[r.width,r.height];if(vp&&was[0]&&(Math.abs(r.width-was[0])>30||(fitted&&Math.abs(r.height-was[1])>120)))fit()}).observe(st);

/* ---------- PDF: marks in, marks out ---------- */
const hex=c=>[1,3,5].map(i=>(parseInt(c.substr(i,2),16)/255).toFixed(3)).join(' ');
// as: the layer settings to save with (what is on screen, or everything put back). A dimmed drawing gets a see-through white sheet over it,
// which unmark takes off again; hidden in the flat file, it is really left out
async function build(editable,as=lay){
  const seen=o=>!as.hide[layOf(o.t)],much=o=>(o.op??1)*(as.op[layOf(o.t)]??1),prims=o=>{const P=shapes(o),a=much(o);if(a<1)for(const p of P)p.al=a;return P},base=as.base??1;
  const L=PDFLib,N=s=>L.PDFName.of(s),pdf=await L.PDFDocument.load(src,{updateMetadata:false}),X=pdf.context,emb={};let font=null,fk=0;
  for(let i=0;i<pageN;i++){
    const O=(objs[i]||[]).filter(seen);if(!O.length&&base>=1)continue;
    const node=pdf.getPage(i).node,vw=(await doc.getPage(i+1)).getViewport({scale:1}),t=vw.transform,[a,b,c,d,e,f]=t,D=a*d-b*c,n=v=>(+v.toFixed(4)).toString();
    // everything below is written in screen coordinates (y down); this matrix undoes pdf.js's page → screen one
    const ops=['q',[d/D,-b/D,-c/D,a/D,(c*f-d*e)/D,(b*e-a*f)/D].map(v=>+v.toFixed(6)).join(' ')+' cm 1 J 1 j'],A=O.flatMap(o=>prims(o));
    const path=(p,cl)=>p.map((q,j)=>n(q[0])+' '+n(q[1])+(j?' l':' m')).join(' ')+(cl?' h':'');
    const curve=p=>{let c=p[0],o=n(c[0])+' '+n(c[1])+' m';for(let j=1;j<p.length-1;j++){const q=p[j],e=mid(q,p[j+1]);o+=' '+[c[0]+(q[0]-c[0])*2/3,c[1]+(q[1]-c[1])*2/3,e[0]+(q[0]-e[0])*2/3,e[1]+(q[1]-e[1])*2/3,e[0],e[1]].map(n).join(' ')+' c';c=e}const z=p[p.length-1];return o+' '+n(z[0])+' '+n(z[1])+' l'};
    const gs=(al,m)=>{const k='MsMg'+(m?'s':'a')+Math.round(al*100);node.setExtGState(N(k),X.register(X.obj({Type:'ExtGState',BM:m?'Multiply':'Normal',ca:r2(al),CA:r2(al)})));return '/'+k+' gs'};
    const embI=async p=>{const ref=emb[p.key]||(emb[p.key]=await (imgs[p.key].startsWith('data:image/png')?pdf.embedPng(imgs[p.key]):pdf.embedJpg(imgs[p.key]))),key='MsMp'+p.key;await ref.embed();node.setXObject(N(key),ref.ref);ops.push(`q ${n(p.w)} 0 0 ${n(-p.h)} ${n(p.x)} ${n(p.y+p.h)} cm /${key} Do Q`)};
    const gone=base<=0&&!editable;if(base<1&&!gone)ops.push(`q ${gs(1-base)} 1 1 1 rg -2 -2 ${n(vw.width+4)} ${n(vw.height+4)} re f Q`);
    for(const p of A)if(p.k==='i'&&!p.top&&imgs[p.key]){if(p.al<1)ops.push('q '+gs(p.al));await embI(p);if(p.al<1)ops.push('Q')} // pictures first, under the marks
    for(const p of A)if(p.cut){const c=cutPic(p,8),im=await pdf.embedPng(c.v.toDataURL('image/png')),key='MsMk'+i+'_'+fk++;await im.embed();node.setXObject(N(key),im.ref);ops.push(`q ${gs(p.al??1,1)} ${n(c.w)} 0 0 ${n(-c.h)} ${n(c.x)} ${n(c.y+c.h)} cm /${key} Do Q`)}else if(p.k==='f')ops.push('q '+gs(p.al??1,1)+' '+hex(p.col)+' rg '+p.rings.map(r=>path(r,1)).join(' ')+' f* Q');
    const embZ=async o=>{const im=await pdf.embedPng((await zcrop(o,i)).toDataURL('image/png')),key='MsMz'+o.id;await im.embed();node.setXObject(N(key),im.ref);
      const R=o.r,c=.5523*R,q=(...v)=>v.map(n).join(' ');ops.push(`q ${q(o.x+R,o.y)} m ${q(o.x+R,o.y+c,o.x+c,o.y+R,o.x,o.y+R)} c ${q(o.x-c,o.y+R,o.x-R,o.y+c,o.x-R,o.y)} c ${q(o.x-R,o.y-c,o.x-c,o.y-R,o.x,o.y-R)} c ${q(o.x+c,o.y-R,o.x+R,o.y-c,o.x+R,o.y)} c h W n ${n(2*R)} 0 0 ${n(-2*R)} ${n(o.x-R)} ${n(o.y+R)} cm /${key} Do Q`)};
    for(const o of O){const from=ops.length;for(const p of prims(o)){
      if(p.k==='i'&&p.top&&imgs[p.key])await embI(p);
      if(p.k==='z')await embZ(p.o);
      if(p.k==='l')ops.push(hex(p.col)+' RG '+n(p.w)+' w '+(p.ds?'['+dashOf(p.ds,p.w).map(n).join(' ')+'] 0 d ':'')+(p.sm?curve(p.pts):path(p.pts,p.close))+(p.fl?' '+hex(p.col)+' rg B':' S')+(p.ds?' [] 0 d':''));
      if(p.k==='t'&&p.s.trim()){
        let h=null;if(!font)font=await pdf.embedFont(L.StandardFonts.Helvetica);try{h=font.encodeText(p.s)}catch(_){}
        if(h){node.setFontDictionary(N('MsMf'),font.ref);ops.push(`BT /MsMf ${n(p.z)} Tf ${hex(p.col)} rg 1 0 0 -1 ${n(p.x)} ${n(p.y)} Tm ${h} Tj ET`)}
        else{ // Chinese and the like: a sharp picture of the words
          const k=6,w=tw(p.s,p.z)+2,H=p.z*1.4,cv=document.createElement('canvas');cv.width=Math.ceil(w*k);cv.height=Math.ceil(H*k);const x=cv.getContext('2d');x.scale(k,k);x.font=p.z+'px '+FONT;x.fillStyle=p.col;x.fillText(p.s,1,p.z*1.05);
          const im=await pdf.embedPng(cv.toDataURL('image/png')),key='MsMi'+i+'_'+fk++;await im.embed();node.setXObject(N(key),im.ref);ops.push(`q ${n(w)} 0 0 ${n(-H)} ${n(p.x-1)} ${n(p.y-p.z*1.05+H)} cm /${key} Do Q`)}
      }}
      const al=much(o);if(al<1&&ops.length>from){ // see-through as one piece, so crossing strokes don't darken each other
        const b=bbox(o),key='MsMx'+i+'_'+fk++,form=X.register(X.flateStream('1 J 1 j\n'+ops.splice(from).join('\n'),{Type:'XObject',Subtype:'Form',BBox:[b.x0-20,b.y0-20,b.x1+20,b.y1+20].map(r2),Group:{S:'Transparency'},Resources:node.Resources(),...(editable?{MsMark:true}:{})}));
        node.setXObject(N(key),form);ops.push(`q ${gs(al)} /${key} Do Q`)}
    }
    ops.push('Q');
    const mk=s=>X.register(X.flateStream(s,editable?{MsMark:true}:{})),old=node.get(N('Contents')),oc=old&&!gone&&X.lookup(old),arr=X.obj([mk('q\n')]);
    if(oc instanceof L.PDFArray)for(let j=0;j<oc.size();j++)arr.push(oc.get(j));else if(old&&!gone)arr.push(old);if(gone)node.delete(N('Annots'));arr.push(mk('\nQ\n'+ops.join('\n')+'\n'));node.set(N('Contents'),arr);
  }
  if(editable)pdf.catalog.set(N('MsMarkData'),X.register(X.flateStream(new TextEncoder().encode(JSON.stringify({v:1,name,pnames,objs,lay:{...as,base0:undefined},imgs:Object.fromEntries(Object.entries(imgs).filter(([k])=>objs.some(l=>l.some(o=>o.key===k||o.key0===k||o.mk===k))))})))));
  return pdf.save();
}
// take our own drawing off again, so the marks can be edited
async function unmark(bytes){
  const L=PDFLib,N=s=>L.PDFName.of(s),pdf=await L.PDFDocument.load(bytes,{updateMetadata:false}),X=pdf.context,ref=pdf.catalog.get(N('MsMarkData'));if(!ref)return {bytes,data:null};
  const data=JSON.parse(new TextDecoder().decode(L.decodePDFRawStream(X.lookup(ref)).decode()));
  for(const p of pdf.getPages()){
    const c=X.lookup(p.node.get(N('Contents')));if(!(c instanceof L.PDFArray))continue;const arr=X.obj([]),mine=[];
    for(let j=0;j<c.size();j++){const r=c.get(j),s=X.lookup(r);if(s&&s.dict&&s.dict.has(N('MsMark')))mine.push(r);else arr.push(r)}
    if(!mine.length)continue;p.node.set(N('Contents'),arr);mine.forEach(r=>X.delete(r));
    const res=p.node.Resources();for(const k of ['Font','XObject','ExtGState']){const d=res&&res.lookupMaybe(N(k),L.PDFDict);if(d)for(const [key,v] of d.entries())if(key.toString().startsWith('/MsM')){d.delete(key);if(v instanceof L.PDFRef)X.delete(v)}}
  }
  pdf.catalog.delete(N('MsMarkData'));X.delete(ref);return {bytes:await pdf.save(),data};
}

/* ---------- open, remember, save ---------- */
/* Which drawing is open in this tab, where: after an update, or when the tablet drops the page to save memory, it comes back by itself */
let back2=null;
function keepOpen(){if(!doc||!recId)return;try{sessionStorage.setItem('mark-open',JSON.stringify({id:recId,p:cur,V:fitted||view?null:V,ver:VER}))}catch(_){}}
const dropOpen=()=>{try{sessionStorage.removeItem('mark-open')}catch(_){}};
addEventListener('pagehide',keepOpen);
async function openRec(r,at){
  const q=(await tx('readonly',s=>s.get(r.id),'pdf'))||{},f=r.src||q.src;r.imgs=q.imgs;if(!f){$('err').textContent='这份图纸的原档不在了，请重新打开 PDF。';return}recId=r.id;await openDoc(f,r.name,r,at)}
async function comeBack(){
  let a=null;try{a=JSON.parse(sessionStorage.getItem('mark-open'))}catch(_){}if(!a)return;dropOpen(); // taken out first: if opening it crashes the page, the next start is the normal one
  let r=null;try{r=await tx('readonly',s=>s.get(a.id))}catch(_){}if(!r||doc)return;
  $('home').classList.add('wait');$('err').textContent='正在回到刚才的图纸…';try{await openRec(r,a)}finally{$('home').classList.remove('wait')}
  if(doc&&a.ver<VER)tip('已更新到版本 '+VER,2500)}
async function openDoc(bytes,nm,o,at){
  $('err').textContent='打开中…';
  try{await libs()}catch(_){$('err').textContent='PDF 工具载入失败，请检查网络。';return}
  try{
    bytes=new Uint8Array(bytes);tzs={};
    if(o)src=bytes;else{
      const H=(...b)=>b.every((v,i)=>bytes[i]===v);
      if(H(0xff,0xd8)||H(0x89,0x50)){const pdf=await PDFLib.PDFDocument.create(),im=H(0xff,0xd8)?await pdf.embedJpg(bytes):await pdf.embedPng(bytes),k=Math.min(1,842/Math.max(im.width,im.height)),p=pdf.addPage([im.width*k,im.height*k]);p.drawImage(im,{x:0,y:0,width:im.width*k,height:im.height*k});bytes=await pdf.save()}
      const u=await unmark(bytes);src=u.bytes;o=u.data||{objs:[]};if(u.data&&u.data.name)nm=u.data.name;recId=0}
    doc=await pdfjsLib.getDocument({data:src.slice(),...DOCOPT}).promise;
  }catch(e){console.error(e);$('err').textContent=/encrypt|password/i.test((e.message||'')+e.name)?'这个 PDF 有密码保护，要先解除才能标注。':'打不开这个文件。';return}
  $('err').textContent='';name=nm.replace(/\.(pdf|jpe?g|png)$/i,'');pageN=doc.numPages;objs=Array.from({length:pageN},(_,i)=>(o.objs||[])[i]||[]);lay={hide:{},lock:{},op:{},...cp(o.lay||{})};imgs={...(o.imgs||{})};for(const k in pics)delete pics[k];Object.keys(imgs).forEach(picOf);draw.sp=null;kept=0;layBtn();if(!recId)recId=Date.now();
  window.stat?.('mark open',{pages:pageN,again:objs.some(l=>l.length)});hist=[JSON.stringify(objs)];hp=0;RL=null;refClose();pnames=(o.pnames||[]).slice();ptitles=[];tbase=[];here();readTitles();$('home').hidden=true;$('app').hidden=false;tool=objs.some(l=>l.length)?'sel':'fill';sel=null;cur=0;back2=at&&at.V;await goPage(at?at.p:0);store();
}
const db=()=>new Promise((ok,no)=>{const r=indexedDB.open('doc-mark',2);r.onupgradeneeded=()=>{const d=r.result;if(!d.objectStoreNames.contains('docs'))d.createObjectStore('docs',{keyPath:'id'});if(!d.objectStoreNames.contains('pdf'))d.createObjectStore('pdf',{keyPath:'id'})};r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const tx=async(m,f,n='docs')=>{const d=await db();return new Promise((ok,no)=>{const t=d.transaction(n,m),r=f(t.objectStore(n));t.oncomplete=()=>{d.close();ok(r&&r.result)};t.onabort=t.onerror=()=>{d.close();no(t.error)}})};
let thumb=null,autoT,kept=0; /* kept: the document whose PDF is already in the 'pdf' store */ function autosave(){clearTimeout(autoT);autoT=setTimeout(()=>g||ptr.size?autosave():store(),1800)}
async function store(){
  clearTimeout(autoT);if(!doc)return;try{
    const rec={id:recId,name,objs:cp(objs),pnames:pnames.slice(),lay:cp(lay),ts:Date.now()};
    if(!thumb||thumb.id!==recId){const w=(await doc.getPage(1)).getViewport({scale:1}).width,c=await render(0,96/w);thumb={id:rec.id,u:c.toDataURL('image/jpeg',.7)}}
    rec.thumb=thumb.u;const first=kept!==rec.id;if(first){const b=src,m={...imgs};await tx('readwrite',s=>s.put({id:rec.id,src:b,imgs:m}),'pdf');kept=rec.id}
    await tx('readwrite',s=>s.put(rec));if(!first)return;
    const all=(await tx('readonly',s=>s.getAll())).sort((a,b)=>b.ts-a.ts);for(const r of all.slice(10))await drop(r.id);
  }catch(e){console.warn(e);tip('这个浏览器没能自动保存，离开前请先储存')}
}
addEventListener('visibilitychange',()=>{if(document.hidden){keepOpen();store()}});
const drop=async id=>{await tx('readwrite',s=>s.delete(id));await tx('readwrite',s=>s.delete(id),'pdf')};
async function recent(){
  let a=[];try{a=(await tx('readonly',s=>s.getAll())).sort((x,y)=>y.ts-x.ts)}catch(_){}
  $('recent').innerHTML=a.length?'<h2>最近编辑</h2>'+a.map((r,i)=>`<div class="rec"><img src="${r.thumb}" alt=""><button class="o" data-i="${i}"><b>${esc(r.name)}</b><small>${new Date(r.ts).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})} · ${r.objs.reduce((n,l)=>n+(l||[]).length,0)} 个标注</small></button><button class="btn" data-x="${i}" aria-label="从列表拿掉">✕</button></div>`).join('')+'<p class="note">只存在这台设备的浏览器里。</p>':'';
  $('recent').querySelectorAll('.o').forEach(b=>b.onclick=()=>openRec(a[b.dataset.i]));
  $('recent').querySelectorAll('[data-x]').forEach(b=>b.onclick=async()=>{const r=a[b.dataset.x];if(confirm('从列表拿掉「'+r.name+'」？没有储存的标注会不见。')){await drop(r.id);recent()}});
}
function saveDlg(){
  if(document.activeElement)document.activeElement.blur();sel=null;tidy();draw();panel();
  const blank=objs.flat().filter(o=>o.t==='dim'&&vis(o)).reduce((n,o)=>n+o.vals.filter(v=>!String(v).trim()).length,0),off2=objs.flat().filter(o=>o.t==='dim'&&vis(o)&&o.sum&&dimSum(o).bad).length;
  const used=k=>objs.some(L=>(L||[]).some(o=>layOf(o.t)===k)),pc=v=>Math.round(v*100)+'%',off=[];if((lay.base??1)<1)off.push('原图纸'+(lay.base>0?' '+pc(lay.base):'隐藏'));for(const [k,n] of LAY)if(used(k)){if(lay.hide[k])off.push(n+'隐藏');else if((lay.op[k]??1)<1)off.push(n+' '+pc(lay.op[k]))} // what makes the picture differ from the full drawing
  dlg(`<h2>储存</h2><input type="text" id="sn" aria-label="文件名" value="${esc(name.replace(/(_marked|_edit)+( ?\(\d+\))?$/,'')||name)}_marked">
   <div id="sto" style="margin-top:12px"></div>
   <label class="k"><input type="checkbox" id="s1" checked><span>扁平版<small>给别人看或打印，标注已经固定在图上</small></span></label>
   <label class="k"><input type="checkbox" id="s2" checked><span>可编辑版<small>文件名带 _edit，以后在这里打开可以接着改</small></span></label>
   ${papB()}
   ${blank?`<p class="note">有 ${blank} 段尺寸还没填数字，储存后会是空的。</p>`:''}
   ${off2?`<p class="note" style="color:light-dark(#b3261e,#ef7a6d)">有 ${off2} 条尺寸，分段加起来跟总长对不上。</p>`:''}
   ${off.length?`<div class="sv"><b>现在画面上：${off.join('、')}</b><div class="r" style="margin:8px 0 6px;justify-content:flex-start"><button class="btn" data-as="now" aria-pressed="true">照现在的样子存</button><button class="btn" data-as="all" aria-pressed="false">还原再存</button></div><small id="svn"></small></div>`:''}
   <div class="r"><button class="btn" id="sx">取消</button>${window.Tray?'<button class="btn" id="st" disabled>📥 暂存区</button>':''}<button class="btn pri" id="sg" disabled>准备中…</button></div>`);
  $('papb').onclick=()=>{const n=$('sn').value,a=$('s1').checked,b=$('s2').checked;paperDlg(()=>{saveDlg();$('sn').value=n;$('s1').checked=a;$('s2').checked=b})};
  let out=null,to=null;const upd=()=>{if(!$('sg'))return;$('sg').disabled=!out||!($('s1').checked||$('s2').checked);{const c=to&&to.cur();$('sg').textContent=!out?'准备中…':c?'存到「'+(c.name.length>12?c.name.slice(0,11)+'…':c.name)+'」':PHONE?'储存 / 分享':'下载'}if($('st'))$('st').disabled=$('sg').disabled};
  to=window.Pins&&Pins.saver?Pins.saver($('sto'),{key:'mark',other:PHONE?'分享':'下载',onchange:upd}):null;
  let job=0;const make=all=>{const me=++job;out=null;upd();if($('svn'))$('svn').textContent=all?'存出来的都是 100%、全部显示；画面上不变。':'看到什么就存什么。可编辑版里原图纸和隐藏的标注都还在，打开后可以调回来。';
    const as=all?{hide:{},lock:lay.lock,op:{}}:cp(lay);Promise.all([build(false,as),build(true,as)]).then(r=>{if(me===job){out=r;upd()}},e=>{console.error(e);if(me===job&&$('sg'))$('sg').textContent='做不出来，请再试一次'})};
  $('dlg').querySelectorAll('[data-as]').forEach(b=>b.onclick=()=>{$('dlg').querySelectorAll('[data-as]').forEach(q=>q.setAttribute('aria-pressed',q===b));make(b.dataset.as==='all')});make(false);
  $('s1').onchange=$('s2').onchange=upd;$('sx').onclick=()=>$('dlg').hidden=true;
  const files=()=>{const base=($('sn').value.trim()||name).replace(/[\\/:*?"<>|]/g,'_'),F=[];if($('s1').checked)F.push(new File([out[0]],base+'.pdf',{type:'application/pdf'}));if($('s2').checked)F.push(new File([out[1]],base+'_edit.pdf',{type:'application/pdf'}));return F};
  if($('st'))$('st').onclick=async()=>{const F=files();try{const d=await Tray.putAndNext(F,'mark');$('st').textContent='✓ 已放进暂存区';$('st').disabled=true;const old=$('dlg').querySelector('.tray-go');if(old)old.remove();[...$('dlg').querySelectorAll('.r')].pop().after(d)}catch(e){tip(e.space?e.message:'放不进去')}};
  $('sg').onclick=async()=>{const dir=to&&to.cur();if(dir&&!await to.allow())return tip('浏览器没有给「'+dir.name+'」的写入权限，再按一次并选「允许」。',4000);window.stat?.('mark save',{to:dir?'folder':'usual',flat:$('s1').checked,editable:$('s2').checked,marks:objs.reduce((n,l)=>n+(l||[]).length,0)});const base=($('sn').value.trim()||name).replace(/[\\/:*?"<>|]/g,'_'),F=[];
    if($('s1').checked)F.push(new File([out[0]],base+'.pdf',{type:'application/pdf'}));if($('s2').checked)F.push(new File([out[1]],base+'_edit.pdf',{type:'application/pdf'}));
    let put=null;if(dir){const b=$('sg');b.disabled=true;b.textContent='正在存…';try{put=await to.save(F)}catch(e){upd();return tip(e.message,5000)}}
    const tr=window.Tray?Tray.saved(F,'mark'):Promise.resolve([]);
    // after saving: the files are also in the tray (最近储存), so offer 接着用 right away
    const done=async msg=>{const ids=await tr;if(!ids.length||!window.Tray){$('dlg').hidden=true;tip(msg);return}
      dlg(`<h2>${esc(msg)}</h2><p class="note">也放进了暂存区（最近储存），其他文件工具打开就看得到。</p><div id="nx"></div><div class="r"><button class="btn pri" id="sx">好</button></div>`);$('nx').append(Tray.nextEl(F,ids,'mark'));$('sx').onclick=()=>$('dlg').hidden=true};
    if(put)return done('已存到「'+dir.name+'」：'+put.join('、'));
    if(PHONE){let ok=false;try{ok=navigator.canShare&&navigator.canShare({files:F})}catch(_){}
      if(ok){navigator.share({files:F}).then(()=>done('已储存'),e=>{if(e.name!=='AbortError')links(F)});return}return links(F)}
    F.forEach((f,i)=>setTimeout(()=>{const a=document.createElement('a');a.href=URL.createObjectURL(f);a.download=f.name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),6e4)},i*400));done('已下载 '+F.length+' 个文件')};
}
function links(F){dlg('<h2>点文件来储存</h2>'+F.map(f=>`<p><a href="${URL.createObjectURL(f)}" target="_blank" download="${esc(f.name)}" style="color:var(--acc)">${esc(f.name)}</a></p>`).join('')+'<div class="r"><button class="btn" id="sx">关闭</button></div>');$('sx').onclick=()=>$('dlg').hidden=true}
$('save').onclick=saveDlg;
const take=async f=>{if(f)openDoc(await f.arrayBuffer(),f.name)};
$('file').onchange=e=>{take(e.target.files[0]);e.target.value=''};
if(window.Tray)Tray.mount('tray',{accept:/\.(pdf|jpe?g|png)\b|image\/(jpeg|png)|application\/pdf/i,onFiles:l=>take(l[0])});
const dz=$('drop');for(const t of ['dragover','dragleave','drop'])addEventListener(t,e=>{e.preventDefault();dz.classList.toggle('over',t==='dragover');if(t==='drop'&&$('app').hidden)take(e.dataTransfer.files[0])});
recent();

/* What the less obvious buttons are for: said the first time one is used, on holding it, and all together under ⓘ.
   Keys are element ids, or data-a of the option buttons. [name, text, quiet = says something of its own when used] */
const HELP={
  tot:['总长','开着，图上就多画一条总长。旁边的格子空着，会把分段自动加起来；先填总长，它就告诉你还剩多少，最后一段按 ✓ 就填好，填多或填少也会提醒。'],
  rulb:['尺','挡住笔，画到尺边就停，不会过线；手绘、荧光笔、橡皮都可以。一指移位，双指转角度、拉长缩短（鼠标拖圆点）；点角度换横竖。放手时会贴平旁边的线，0 会对齐转角。刻度是打印在纸上的 cm，大概值；磁铁 = 吸附，贴着尺边画成直线'],
  'm-ds':['线的样式','实线、虚线、点线、点划线',1],
  eye:['取色笔','先选好要换掉的颜色，再按它，从图上取一个颜色。确认以后才会取代，也可以改成新增',1],
  hiflat:['重叠不加深','同一个颜色重叠的地方深浅一样，不会越描越深。荧光笔和方框会跟碰到的同色合成一块；整格只补还没涂到的部分，再点还是能单独取消。关掉就是越描越深'],pown:['我画的线也算边','开：你自己画的线和圈也会挡住填色。关：只看图纸本身的线，像先把自己的图层藏起来再填'],swap:['取代图纸','图纸改版时用：从另一个 PDF 或照片挑一页，换掉这一页的底图，标注都留着'],
  ko:['透明字','字变成透明，从字里看到底下的图纸。再点一下，或选一个字色，就变回实心'],
  'sm-lasso':['圈选','像用笔圈重点那样圈一圈，圈到一半以上的都会选中；可以一起移动、放大缩小、换颜色、复制、删除。圈到不同种类时，可以点掉不要的（例如形状），下次会记得'],
  fgr:['手指选择','开（红色）：手指点一下选中标注、拖动移动画面，笔用现在的工具画。关：手指和笔一样，直接写、画、圈选；移动画面用两指',1],
  refb:['参照','开一个小窗看别的页，一边看一边改这一页。小窗里只能看，可以移动、改大小、缩小到旁边'],
  lay:['图层','把涂色、尺寸、手绘等分开管理：隐藏、锁定、调淡，或挑几个来删除、合并、移到别页'],
  full:['全屏看图','收起所有工具只看图，左右滑动翻页，点两下放大。里面还可以分屏比较两页'],
  fit:['缩放比例','100% 是整页刚好放下。变红色时点一下，就回到整页'],
  rs:['对调','参照的那页和正在编辑的这页互换',1],ri:['最小化','把参照窗缩成旁边的小图，点小图就恢复原来的样子'],rl:['同步','移动或放大一边，另一边跟到同一个位置。适合比较同一面墙的两张图',1],
  vc:['分屏比较','画面分成两半，各看一页。再点一次回到单页'],rd:['切换方向','分屏改成左右并排，或上下排列'],vf:['浏览器全屏','亮着：连网址栏也收起。暗着：只收起工具，Chrome 就不会跳出那条英文提示'],
  'f-auto':['整格','点一格，把线围起来的整格涂满；拉框可以一次涂很多格'],'f-pour':['填色','像油漆桶：你自己画的线和圈也算边，里面都填满'],
  thin:['薄板也分','自动分段时，靠得很近的线（例如 16mm 的薄板）也各算一段'],tot:['总长线','在分段尺寸外面多加一条线，自动写上总和'],split:['加断点','把选中的那一段分成两段，断点可以拖动'],
  level:['自动拉直','接近横或竖的线，自动变成全直，两头贴到图上的线'],'m-op':['不透明度','数字越小越淡，能透出下面的东西。没选物件时，调的是这支笔'],
  'm-ord':['层次','几个物件重叠时，决定谁在上面'],lock:['锁定','锁住以后不会被点到、移动或擦掉。再点一次「解锁」就放开；以后在它上面长按（电脑：右键），或到「图层 → 清单」点锁头，也能解开',1],send:['到别页','把这个标注移动或复制到另一页，看着缩略图选'],
  raw:['还原手绘','不要自动整理的形状，变回你原来画的样子',1],
  nice:['变图形','把手绘的换成整齐的形状；不喜欢再点「还原」',1],
  shut:['闭合','把折线的头和尾连起来，变成封闭的形状'],
  sq:['摆正','把差一点点的边变成横平竖直，角和角对齐，尖角放到正中间'],
  crop:['裁剪 / 去背','把图片裁成方形、圈选或多边形，或去掉背景。原图会留着，随时可以重裁或还原'],
  all:['这一色全部换','所有页里同样颜色的涂色，一次换成别的颜色'],ask:['先确认','拉框或圈选后先问过才擦；关掉就是放手直接擦'],'q-more':['更多选项','粗细、不透明度、层次、锁定、到别页等，都在这里']};
const helpOf=e=>{const b=e.target.closest&&e.target.closest('button');return b?{b,k:HELP[b.id]?b.id:HELP[b.dataset.a]?b.dataset.a:null}:{}};
{const A=$('app');let t=null,skip=false;const say=k=>tip(HELP[k][0]+'：'+HELP[k][1],5500);
  A.addEventListener('pointerdown',e=>{skip=false;clearTimeout(t);const {k}=helpOf(e);if(k)t=setTimeout(()=>{skip=true;say(k)},550)});
  for(const n of ['pointerup','pointercancel'])A.addEventListener(n,()=>clearTimeout(t),true);A.addEventListener('pointermove',e=>{if(Math.hypot(e.movementX,e.movementY)>6)clearTimeout(t)});
  A.addEventListener('contextmenu',e=>{if(helpOf(e).k)e.preventDefault()});
  A.addEventListener('click',e=>{if(skip){skip=false;e.stopPropagation();e.preventDefault()}},true); // held for the explanation, not pressed
  A.addEventListener('click',e=>{const {k}=helpOf(e);if(!k||HELP[k][2]||(k==='refb'&&!REF)||(k==='vc'&&!REF))return;const S=SET.seen=SET.seen||{};if(S[k])return;S[k]=(S[k]||0)+1;keep();say(k)})}
$('info').onclick=()=>helpAll();
// gesture settings, shown both under ⓘ and ⚙
const gestHtml=()=>{const wz=!mouse?'':`<label class="k" style="margin:10px 0 2px"><input type="checkbox" id="wz"${SET.whZoom?'':' checked'}><span>鼠标滚轮直接调大小<small>开：滚轮调笔刷、橡皮、文字的大小，${CT} + 滚轮缩放页面。关：两个对调</small></span></label>`;const sl=(id,v,a,b,t,n)=>`<label class="gt">${t} <b id="${id}v">${(v/1000).toFixed(2)} 秒</b><input type="range" id="${id}" min="${a}" max="${b}" step="20" value="${v}"><small>${n}</small></label>`;
  return wz+`<label class="k" style="margin:10px 0 2px"><input type="checkbox" id="tp"${SET.taps===false?'':' checked'}><span>两指点一下撤销，三指点一下重做</span></label>${sl('tm',SET.tapMs||500,200,900,'多快离开才算「点」','误触多就调短；常常点了没反应就调长')}${sl('cm',SET.coolMs??1000,0,2000,'撤销 / 重做后，多久内不缩放','方便接着再点；手指明显张开或拖动，还是会缩放')}
  <label class="k" style="margin:12px 0 2px"><input type="checkbox" id="hp"${SET.hold===false?'':' checked'}><span>画完停住，自动变成形状<small>直线、折线、圆、椭圆、方形、多边形、星星；认不出来就保留手绘</small></span></label>${sl('hm',SET.holdMs||600,300,1500,'停住多久才变','写字时常常误变就调长')}<button class="btn" id="gr" style="margin-top:6px">时间改回预设</button>`};
function gestBind(){
  if($('wz'))$('wz').onchange=e=>{SET.whZoom=!e.target.checked;keep();panel()};
  const row=()=>{$('tm').disabled=$('cm').disabled=!$('tp').checked;$('hm').disabled=!$('hp').checked},show=(id,v)=>{$(id).value=v;$(id+'v').textContent=(v/1000).toFixed(2)+' 秒'};row();
  $('tp').onchange=e=>{SET.taps=e.target.checked;keep();row()};$('hp').onchange=e=>{SET.hold=e.target.checked;keep();row()};
  $('tm').oninput=e=>{SET.tapMs=+e.target.value;show('tm',SET.tapMs);keep()};$('hm').oninput=e=>{SET.holdMs=+e.target.value;show('hm',SET.holdMs);keep()};
  $('cm').oninput=e=>{SET.coolMs=+e.target.value;show('cm',SET.coolMs);keep()};
  $('gr').onclick=()=>{SET.tapMs=500;SET.holdMs=600;SET.coolMs=1000;show('tm',500);show('hm',600);show('cm',1000);keep()}}
function helpAll(){
  dlg(`<h2>手势和按钮说明</h2><div class="hs"><div class="gs">${[['两指点一下','撤销'],['三指点一下','重做'],['手绘画完，停住不抬笔','变成直线、折线、圆、方形、多边形、星星；继续拖可改大小和角度'],['长按空白处','在那里贴上、加文字、插入图片'],['选中后：白点 / 蓝方块 / 蓝圈','改形状 / 整个放大缩小 / 转角度'],['双指张合 / 拖动','放大缩小、移动画面'],...(!mouse?[]:[[SET.whZoom?CT+' + 滚轮，或 [ ] 键':'滚轮，或 [ ] 键','调笔刷、橡皮、文字、选中的标注的大小；其他工具滚轮是缩放'],[SET.whZoom?'滚轮':CT+' + 滚轮','放大缩小页面']]),!mouse?['选中后按方框 ＋','一个一个加选，再点一下就拿掉']:['按住 '+CT+' 或 Shift 点','加选，再点一下就拿掉；按住再拖是拉框'],['长按特别的按钮','看它的说明'],['文字、板材、填色时，单指拖','移动画面'],...(SET.pen?[['食指按钮：开','手指点选和移动画面，笔用来画'],['食指按钮：关','手指和笔一样，直接写、画、圈选']]:[]),['全屏里点两下','放大，再点两下还原'],['长按自选的颜色','把它拿掉']].map(x=>`<span>${x[0]}</span><b>${x[1]}</b>`).join('')}</div><p class="note" style="margin:10px 0 0">刚才在图上用的是：<b>${{pen:'触控笔（防手掌有效）',touch:'手指（普通电容笔也会算成手指）',mouse:'鼠标'}[lastKind]||'还没画过'}</b></p>${gestHtml()}<div style="height:14px"></div><div class="hl">${Object.entries(HELP).map(([k,h])=>{const b=$(k),g=b&&b.querySelector('svg');return `<div><i>${g?g.outerHTML:k==='q-more'?'⋯':k==='m-op'?'◐':k==='rs'?'⇄':k==='ri'?'–':k==='fit'?'%':''}</i><p><b>${h[0]}</b>${h[1]}</p></div>`}).join('')}</div></div><div class="r"><button class="btn pri" id="sx">好</button></div>`);$('dlg').classList.add('wide');$('sx').onclick=()=>$('dlg').hidden=true;gestBind()}

/* GitHub Pages lets the browser keep a page for 10 minutes: look past that for a newer version and offer it */
const VER=+(((document.querySelector('script[src*="app.js"]')||{}).src||'').match(/v=(\d+)/)||[])[1]||0;$('ver').textContent='版本 '+VER;
let later2=0; // the version waved away
async function newer(){
  try{const t=await (await fetch(location.pathname,{cache:'no-store'})).text(),n=+(t.match(/app\.js\?v=(\d+)/)||[])[1]||0;if(n<=VER)return;
    if(n===later2)return;const b=$('upd'),y=$('updy');y.textContent='有新版 '+n+'，点这里更新';b.hidden=false;$('updx').onclick=()=>{later2=n;b.hidden=true};
    y.onclick=async()=>{y.textContent='更新中…';await store();keepOpen();try{await fetch(location.pathname,{cache:'reload'})}catch(_){}location.reload()}}catch(_){}
}
comeBack();newer();addEventListener('visibilitychange',()=>{if(!document.hidden)newer()});
