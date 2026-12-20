/* Finding lines and closed areas in a drawing, for /doc/pdf/mark/.
   D = Detect.make(canvas, scale): works on a page painted at `scale` pixels per point; everything in and out is in points.
   D.region(x,y)            → label of the closed area there (0 = none, or open to the page edge)
   D.regionsIn(x0,y0,x1,y1) → labels of the closed areas lying (80%) inside a box
   D.rings(labels)          → outlines [[x,y]…] of the areas (outer ones and holes: fill with even-odd)
   D.lines(dir, at, lo, hi, minLen)   → positions of the lines crossing a scan ('h': scan along y=at, finds upright lines)
   D.linesBox(dir, x0,y0,x1,y1)       → the long lines inside a box
   D.along(a, b)            → 0–1 positions where the slanted path a–b crosses a line
   D.busy(x0,y0,x1,y1)      → how much is drawn or written in a box
   D.near(x,y,r)            → closest line point within r, or null */
'use strict';
const Detect=(()=>{
  // walk the cracks between inside and outside pixels, inside kept on the right
  function trace(m,w,h){
    const nx=new Map(),add=(a,b)=>{const o=nx.get(a);if(o)o.push(b);else nx.set(a,[b])},V=w+1,out=[];
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){if(!m[y*w+x])continue;const p=y*V+x;
      if(!m[(y-1)*w+x])add(p,p+1);if(!m[y*w+x+1])add(p+1,p+1+V);if(!m[(y+1)*w+x])add(p+1+V,p+V);if(!m[y*w+x-1])add(p+V,p)}
    while(nx.size){const s=nx.keys().next().value;let c=s;const r=[];
      do{const o=nx.get(c);if(!o)break;const n=o.pop();if(!o.length)nx.delete(c);r.push([c%V,(c/V)|0]);c=n}while(c!==s);
      out.push(r)}
    return out;
  }
  const areaOf=r=>{let a=0;for(let i=0;i<r.length;i++){const p=r[i],q=r[(i+1)%r.length];a+=p[0]*q[1]-q[0]*p[1]}return a/2};
  function simplify(r,tol){
    if(r.length<4)return r;
    let ia=0,ib=0,d=-1;for(let i=0;i<r.length;i++)if(r[i][0]+r[i][1]<r[ia][0]+r[ia][1])ia=i;
    for(let i=0;i<r.length;i++){const e=Math.hypot(r[i][0]-r[ia][0],r[i][1]-r[ia][1]);if(e>d){d=e;ib=i}}
    const rot=r.slice(ia).concat(r.slice(0,ia)),k=(ib-ia+r.length)%r.length;
    const dp=p=>{const keep=new Uint8Array(p.length);keep[0]=keep[p.length-1]=1;const st=[[0,p.length-1]];
      while(st.length){const [a,b]=st.pop(),A=p[a],B=p[b],L=Math.hypot(B[0]-A[0],B[1]-A[1])||1;let m=tol,j=0;
        for(let i=a+1;i<b;i++){const e=Math.abs((B[0]-A[0])*(p[i][1]-A[1])-(B[1]-A[1])*(p[i][0]-A[0]))/L;if(e>m){m=e;j=i}}
        if(j){keep[j]=1;st.push([a,j],[j,b])}}
      return p.filter((_,i)=>keep[i])};
    return dp(rot.slice(0,k+1)).slice(0,-1).concat(dp(rot.slice(k).concat([rot[0]])).slice(0,-1));
  }
  // outlines of what is painted on a canvas (S pixels per point, its corner at x0,y0)
  function outline(cv,S,x0,y0){
    const w=cv.width,h=cv.height,d=cv.getContext('2d').getImageData(0,0,w,h).data,m=new Uint8Array(w*h);
    for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++)if(d[(y*w+x)*4+3]>127)m[y*w+x]=1;
    return trace(m,w,h).map(r=>simplify(r,.9).map(([x,y])=>[x/S+x0,y/S+y0])).filter(r=>r.length>2&&Math.abs(areaOf(r))>1.5);
  }
