/* 暂存区: files handed from one /doc tool to another, kept on this device only (IndexedDB "doc-tray").
   Tray.put(file|[files], from)          → stores them (newest first)
   Tray.mount(box, {accept, onFiles, from}) → list in `box`: tap 用 to give the file(s) to the page
   Tray.offer(box, files, from)          → "放进暂存区" button for finished files
   Every page that mounts a list sees changes made in other tabs (BroadcastChannel). */
(function(){
'use strict';
const DB='doc-tray',ST='files',MAX=30;
const TOOLS={scan:'扫描',merge:'合并',compress:'压缩',fill:'填表',mark:'标注',idcopy:'证件'};
const here=()=>{const p=location.pathname;for(const k in TOOLS)if(p.includes('/'+k+'/'))return k;return''};
const open=()=>new Promise((ok,no)=>{const r=indexedDB.open(DB,1);r.onupgradeneeded=()=>r.result.createObjectStore(ST,{keyPath:'id'});r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
async function tx(mode,fn){const d=await open();return new Promise((ok,no)=>{const t=d.transaction(ST,mode),s=t.objectStore(ST);let out;const q=fn(s);if(q&&'onsuccess'in q)q.onsuccess=()=>out=q.result;t.oncomplete=()=>{d.close();ok(out)};t.onerror=()=>{d.close();no(t.error)}})}
const bc=('BroadcastChannel'in window)?new BroadcastChannel(DB):null;
const subs=new Set();const changed=()=>{for(const f of subs)f();try{bc&&bc.postMessage(1)}catch(_){}};
if(bc)bc.onmessage=()=>{for(const f of subs)f()};
const fmt=b=>b<1024?b+' B':b<1048576?(b/1024).toFixed(0)+' KB':(b/1048576).toFixed(b<10485760?1:0)+' MB';
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ago=t=>{const s=(Date.now()-t)/1000;return s<60?'刚刚':s<3600?Math.round(s/60)+' 分钟前':s<86400?Math.round(s/3600)+' 小时前':Math.round(s/86400)+' 天前'};

async function list(){try{const a=await tx('readonly',s=>s.getAll());return(a||[]).sort((x,y)=>y.t-x.t)}catch(_){return[]}}
async function put(files,from){
  files=[].concat(files).filter(Boolean);if(!files.length)return[];
  try{navigator.storage&&navigator.storage.persist&&navigator.storage.persist()}catch(_){}
  const ids=[],now=Date.now();
  await tx('readwrite',s=>{files.forEach((f,i)=>{const id=now.toString(36)+Math.random().toString(36).slice(2,7);ids.push(id);s.put({id,name:f.name||'file',type:f.type||'',size:f.size,blob:f,from:from||here(),t:now+i})})});
  const all=await list();if(all.length>MAX)await tx('readwrite',s=>{for(const o of all.slice(MAX))s.delete(o.id)});
  changed();return ids;
}
const del=async id=>{await tx('readwrite',s=>s.delete(id));changed()};
const clear=async()=>{await tx('readwrite',s=>s.clear());changed()};
const fileOf=o=>new File([o.blob],o.name,{type:o.type||o.blob.type});

let css=false;
function style(){if(css)return;css=true;const s=document.createElement('style');s.textContent=`
.tray{border:1px solid var(--line,#ccc);border-radius:12px;background:var(--pan,#fff);padding:8px 10px;margin:0 0 12px;font-size:14px;text-align:left}
.tray>.th{display:flex;align-items:center;gap:8px;cursor:pointer;user-select:none;color:var(--ink,inherit)}
.tray>.th b{flex:1;font-size:14px}.tray>.th span{color:var(--mut,#777);font-size:12px}
.tray ul{list-style:none;margin:6px 0 0;padding:0;display:grid;gap:4px}
.tray li{display:flex;align-items:center;gap:8px;padding:5px 0;border-top:1px solid var(--line,#ddd)}
.tray li .n{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tray li .m{display:block;color:var(--mut,#777);font-size:12px}
.tray li.no{opacity:.45}
.tray button{font:inherit;font-size:13px;color:inherit;background:var(--bg,#eee);border:1px solid var(--line,#ccc);border-radius:999px;padding:4px 11px;cursor:pointer;white-space:nowrap}
.tray button.u{background:var(--acc,#c8371e);border-color:var(--acc,#c8371e);color:#fff;font-weight:600}
.tray button.x{border:0;background:none;color:var(--mut,#777);padding:4px 6px}
.tray .ft{display:flex;gap:8px;justify-content:space-between;align-items:center;margin-top:6px;color:var(--mut,#777);font-size:12px}
.tray-put{font:inherit;font-size:14px;color:inherit;background:var(--bg,#eee);border:1px solid var(--line,#ccc);border-radius:999px;padding:7px 14px;cursor:pointer;white-space:nowrap}`;document.head.append(s)}

// accept: function(file record) → bool, or a regex tested on name + type
function mount(box,o={}){
  style();if(typeof box==='string')box=document.getElementById(box);if(!box)return;
  const ok=r=>!o.accept?true:typeof o.accept==='function'?o.accept(r):o.accept.test(r.name+' '+r.type);
  let openK='tray-open',isOpen=localStorage.getItem(openK)!=='0';
  const draw=async()=>{
    const all=await list();box.hidden=!all.length;if(!all.length){box.innerHTML='';return}
    const use=all.filter(ok);box.className='tray';
    box.innerHTML=`<div class="th"><b>📥 暂存区</b><span>${all.length} 个${use.length<all.length?`，这里能用 ${use.length} 个`:''}</span><span>${isOpen?'▾':'▸'}</span></div>`+
      (isOpen?`<ul>${all.map(r=>`<li class="${ok(r)?'':'no'}" data-id="${r.id}"><span class="n">${esc(r.name)}<span class="m">${fmt(r.size)} · ${TOOLS[r.from]?'来自'+TOOLS[r.from]+' · ':''}${ago(r.t)}</span></span>${ok(r)?`<button type="button" class="u" data-a="use">用</button>`:''}<button type="button" class="x" data-a="del" aria-label="从暂存区拿掉">✕</button></li>`).join('')}</ul>
      <div class="ft"><span>只存在这台设备的浏览器里</span><span>${o.multiple&&use.length>1?'<button type="button" data-a="all">全部用</button> ':''}<button type="button" data-a="clr">清空</button></span></div>`:'');
  };
  box.onclick=async e=>{
    const b=e.target.closest('[data-a]');
    if(!b){if(e.target.closest('.th')){isOpen=!isOpen;localStorage.setItem(openK,isOpen?'1':'0');draw()}return}
    const all=await list(),li=b.closest('li'),r=li&&all.find(x=>x.id===li.dataset.id);
    if(b.dataset.a==='use'&&r){o.onFiles&&o.onFiles([fileOf(r)]);if(o.take)del(r.id)}
    else if(b.dataset.a==='all'){o.onFiles&&o.onFiles(all.filter(ok).reverse().map(fileOf))}
    else if(b.dataset.a==='del'&&r)del(r.id);
    else if(b.dataset.a==='clr'&&confirm('清空暂存区？（只是这里的副本，已经存到设备的文件不受影响）'))clear();
  };
  subs.add(draw);draw();return{refresh:draw};
}
// a button that puts `get()`'s files (or the given ones) into the tray
function offer(box,files,from){
  style();if(typeof box==='string')box=document.getElementById(box);if(!box)return;
  let b=box.querySelector('.tray-put');if(!b){b=document.createElement('button');b.type='button';b.className='tray-put';box.append(b)}
  b.textContent='📥 放进暂存区';b.disabled=false;
  b.onclick=async()=>{const fs=typeof files==='function'?await files():files;if(!fs||!fs.length)return;b.disabled=true;try{await put(fs,from);b.textContent='✓ 已放进暂存区，其他文件工具打开就看得到'}catch(e){b.disabled=false;b.textContent='放不进去：'+(e.message||e)}};
  return b;
}
window.Tray={put,list,del,clear,mount,offer,TOOLS};
})();
