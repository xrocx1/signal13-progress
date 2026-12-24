"use strict";
(() => {
  const labels = {merged:"В ветке",review:"На ревью",in_progress:"В работе",blocked:"Заблокировано"};
  const norm = s => String(s || "").trim().toLocaleLowerCase("ru").replace(/ё/g,"е");
  const cmp = (a,b) => a===b ? 0 : a<b ? -1 : 1;
  const localParts = s => { const p = new Intl.DateTimeFormat("en-GB",{year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23",timeZone:"Asia/Yekaterinburg"}).formatToParts(new Date(s));return Object.fromEntries(p.filter(x=>x.type!=="literal").map(x=>[x.type,x.value])); };
  const dateSort = s => { if(!s)return ""; if(/^\d{4}-\d{2}-\d{2}$/.test(s))return s; try{const p=localParts(s);return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;}catch{return "";} };
  const byRecent = (a,b) => cmp(dateSort(b.updatedAt),dateSort(a.updatedAt)) || cmp(a.id,b.id);
  const filtered = (items,q,c,s) => {
    const words = norm(q).split(/\s+/).filter(Boolean);
    return items.filter(m => (!c || m.category===c) && (!s || m.status===s) && words.every(w=>norm([m.id,m.title,m.summary,m.category,m.author,m.statusLabel].join(" ")).includes(w))).sort(byRecent);
  };
  const makeFeed = models => models.flatMap(m => (m.events?.length ? m.events : [{date:m.updatedAt,text:m.summary}]).map((event,i)=>({m,event,i}))).sort((a,b)=>cmp(dateSort(b.event.date),dateSort(a.event.date))||cmp(a.m.id,b.m.id)||a.i-b.i);
  const plural = (n,one,two,many) => n%10===1 && n%100!==11 ? one : n%10>=2 && n%10<=4 && !(n%100>=12 && n%100<=14) ? two : many;
  const isoDay = s => String(s||"").slice(0,10);
  const fmt = s => { if(!s)return "Без даты"; if(/^\d{4}-\d{2}-\d{2}$/.test(s)){const [y,m,d]=s.split('-');return `${d}.${m}.${y} · время неизвестно`;}try{const p=localParts(s);return `${p.day}.${p.month}.${p.year} ${p.hour}:${p.minute}:${p.second} (UTC+5)`;}catch{return "Без даты";} };
  const validImg = (m,src) => typeof src==="string" && src.startsWith("models/"+m.id+"/") && !/(?:^|\/)\.{1,2}(?:\/|$)|[\\%?#:]/.test(src) && /\.(?:webp|png|jpe?g|avif)$/i.test(src);
  const validLink = href => { try { const u=new URL(href); return u.protocol==="https:" && !u.username && !u.password; } catch {return false;}};
  if(typeof module!=="undefined" && module.exports) module.exports={filtered,makeFeed,plural,isoDay,byRecent,validImg,validLink,fmt,dateSort};
  if(typeof document==="undefined") return;
  const $=id=>document.getElementById(id);
  const node=(name,cls,value)=>{const el=document.createElement(name);if(cls)el.className=cls;if(value!==undefined)el.textContent=value;return el;};
  const link=(cls,text,href)=>{const a=node("a",cls,text);a.href=href;return a;};
  const btn=(cls,text,cb)=>{const b=node("button",cls,text);b.type="button";b.addEventListener("click",cb);return b;};
  const stamp=(status,label)=>node("span","tag "+(Object.hasOwn(labels,status)?status:""),label||labels[status]||"Статус не указан");
  const tdate=date=>{const el=node("time","date",fmt(date));if(date)el.dateTime=date;return el;};
  const ref = m=>"#model/"+encodeURIComponent(m.id);
  const catalog=window.SIGNAL13_CATALOG;
  const models=Array.isArray(catalog?.models)?catalog.models:[];
  let view="gallery",lastFocus=null,priorScroll=0,detailOpen=false;
  const total=n=>n+" "+plural(n,"модель","модели","моделей");
  const option=(select,val,text)=>{const opt=node("option","",text);opt.value=val;select.append(opt);};
  const imageUrl=src=>{
    const table=window.SIGNAL13_IMAGE_URLS;
    if(!table||!Object.hasOwn(table,src)) return "";
    const value=table[src];
    return typeof value==="string"&&value.startsWith("blob:") ? value : "";
  };
  const figs=m=>(m.images||[]).filter(im=>validImg(m,im.src)&&imageUrl(im.src));
  const img=(im,alt,first=false)=>{const el=node("img");el.alt=alt||im.caption||"Рендер модели";el.loading=first?"eager":"lazy";el.decoding="async";el.src=imageUrl(im.src);
    el.addEventListener("error",()=>{const p=node("span","fallback","Кадр недоступен");el.replaceWith(p);},{once:true});return el;};
  const keepback=e=>{lastFocus=e.currentTarget;priorScroll=window.scrollY;};
  const card=(m,i)=>{const a=link("card","",ref(m));a.addEventListener("click",keepback);a.setAttribute("aria-label","Открыть модель: "+m.title);
    const frame=node("div","frame"),photos=figs(m);if(photos.length)frame.append(img(photos[0],photos[0].caption,i<2));else frame.append(node("span","fallback","Кадры ещё не добавлены"));
    if(photos.length)frame.append(node("span","photo-index",photos.length+" "+plural(photos.length,"кадр","кадра","кадров")));
    const body=node("div","card-body"), meta=node("div","meta");meta.append(node("span","",m.category),tdate(m.updatedAt));const base=node("div","card-baseline");base.append(stamp(m.status,m.statusLabel),node("span","open-arrow","↗"));
    body.append(meta,node("h3","",m.title),node("p","",m.summary),base);a.append(frame,body);return a;};
  function spotlight(){const m=models.filter(x=>figs(x).length).sort(byRecent)[0];if(!m)return;
    const a=link("spot-card","",ref(m));a.addEventListener("click",keepback);a.setAttribute("aria-label","Рассмотреть: "+m.title);const visual=node("div","spot-photo");visual.append(img(figs(m)[0],figs(m)[0].caption,true));const body=node("div","spot-body");body.append(node("span","kicker","МОДЕЛЬ КРУПНЫМ ПЛАНОМ"),node("strong","",m.title),node("span","spot-cta","Рассмотреть ↗"));a.append(visual,body);$("spotlight").append(a);$("spotlight").hidden=false;}
  function renderEntries(){const sel=filtered(models,$("query").value,$("category").value,$("status").value),feed=makeFeed(sel),isFeed=view==="feed";
    $("results").textContent=isFeed?feed.length+" "+plural(feed.length,"запись","записи","записей")+" · "+total(sel.length):total(sel.length)+" из "+models.length;
    $("reset").hidden=!($("query").value||$("category").value||$("status").value);
    $("mode-gallery").setAttribute("aria-pressed",String(!isFeed));$("mode-feed").setAttribute("aria-pressed",String(isFeed));$("collection-title").textContent=isFeed?"Лента изменений":"Модели";
    const entries=$("entries");entries.replaceChildren();if(!sel.length){entries.className="";const zero=node("div","zero");zero.append(node("strong","",models.length?"Ничего не найдено":catalog?"В журнале ещё нет моделей":"Не удалось открыть журнал"),node("p","",models.length?"Попробуй другое название или сбрось фильтры.":catalog?"Первые карточки появятся после добавления записей.":"Закрой журнал и попробуй войти ещё раз."));entries.append(zero);return;}
    if(!isFeed){entries.className="grid";entries.append(...sel.map(card));return;}
    entries.className="feed";for(const {m,event} of feed){const a=link("feed-item","",ref(m));a.addEventListener("click",keepback);a.append(tdate(event.date));const holder=node("span","feed-image"),photos=figs(m);if(photos.length)holder.append(img(photos[0],""));const copy=node("div","feed-copy");copy.append(node("div","event-title",m.title),node("p","event-text",event.text));a.append(holder,copy,node("span","open-arrow","↗"));entries.append(a);}}
  function detail(m){const d=$("detail"); d.replaceChildren();const backline=node("div","backline");backline.append(link("back","← Ко всем моделям","#"),node("span","kicker","ДОСЬЕ / "+m.id));const title=node("h1","detail-title",m.title);title.id="model-title";title.tabIndex=-1;
    const info=node("div","detail-info");info.append(stamp(m.status,m.statusLabel),tdate(m.updatedAt));if(m.author)info.append(node("span","",m.author));const layout=node("div","layout"),gallery=node("div","gallery"),panel=node("figure","plate"),stage=node("div","stage"),cap=node("figcaption"),full=link("enlarge","Открыть оригинал ↗","#");full.target="_blank";full.rel="noopener noreferrer";panel.append(stage,cap,full);const photos=figs(m);let index=0;
    const thumbs=node("div","thumbs"),controls=node("div","photo-controls"),count=node("span","counter");
    const show=at=>{index=(at+photos.length)%photos.length;const pic=photos[index];stage.replaceChildren();stage.append(img(pic,pic.caption||m.title,true));const source=pic.kind==="unity-player"?"Кадр из Unity Player":pic.kind==="unity-editor"?"Кадр из Unity Editor":"Офлайн-рендер · не из Unity Player";stage.append(node("span","figure-label",source));cap.textContent=pic.caption||m.title;full.href=imageUrl(pic.src);count.textContent=(index+1)+" / "+photos.length;Array.from(thumbs.children).forEach((b,i)=>b.setAttribute("aria-pressed",String(i===index)));};
    if(photos.length){if(photos.length>1){controls.append(btn("action","← Назад",()=>show(index-1)),count,btn("action","Далее →",()=>show(index+1)));panel.append(controls);photos.forEach((p,i)=>{const b=btn("","",()=>show(i));b.setAttribute("aria-label","Ракурс "+(i+1)+": "+(p.caption||m.title));b.append(img(p,"Ракурс "+(i+1)));thumbs.append(b);});}show(0);}else{stage.append(node("span","fallback","Рендер пока не приложен"));cap.textContent="У этой записи ещё нет изображений.";full.hidden=true;}
    gallery.append(panel,thumbs);const h=node("aside","history");h.append(node("div","eyebrow","ХРОНОЛОГИЯ"),node("h3","","История модели"));const list=node("ol","timeline");for(const {event} of makeFeed([m])){const li=node("li");li.append(tdate(event.date),node("p","event-text",event.text));if(event.status)li.append(stamp(event.status));list.append(li);}h.append(list);const links=(m.links||[]).filter(x=>validLink(x.url));if(links.length){const ln=node("div","links");ln.append(node("span","kicker","МАТЕРИАЛЫ"));for(const l of links){const a=link("",l.label+" ↗",l.url);a.target="_blank";a.rel="noopener noreferrer";ln.append(a);}h.append(ln);}layout.append(gallery,h);d.append(backline,node("div","eyebrow",m.category),title,node("p","desc detail-lead",m.summary),info,layout);return title;}
  function route(){const hash=location.hash, match=/^#model\/([a-z0-9_-]+)$/i.exec(hash);if(!match){$("home").hidden=false;$("detail").hidden=true;document.title="Сигнал 13 · Журнал моделей";if(detailOpen){detailOpen=false;window.scrollTo(0,priorScroll);lastFocus?.focus?.({preventScroll:true});}return;}
    const m=models.find(x=>x.id===match[1]);$("home").hidden=true;$("detail").hidden=false;detailOpen=true;let target;
    if(m){target=detail(m);document.title=m.title+" · Сигнал 13";}else{const missing=node("h1","detail-title","Модель не найдена");missing.id="model-title";missing.tabIndex=-1;$("detail").replaceChildren(link("back","← Ко всем моделям","#"),missing,node("p","desc","Возможно, ссылка устарела. Остальные карточки доступны в каталоге."));target=missing;document.title="Модель не найдена · Сигнал 13";}
    window.scrollTo(0,0);target.focus({preventScroll:true});}
  $("updated").textContent=catalog?.updatedAt?fmt(catalog.updatedAt):"Нет записей";
  [...new Set(models.map(m=>m.category).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"ru")).forEach(c=>option($("category"),c,c));
  Object.entries(labels).filter(([s])=>models.some(m=>m.status===s)).forEach(([s,l])=>option($("status"),s,models.find(m=>m.status===s)?.statusLabel||l));
  $("mode-gallery").addEventListener("click",()=>{view="gallery";renderEntries();});$("mode-feed").addEventListener("click",()=>{view="feed";renderEntries();});
  $("query").addEventListener("input",renderEntries);["status","category"].forEach(id=>$(id).addEventListener("change",renderEntries));
  $("reset").addEventListener("click",()=>{["status","category","query"].forEach(id=>$(id).value="");renderEntries();$("query").focus();});
  window.addEventListener("hashchange",route);document.addEventListener("keydown",e=>{if(e.key==="Escape"&&detailOpen)location.hash="";});spotlight();renderEntries();route();
})();