function make(cv,S,grow=0){ // grow: lines thickened by so many points first, which closes small gaps
  const W=cv.width,H=cv.height,N=W*H,px=cv.getContext('2d',{willReadFrequently:true}).getImageData(0,0,W,H).data;
  const ink=new Uint8Array(N);
  for(let i=0,j=0;i<N;i++,j+=4){const r=px[j],g=px[j+1],b=px[j+2],mx=Math.max(r,g,b),mn=Math.min(r,g,b);
    // SketchUp's coloured axis lines are not part of the drawing
    if(mx-mn<45&&(r+g+b)<630)ink[i]=1}
  const gr=Math.round(grow*S);if(gr){const t=new Uint8Array(N); // a square brush, sideways then up and down
    for(let y=0;y<H;y++){let k=-1e9;for(let x=0;x<W;x++){if(ink[y*W+x])k=x;if(x-k<=gr)t[y*W+x]=1}k=1e9;for(let x=W-1;x>=0;x--){if(ink[y*W+x])k=x;if(k-x<=gr)t[y*W+x]=1}}
    for(let x=0;x<W;x++){let k=-1e9;for(let y=0;y<H;y++){if(t[y*W+x])k=y;if(y-k<=gr)ink[y*W+x]=1}k=1e9;for(let y=H-1;y>=0;y--){if(t[y*W+x])k=y;if(k-y<=gr)ink[y*W+x]=1}}}
  /* ---- areas ---- */
  let lab=null,info=null;
  function label(){
    if(lab)return;lab=new Int32Array(N);info=[null];const q=new Int32Array(N);let id=0;
    for(let s=0;s<N;s++){
      if(ink[s]||lab[s])continue;
      id++;let h=0,t=0,x0=W,y0=H,x1=0,y1=0;q[t++]=s;lab[s]=id;
      while(h<t){const p=q[h++],x=p%W,y=(p-x)/W;if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;
        if(x>0&&!ink[p-1]&&!lab[p-1]){lab[p-1]=id;q[t++]=p-1}
        if(x<W-1&&!ink[p+1]&&!lab[p+1]){lab[p+1]=id;q[t++]=p+1}
        if(y>0&&!ink[p-W]&&!lab[p-W]){lab[p-W]=id;q[t++]=p-W}
        if(y<H-1&&!ink[p+W]&&!lab[p+W]){lab[p+W]=id;q[t++]=p+W}}
      info.push({area:t,x0,y0,x1,y1,open:x0===0||y0===0||x1===W-1||y1===H-1});
    }
  }
  const MIN=S*S*3;
  function region(x,y){
    label();const cx=Math.round(x*S),cy=Math.round(y*S),R=Math.round(3*S)+gr;let best=0,bd=1e9;
    for(let dy=-R;dy<=R;dy++)for(let dx=-R;dx<=R;dx++){const X=cx+dx,Y=cy+dy,d=dx*dx+dy*dy;if(d>=bd||X<0||Y<0||X>=W||Y>=H)continue;
      const l=lab[Y*W+X];if(l&&info[l].area>=MIN){bd=d;best=l}}
    return best&&!info[best].open?best:0;
  }
  function regionsIn(x0,y0,x1,y1){
    label();const X0=x0*S,Y0=y0*S,X1=x1*S,Y1=y1*S,out=[]; // a finger's box is never exact: 80% inside is in
    for(let i=1;i<info.length;i++){const r=info[i];if(r.open||r.area<MIN)continue;const w=Math.min(X1,r.x1+1)-Math.max(X0,r.x0),h=Math.min(Y1,r.y1+1)-Math.max(Y0,r.y0);if(w>0&&h>0&&w*h>=.8*(r.x1-r.x0+1)*(r.y1-r.y0+1))out.push(i)}
    return out;
  }
  const box=l=>{const r=info[l];return {x0:r.x0/S,y0:r.y0/S,x1:(r.x1+1)/S,y1:(r.y1+1)/S,area:r.area/S/S}};
  function rings(labels){
    label();const set=new Set([].concat(labels)),G=Math.max(2,Math.round(.7*S))+gr;
    let x0=W,y0=H,x1=0,y1=0;for(const l of set){const r=info[l];x0=Math.min(x0,r.x0);y0=Math.min(y0,r.y0);x1=Math.max(x1,r.x1);y1=Math.max(y1,r.y1)}
    x0-=G+1;y0-=G+1;x1+=G+1;y1+=G+1;
    const w=x1-x0+1,h=y1-y0+1;let m=new Uint8Array(w*h);
    for(let y=Math.max(0,y0);y<=Math.min(H-1,y1);y++)for(let x=Math.max(0,x0);x<=Math.min(W-1,x1);x++)if(set.has(lab[y*W+x]))m[(y-y0)*w+x-x0]=1;
    // grow over the lines around it, so no white gap is left beside them
    for(let k=0;k<G;k++){const n=m.slice();for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){const p=y*w+x;if(!m[p]&&(m[p-1]||m[p+1]||m[p-w]||m[p+w]||(k<gr&&(m[p-w-1]||m[p-w+1]||m[p+w-1]||m[p+w+1]))))n[p]=1}m=n}
    return trace(m,w,h).map(r=>simplify(r,1.3).map(([x,y])=>[(x+x0)/S,(y+y0)/S])).filter(r=>r.length>2&&Math.abs(areaOf(r))>4);
  }
  /* ---- lines ---- */
  const at=(dir,u,v)=>dir==='h'?(u>=0&&v>=0&&u<W&&v<H&&ink[v*W+u]):(u>=0&&v>=0&&v<W&&u<H&&ink[u*W+v]); // u runs along the scan, v across it
  // length of the line through (u,v) going across the scan; small sideways steps allowed, slanted lines refused
  function run(dir,u,v){
    const go=s=>{let c=u,k=v,miss=0,last=v;for(;;){k+=s;if(at(dir,c,k)){miss=0;last=k}else if(at(dir,c-1,k)){c--;miss=0;last=k}else if(at(dir,c+1,k)){c++;miss=0;last=k}else if(++miss>2)break;
      if(Math.abs(c-u)>2+.1*Math.abs(k-v))break}return last};
    const a=go(-1),b=go(1);return {a,b,len:b-a};
  }
  function cluster(hits,gap){hits.sort((a,b)=>a.u-b.u);const out=[];for(const h of hits){const l=out[out.length-1];if(l&&h.u-l.hi<=gap){l.hi=h.u;l.a=Math.min(l.a,h.a);l.b=Math.max(l.b,h.b)}else out.push({lo:h.u,hi:h.u,a:h.a,b:h.b})}
    return out.map(l=>({p:((l.lo+l.hi)/2+.5)/S,lo:l.lo/S,hi:(l.hi+1)/S,a:l.a/S,b:l.b/S}))}
  function lines(dir,pos,lo,hi,minLen=14,gap=1.5){
    const hits=[],v=Math.round(pos*S);for(let u=Math.max(0,Math.round(lo*S));u<=hi*S;u++){if(!at(dir,u,v))continue;const r=run(dir,u,v);if(r.len>=minLen*S)hits.push({u,a:r.a,b:r.b})}
    return cluster(hits,gap*S);
  }
  function linesBox(dir,x0,y0,x1,y1,gap=1.5){
    const [ulo,uhi,vlo,vhi]=dir==='h'?[x0,x1,y0,y1]:[y0,y1,x0,x1],seen=new Map(),need=Math.max(12,(vhi-vlo)*.22)*S;
    for(let i=0;i<24;i++){const v=Math.round((vlo+(vhi-vlo)*(i+.5)/24)*S);
      for(let u=Math.max(0,Math.round(ulo*S));u<=uhi*S;u++){if(!at(dir,u,v))continue;const r=run(dir,u,v);
        const a=Math.max(r.a,vlo*S),b=Math.min(r.b,vhi*S);if(b-a<need)continue;const o=seen.get(u);if(o){o.a=Math.min(o.a,a);o.b=Math.max(o.b,b)}else seen.set(u,{u,a,b})}}
    return cluster([...seen.values()],gap*S);
  }
  function along(a,b){
    const L=Math.hypot(b[0]-a[0],b[1]-a[1])*S,n=Math.ceil(L),hits=[];
    for(let i=0;i<=n;i++){const x=Math.round((a[0]+(b[0]-a[0])*i/n)*S),y=Math.round((a[1]+(b[1]-a[1])*i/n)*S);
      if(x>0&&y>0&&x<W&&y<H&&(ink[y*W+x]||(ink[y*W+x-1]&&ink[(y-1)*W+x])))hits.push({u:i,a:0,b:0})}
    return cluster(hits,1.8*S).map(h=>h.p*S/L);
  }
  function near(x,y,r){
    const cx=Math.round(x*S),cy=Math.round(y*S),R=Math.round(r*S);let b=null,bd=R*R+1;
    for(let dy=-R;dy<=R;dy++)for(let dx=-R;dx<=R;dx++){const d=dx*dx+dy*dy,X=cx+dx,Y=cy+dy;if(d<bd&&X>=0&&Y>=0&&X<W&&Y<H&&ink[Y*W+X]){bd=d;b=[(X+.5)/S,(Y+.5)/S]}}
    return b;
  }
  // how busy a box is: ink edges counted along every row (writing scores high, single lines low)
  function busy(x0,y0,x1,y1){let n=0;const X0=Math.max(1,Math.round(x0*S)),X1=Math.min(W-1,x1*S),Y1=Math.min(H-1,y1*S);if(x0<0||y0<0||x1*S>W||y1*S>H)n=1e5;
    for(let y=Math.max(0,Math.round(y0*S));y<=Y1;y++)for(let x=X0,p=y*W+X0;x<=X1;x++,p++)if(ink[p]!==ink[p-1])n++;return n}
  return {busy,region,regionsIn,box,rings,lines,linesBox,along,near,size:[W/S,H/S]};
}
return {make,outline,simplify};
})();
