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
async function put(files,from,opt={}){
  files=[].concat(files).filter(Boolean);if(!files.length)return[];
  try{navigator.storage&&navigator.storage.persist&&navigator.storage.persist()}catch(_){}
  // room first: the browser gives each site a share of the disk; too big = save the file to the device instead
  const need=files.reduce((a,f)=>a+(f.size||0),0);
  if(need>800*1048576)throw spaceErr(need,null);
  try{if(navigator.storage&&navigator.storage.estimate){const e=await navigator.storage.estimate(),free=(e.quota||0)-(e.usage||0);if(e.quota&&need*1.15+20*1048576>free)throw spaceErr(need,free)}}catch(e){if(e.space)throw e}
  const ids=[],now=Date.now(),old=await list(),same=old.filter(r=>files.some(f=>f.name===r.name&&f.size===r.size));
  // the same file again (put in by hand, then saved, or saved twice) is kept once: the newest, by hand if either was
  if(opt.auto&&same.some(r=>!r.auto))return same.map(r=>r.id);
  try{await tx('readwrite',s=>{for(const r of same)s.delete(r.id);files.forEach((f,i)=>{const id=now.toString(36)+Math.random().toString(36).slice(2,7);ids.push(id);s.put({id,name:f.name||'file',type:f.type||'',size:f.size,blob:f,from:from||here(),t:now+i,auto:!!opt.auto})})})}
  catch(e){if(e&&(e.name==='QuotaExceededError'||/quota/i.test(e.message||'')))throw spaceErr(need,null);throw e}
  // 最近储存 copies (auto) are pruned: the newest 12, 300 MB in all; what was put in by hand stays until removed
  const all=await list(),autos=all.filter(r=>r.auto),drop=[];let tot=0;autos.forEach((r,i)=>{tot+=r.size||0;if(i>=12||tot>300*1048576)drop.push(r.id)});
  for(const r of all.filter(r=>!r.auto).slice(MAX))drop.push(r.id);
  if(drop.length)await tx('readwrite',s=>{for(const id of drop)s.delete(id)});
  changed();return ids;
}
function spaceErr(need,free){const e=Error(`暂存区放不下（${fmt(need)}${free!=null?`，这台设备给网页的空间只剩 ${fmt(Math.max(0,free))}`:''}）。请先「储存 / 下载」到设备，再到其他工具打开`);e.space=true;return e}
// a saved / downloaded result is kept as 最近储存 without asking (never blocks the save; big files are skipped)
const saved=(files,from)=>{files=[].concat(files).filter(f=>f&&f.size<100*1048576);return files.length?put(files,from,{auto:true}).catch(()=>[]):Promise.resolve([])};
// a row of 接着用 links for files already in the tray
const nextEl=(fs,ids,from)=>{style();const d=document.createElement('div');d.className='tray-go';d.innerHTML=nextHTML(fs,ids,from);return d};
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
.tray button.x{border:0;background:none;color:light-dark(#b3261e,#ef7a6d);padding:4px 6px;display:inline-grid;place-items:center}
.tray .ft{display:flex;gap:8px;justify-content:space-between;align-items:center;margin-top:6px;color:var(--mut,#777);font-size:12px}
.tray-go{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:8px;font-size:13px;color:var(--mut,#777);flex-basis:100%}
.tray-go a{color:var(--acc,#c8371e);border:1px solid var(--acc,#c8371e);border-radius:999px;padding:4px 12px;text-decoration:none;font-weight:600}
.tray-go .err{color:#c0392b}
.tray-put{font:inherit;font-size:14px;color:inherit;background:var(--bg,#eee);border:1px solid var(--line,#ccc);border-radius:999px;padding:7px 14px;cursor:pointer;white-space:nowrap}`;document.head.append(s)}

// accept: function(file record) → bool, or a regex tested on name + type
function mount(box,o={}){
  style();if(typeof box==='string')box=document.getElementById(box);if(!box)return;
  const ok=r=>!o.accept?true:typeof o.accept==='function'?o.accept(r):o.accept.test(r.name+' '+r.type);
  let openK='tray-open',isOpen=localStorage.getItem(openK)!=='0';
  const draw=async()=>{
    const all=await list();box.hidden=!all.length;if(!all.length){box.innerHTML='';return}
    const use=all.filter(ok);box.className='tray';
    box.innerHTML=`<div class="th"><b>📥 暂存区 · 最近储存</b><span>${all.length} 个 · ${fmt(all.reduce((a,r)=>a+(r.size||0),0))}${use.length<all.length?`，这里能用 ${use.length} 个`:''}</span><span>${isOpen?'▾':'▸'}</span></div>`+
      (isOpen?`<ul>${all.map(r=>`<li class="${ok(r)?'':'no'}" data-id="${r.id}"><span class="n">${esc(r.name)}<span class="m">${r.auto?'已储存 · ':''}${fmt(r.size)} · ${TOOLS[r.from]?'来自'+TOOLS[r.from]+' · ':''}${ago(r.t)}</span></span>${ok(r)?`<button type="button" class="u" data-a="use">用</button>`:''}<button type="button" class="x" data-a="del" aria-label="从暂存区拿掉" title="从暂存区拿掉"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="display:block"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/></svg></button></li>`).join('')}</ul>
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
  subs.add(draw);draw();
  // opened from another tool's 接着用 link: hand its files straight to this page (after the page restored its own state)
  const want=new URLSearchParams(location.search).get('tray');
  if(want&&!autoDone){autoDone=true;(async()=>{try{await(window.trayReady||Promise.resolve())}catch(_){}
    const ids=want.split(','),all=await list(),fs=ids.map(id=>all.find(r=>r.id===id)).filter(r=>r&&ok(r));
    const u=new URL(location.href);u.searchParams.delete('tray');history.replaceState(history.state,'',u.pathname+u.search+u.hash);
    if(fs.length&&o.onFiles)o.onFiles((o.multiple?fs:fs.slice(0,1)).map(fileOf))})()}
  return{refresh:draw};
}
let autoDone=false;
// where a file can go next: path, name, the kinds it takes
const NEXT={merge:['/doc/pdf/merge/','合并',/pdf|image/],compress:['/doc/compress/','压缩',/pdf|image|video/],fill:['/doc/pdf/fill/','填表',/pdf/],mark:['/doc/pdf/mark/','标注',/pdf|image\/(jpeg|png)/],scan:['/doc/scan/','扫描',/image|pdf/],idcopy:['/doc/idcopy/','证件',/image|pdf/]};
function nextHTML(fs,ids,from){const me=from||here(),ks=fs.map(kind),links=Object.entries(NEXT).filter(([k,[, ,re]])=>k!==me&&ks.some(t=>re.test(t)));
  return links.length?`<span>接着用：</span>${links.map(([k,[path,name,re]])=>`<a href="${path}?tray=${ids.filter((id,i)=>re.test(ks[i])).join(',')}">${name}</a>`).join('')}`:'<span>其他文件工具打开就看得到</span>'}
// put in, then a row of 接着用 links under it (for pages that have their own button)
async function putAndNext(fs,from){style();const ids=await put(fs,from),d=document.createElement('div');d.className='tray-go';d.innerHTML=nextHTML(fs,ids,from);return d}
const kind=f=>(f.type||'')+' '+(/\.pdf$/i.test(f.name||'')?'pdf':'');
// a button that puts `get()`'s files (or the given ones) into the tray
function offer(box,files,from){
  style();if(typeof box==='string')box=document.getElementById(box);if(!box)return;
  let b=box.querySelector('.tray-put');if(!b){b=document.createElement('button');b.type='button';b.className='tray-put';box.append(b)}
  b.textContent='📥 放进暂存区';b.disabled=false;
  let go=box.querySelector('.tray-go');if(go)go.remove();
  b.onclick=async()=>{const fs=typeof files==='function'?await files():files;if(!fs||!fs.length)return;b.disabled=true;
    let go=box.querySelector('.tray-go');if(!go){go=document.createElement('div');go.className='tray-go';box.append(go)}
    try{const ids=await put(fs,from);b.textContent='✓ 已放进暂存区';
      // 接着用: straight to another tool with these files open
      go.innerHTML=nextHTML(fs,ids,from)}
    catch(e){b.disabled=false;b.textContent='📥 放进暂存区';go.innerHTML=`<span class="err">${esc(e.message||String(e))}</span>`}};
  return b;
}
window.Tray={put,putAndNext,saved,nextEl,list,del,clear,mount,offer,TOOLS};
})();
