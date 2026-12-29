#!/bin/sh
set -eu
cd /home/vane
if [ "${VANE_MANUAL:-0}" = 1 ]; then
    if [ ! -e data/.iishko-initialized ]; then
        cp /lab/config.json data/config.json
        touch data/.iishko-initialized
    fi
    # Keep the pinned build intact in the volume before the first local change.
    python3 -B - <<'PY'
import hashlib
import json
import os
from pathlib import Path

backup = Path('data/.iishko-1.12.2')
backup.mkdir(mode=0o700, exist_ok=True)


def save(path, data, mode=0o600):
    temp = path.with_name(path.name + '.part')
    with temp.open('wb') as output:
        os.fchmod(output.fileno(), mode)
        output.write(data)
    temp.replace(path)


def customize(path, sha, transform, backup_name=None):
    path = Path(path)
    original = backup / (backup_name or path.name)
    current = path.read_bytes()
    raw = original.read_bytes() if original.exists() else current
    if hashlib.sha256(raw).hexdigest() != sha:
        raise RuntimeError('Unexpected Vane asset ' + path.name)
    if not original.exists():
        save(original, raw)
    target = transform(raw.decode()).encode()
    if current != target:
        save(path, target, 0o644)


def city(source):
    start = source.index('l=async e=>{if(navigator.geolocation){')
    end = source.index(',i=async()=>{l(async e=>{let a=await fetch("/api/weather"', start)
    return source[:start] + 'l=async e=>e({latitude:49.4444,longitude:32.0598,city:"Черкассы, Украина"})' + source[end:]


def wind(source):
    source = replace_once(source, 'current=weather_code,temperature_2m,',
                          'current=weather_code,temperature_2m,apparent_temperature,')
    source = replace_once(source, 'temperature:d.current.temperature_2m,',
                          'temperature:d.current.temperature_2m,feelsLike:d.current.apparent_temperature,weatherCode:d.current.weather_code,')
    before = '"Metric"===b.measureUnit?"":"&wind_speed_unit=mph"'
    if source.count(before) != 1:
        raise RuntimeError('Unexpected weather units')
    return source.replace(before, '"Metric"===b.measureUnit?"&wind_speed_unit=ms":"&wind_speed_unit=mph"')


def replace_once(source, old, new):
    if source.count(old) != 1:
        raise RuntimeError('Unexpected Vane code: ' + old[:48])
    return source.replace(old, new, 1)


def home_cards(source):
    source = replace_once(source, 'condition:r.condition,location:e.city',
                          '''feelsLike:r.feelsLike,condition:({
        0:"Ясно",1:"Преимущественно ясно",2:"Переменная облачность",3:"Облачно",
        45:"Туман",48:"Туман с инеем",51:"Слабая морось",53:"Морось",55:"Сильная морось",
        56:"Ледяная морось",57:"Сильная ледяная морось",61:"Небольшой дождь",63:"Дождь",
        65:"Сильный дождь",66:"Ледяной дождь",67:"Сильный ледяной дождь",
        71:"Небольшой снег",73:"Снег",75:"Сильный снег",77:"Снежные зёрна",
        80:"Слабый ливень",81:"Ливень",82:"Сильный ливень",85:"Снегопад",86:"Сильный снегопад",
        87:"Сильный снегопад",95:"Гроза",96:"Гроза с градом",99:"Гроза с сильным градом"
    })[r.weatherCode]??"Нет данных",location:e.city''')
    source = replace_once(source, 'children:[e.temperature,"\\xb0",e.temperatureUnit]',
                          'children:[e.temperature.toLocaleString("ru-RU"),"°",e.temperatureUnit]')
    # A failed first request must not display the initial zero temperature.
    source = replace_once(source, 'windSpeedUnit:r.windSpeedUnit}),s(!1)})};',
                          'windSpeedUnit:r.windSpeedUnit}),s(!1)}).catch(()=>s(!1))};')
    source = replace_once(source, 'px-3 py-2 gap-3",children:a?',
                          '''px-3 py-2 gap-3",children:!a&&!e.location?
                          (0,r.jsx)("span",{className:"text-xs",children:"Погода недоступна"}):a?''')
    # Discovery can return an empty feed while the search service starts.
    start = source.index('fetch("/api/discover?mode=preview")')
    end = source.index('},[]),', start)
    source = source[:start] + '''const controller=new AbortController();
        let retry;
        async function loadNews(first){
            try{
                const response=await fetch("/api/discover?mode=preview",{signal:controller.signal});
                if(!response.ok)throw Error();
                const {blogs}=await response.json();
                const items=blogs.filter(item=>item.thumbnail&&item.url&&item.title);
                if(!items.length)throw Error();
                t(items[Math.floor(Math.random()*items.length)]);
                i(false);
                s(false);
            }catch{
                if(controller.signal.aborted)return;
                i(true);
                s(false);
                if(first)retry=setTimeout(()=>loadNews(false),5000);
            }
        }
        loadNews(true);
        return ()=>{controller.abort();clearTimeout(retry)}
    ''' + source[end:]
    source = replace_once(source, 'className:"w-full text-xs text-red-400",children:"Could not load news."',
                          'className:"flex items-center px-3 text-xs",children:"News unavailable"')
    # The two cards share a minimum height and can grow with larger fonts.
    for padding in ('px-3 py-2 gap-3', 'p-0 overflow-hidden'):
        source = replace_once(source, 'h-24 min-h-[96px] max-h-[96px] ' + padding + '",children:',
                              padding + '",style:{minHeight:116,height:"100%"},children:')
    start = source.index('(0,r.jsxs)("div",{className:"flex flex-col justify-between flex-1 h-full py-2"', source.index('/weather-ico/'))
    end = source.index('},eJ=()=>', start)
    source = source[:start] + '''(0,r.jsxs)("div",{
        style:{display:"grid",flex:1,minWidth:0,gap:3},
        children:[
            (0,r.jsx)("span",{className:"text-sm font-semibold text-black dark:text-white",
                title:e.location,style:{overflow:"hidden",whiteSpace:"nowrap",textOverflow:"ellipsis"},
                children:e.location}),
            (0,r.jsx)("span",{className:"text-xs text-black/70 dark:text-white/70",
                title:e.condition,style:{overflow:"hidden",whiteSpace:"nowrap",textOverflow:"ellipsis"},
                children:e.condition}),
            Number.isFinite(e.feelsLike)&&(0,r.jsxs)("span",{className:"text-xs text-black/70 dark:text-white/70",
                children:["Ощущается как ",e.feelsLike.toLocaleString("ru-RU"),"°",e.temperatureUnit]}),
            (0,r.jsxs)("div",{className:"flex items-center justify-between border-t border-light-200 dark:border-dark-200 text-xs text-black/70 dark:text-white/70 font-medium",
                style:{paddingTop:6,whiteSpace:"nowrap",gap:6,flexWrap:"wrap",rowGap:0},
                children:[
                    (0,r.jsxs)("span",{children:["Влажность ",e.humidity,"%"]}),
                    (0,r.jsxs)("span",{className:"flex items-center",
                        title:"Скорость ветра",children:[(0,r.jsx)(ed.A,{className:"w-3 h-3 mr-1"}),
                        e.windSpeed.toLocaleString("ru-RU",{maximumFractionDigits:1}),e.windSpeedUnit==="mph"?" миль/ч":" м/с"]})
                ]})
        ]})]})})''' + source[end:]
    source = replace_once(source, 'href:`/?q=Summary: ${e.url}`',
                          'title:e.title,href:"/?q="+encodeURIComponent("Summary: "+e.url)')
    source = replace_once(source, 'className:"flex flex-col justify-center flex-1 px-3 py-2",children:[(0,r.jsx)("div",{className:"font-semibold text-xs',
                          'style:{minWidth:0,overflowWrap:"anywhere"},className:"flex flex-col justify-center flex-1 px-3 py-2",children:[(0,r.jsx)("div",{className:"font-semibold text-xs')
    for widget in ('eG', 'eJ'):
        anchor = 'className:"flex-1 w-full",children:(0,r.jsx)(' + widget + ','
        source = replace_once(source, anchor, 'style:{minWidth:0},' + anchor)
    return source


def media_cards(source):
    # Keep the grid and lightbox in the same order. Only offer decodable previews.
    start = source.index('let Y=({query:e,chatHistory:t,messageId:a})')
    end = source.index('var X=a(36885)', start)
    block = source[start:end]
    helpers = '''
    function previewWorks(item){
        return new Promise(resolve=>{
            const img=new Image();
            const timer=setTimeout(()=>{img.removeAttribute("src");resolve(false)},6000);
            img.onload=img.onerror=()=>{
                clearTimeout(timer);
                resolve(img.naturalWidth>1 && img.naturalHeight>1);
            };
            img.referrerPolicy="no-referrer";
            img.src=item.img_src;
        });
    }
    async function usableMedia(response,kind){
        try{
            const items=(await response.json())[kind].filter(item=>
                /^https?:\\/\\//i.test(item.img_src)&&/^https?:\\/\\//i.test(item.url)&&
                (kind==="images"||/^https:\\/\\//i.test(item.iframe_src)));
            const valid=await Promise.all(items.map(previewWorks));
            return items.filter((_,index)=>valid[index]);
        }catch{return []}
    }
    function mediaSource(slide){
        return slide&&(0,r.jsx)("a",{href:slide.url,target:"_blank",rel:"noopener noreferrer",
            style:{position:"absolute",bottom:12,left:"50%",transform:"translateX(-50%)",
                color:"white",background:"#171b22",borderRadius:12,padding:"8px 14px",zIndex:5,pointerEvents:"auto"},
            children:slide.iframe_src?"Открыть на YouTube ↗":"Открыть источник ↗"});
    }
    '''
    for kind in ('images', 'videos'):
        block = replace_once(block, '),i=(await s.json()).' + kind + '??[]',
                             ').catch(()=>null),i=await usableMedia(s,"' + kind + '")')
    block = block.replace('src:e.img_src', 'src:e.img_src,url:e.url')
    block = block.replace('url:e.url,alt:e.title', 'referrerPolicy:"no-referrer",alt:e.title')
    block = replace_once(block, '[x,h]=(0,c.useState)([]);',
                         '[x,h]=(0,c.useState)([]),[m,g]=(0,c.useState)(0);')
    block = block.replace('o(!0),h([x[t],...x.slice(0,t),...x.slice(t+1)])', 'g(t),o(!0)')
    block = block.replace('onClick:()=>o(!0)', 'onClick:()=>{g(3);o(!0)}')
    block = block.replace('!i&&null===s&&', '!i&&!s?.length&&')
    block = block.replace('children:"Search images"', 'children:s?"Повторить поиск картинок":"Search images"')
    block = block.replace('children:"Search videos"', 'children:s?"Повторить поиск видео":"Search videos"')
    block = replace_once(block, 'slides:x})', '''slides:x,index:m,on:{view:({index})=>g(index)},
        render:{controls:()=>mediaSource(x[m]),iconError:()=>(0,r.jsx)("span",{children:"Изображение недоступно"})}})''')
    block = replace_once(block, 'render:{slide:', 'render:{controls:()=>mediaSource(x[m]),slide:')
    return source[:start] + helpers + block + source[end:]


def home_links(source):
    link = 'p.map((e,t)=>(0,s.jsxs)(o(),{href:e.href,'
    if source.count(link) != 2:
        raise RuntimeError('Unexpected desktop/mobile navigation')
    return source.replace(link, link.replace('o(),', 'e.href==="/"?"a":o(),'))


def stop_buttons(source):
    source = replace_once(source, 'C=()=>{let{loading:e,sendMessage:t}',
                          'C=()=>{let{loading:e,sendMessage:t,stopSearch}')
    button = '(0,r.jsx)("button",{disabled:0===l.trim().length||e,'
    if source.count(button) != 2:
        raise RuntimeError('Unexpected follow-up controls')
    return source.replace(button, '''e?(0,r.jsx)("button",{type:"button",title:"Стоп",
        "aria-label":"Стоп",onClick:stopSearch,
        className:"bg-[#24A0ED] text-white rounded-full p-2 hover:bg-opacity-85",
        children:(0,r.jsx)("span",{style:{display:"block",width:13,height:13,
            margin:2,borderRadius:2,background:"currentColor"}})}):''' + button)


def stop_client(source):
    source = replace_once(source, 'value:{messages:S,sections:Y,', '''value:{
        stopSearch:async()=>{
            const msg=S.at(-1);
            if(!msg || msg.status!=="answering")return;
            try {
                for(let attempt=0;attempt<12;attempt++){
                    const res=await fetch("/api/chat",{method:"POST",
                        headers:{"Content-Type":"application/json","x-nexora-stop":"1"},
                        body:JSON.stringify({chatId:l,messageId:msg.messageId})});
                    if(res.ok)return;
                    if(res.status!==404)break;
                    await new Promise(resolve=>setTimeout(resolve,150));
                }
            }catch{}
            if(W.current.at(-1)?.status==="answering")i.o.error("Не удалось остановить запрос. Повторите попытку.");
        },messages:S,sections:Y,''')
    return replace_once(source,'let s=W.current[W.current.length-1];(0,c.o1)',
        'if(r?.responseBlocks.some(x=>x.id.startsWith("stopped-")))return;let s=W.current[W.current.length-1];(0,c.o1)')


def stop_server(source):
    # Keep reconnect working. Only an explicit Stop cancels a turn.
    source = replace_once(source,'u=async a=>{try{var b;', '''u=async a=>{try{
        if(a.headers.get("x-nexora-stop")==="1"){
            const {chatId,messageId}=await a.json();
            const stop=nexoraJobs.get(JSON.stringify([chatId,messageId]));
            if(!stop)return Response.json({stopped:false},{status:404});
            await stop();
            return Response.json({stopped:true});
        }
        var b;''')
    source = replace_once(source,'try { return await this.runSearch(a,b); }', '''
        const key=JSON.stringify([b.chatId,b.messageId]);
        const controller=new AbortController(), signal=controller.signal;
        let finish;
        const stop=()=>finish??=(async()=>{
            controller.abort();
            a.emitBlock({id:"stopped-"+crypto.randomUUID(),type:"text",data:"Остановлено пользователем."});
            await i.A.update(j.messages).set({status:"completed",responseBlocks:a.getAllBlocks()})
                .where(k.Uo(k.eq(j.messages.backendId,a.id),k.eq(j.messages.status,"answering"))).execute();
            a.emit("end",{});
        })();
        try {
            return await nexoraScope.run(signal,()=>this.runSearch(a,b,signal,()=>nexoraJobs.set(key,stop)));
        }''')
    source = replace_once(source,'''catch (err) {
            const status''', '''catch (err) {
            if(signal.aborted)return finish;
            const status''')
    source = replace_once(source,'}async runSearch(a,b){','''finally {
            if(nexoraJobs.get(key)===stop)nexoraJobs.delete(key);
        }
    }async runSearch(a,b,signal,register){''')
    for anchor in ['let d=await (0,e.L)({chatHistory:b.chatHistory',
                   'a.emit("data",{type:"researchComplete"})', 'if(u){let c=a.getBlock(u)',
                   'a.emit("end",{}),await i.A.update(j.messages)']:
        if anchor.startswith('let d='):
            prefix='register();'
        elif anchor.startswith('if(u)'):
            prefix='if(signal.aborted)return;else '
        else:
            prefix='signal.throwIfAborted();'
        source=replace_once(source,anchor,prefix+anchor)
    # Scope the abort signal to fetch calls made by this agent, including retries.
    return '''const nexoraJobs=new Map();
const nexoraScope=new (require("node:async_hooks").AsyncLocalStorage)();
const nexoraFetch=globalThis.fetch;
globalThis.fetch=function(input,init){
    const signal=nexoraScope.getStore();
    if(!signal)return nexoraFetch.call(this,input,init);
    if(signal.aborted)return Promise.reject(signal.reason);
    const other=init?.signal??input?.signal;
    return nexoraFetch.call(this,input,{...init,signal:other?AbortSignal.any([other,signal]):signal});
};
''' + source


customize('public/_next/static/chunks/app/layout-dae1640c324f0337.js',
          '2f72aca5789831714010cf2f7f7c972c08f665778bf3a98aaf8f9eefd44e597d', home_links)

customize('public/_next/static/chunks/2415-6f80633347836171.js',
          '89a0d7aab07b668e19d6b281a0d6d8cf5bf1144d1bf60b73111f085b806d79e8', lambda source: stop_buttons(media_cards(home_cards(city(source)))))
customize('.next/server/app/api/weather/route.js',
          'eeb69f022300da141fa71bb0f08a1879dde5640e9b8f7dcac86f320e457c6430', wind)

def split_pages(source):
    # In Vane 1.12.2 a sentence longer than the whole chunk leaves both
    # cursors equal. Bisect just that sentence at a Unicode code point.
    anchor = 'e+=f[a],a++;let g=Math.max(0,i-1)'
    if source.count(anchor) != 1:
        raise RuntimeError('Unexpected Vane text splitter')
    return source.replace(anchor, '''e+=f[a],a++;
        if(a===i){
            const chars=Array.from(d[i]), mid=Math.floor(chars.length/2);
            if(!mid)throw Error("Invalid token budget");
            const left=chars.slice(0,mid).join(""), right=chars.slice(mid).join("");
            d.splice(i,1,left,right);
            f.splice(i,1,count(left),count(right));
            continue;
        }
        let g=Math.max(0,i-1)''').replace(
            'let f=d.map(g),h=[],i=0;', 'const count=g;let f=d.map(g),h=[],i=0;')


MINILM = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2'
RETIRED = 'Xenova/all-MiniLM-L6-v2'





def transformers(source):
    source = replace_once(source, '{name:"all-MiniLM-L6-v2",key:"' + RETIRED + '"}',
                          '{name:"MiniLM L12 Q8",key:"' + MINILM + '"}')
    # The registry constructs a provider for each request. Share just the local
    # Q8 pipeline across requests and both server bundles in this Node process.
    source = replace_once(source, 'return await a("feature-extraction",this.config.model,{dtype:"fp32"})', '''
        const model=this.config.model;
        if(model!=="%s")return a("feature-extraction",model,{dtype:"fp32"});
        const slot=Symbol.for("iishko.vane.minilm-l12-q8");
        return globalThis[slot]??=a("feature-extraction",model,{dtype:"q8"})
            .catch(error=>{delete globalThis[slot];throw error})''' % MINILM)
    # Already open tabs may still send the original local key. Never load L6.
    anchor = 'async loadEmbeddingModel(a){if(!(await this.getModelList()).embedding.find(b=>b.key===a))'
    start = source.index('Transformers Provider does not support chat models.')
    end = source.index('key:"transformers",name:"Transformers"', start)
    part = replace_once(source[start:end], anchor, anchor.replace('{if(',
                        '{if(a==="' + RETIRED + '")a="' + MINILM + '";if('))
    return source[:start] + part + source[end:]


def embedding_choice(source):
    # Provider order depends on async responses. Keep an explicit valid choice
    # (including Ollama), but start new profiles and retired selections on Q8.
    return replace_once(source, 'let c=i.find(e=>e.id===d)??i.find(e=>e.embeddingModels.length>0);','''
        const localKey="%s";
        let c=i.find(p=>p.id===d && p.embeddingModels.some(m=>m.key===l && m.key!=="error"));
        if(!c){
            c=i.find(p=>p.id==="local" && p.embeddingModels.some(m=>m.key===localKey));
            if(c)l=localKey;
            else c=i.find(p=>p.embeddingModels.length>0);
        }''' % MINILM)


def chat_streams(source):
    # The two original readers ignore an unexpected EOF and the 404 from
    # /api/reconnect after a server restart. Feed the existing error handler.
    reader = r'''readVaneStream=async(request,handle)=>{
        let pending="", reader;
        try{
            const response=await request;
            if(!response.ok||!response.body)throw Error();
            reader=response.body.getReader();
            const decoder=new TextDecoder();
            for(;;){
                const {value,done}=await reader.read();
                pending+=decoder.decode(value,{stream:!done});
                const lines=pending.split("\n");
                pending=done?"":lines.pop();
                for(const line of lines){
                    if(!line.trim())continue;
                    const event=JSON.parse(line);
                    handle(event);
                    if(event.type==="messageEnd"||event.type==="error")return;
                }
                if(done)break;
            }
        }catch{}finally{reader?.releaseLock()}
        handle({type:"error",data:"Vane прервал ответ. Обновите страницу. Если ответа нет, повторите вопрос."});
    },'''
    start = source.index('let t=await fetch(`/api/reconnect/')
    end = source.index('}finally{Z.current=!1}', start)
    request = source[start + len('let t=await '):source.index(';if(!t.body)', start)]
    source = source[:start] + 'try{await readVaneStream(' + request + ',ee(e))' + source[end:]
    start = source.index(',i=await fetch("/api/chat"')
    end = source.index('};return(0,a.jsx)(m.Provider', start)
    request = source[start + len(',i=await '):source.index(';if(!i.body)', start)]
    source = source[:start] + ';await readVaneStream(' + request + ',ee(s))' + source[end:]
    send = ',et=async(e,t,r=!1)=>{if(k||!e)return;'
    if source.count(send) != 1:
        raise RuntimeError('Unexpected Vane model selector')
    return source.replace(send, ',' + reader + send[1:] + '''
        if(["vane-token-harbor","router"].includes(L.providerId))
            i.o.error("В этом подключении нет embeddings. Выберите Settings → Models → Select Embedding Model → Transformers. Без этого смысловой отбор может не работать.");
    ''', 1)


def chat_errors(source):
    # The chat route launches the agent without awaiting it. On rejection the
    # HTTP stream used to stay open forever, with an orphaned 'answering' row.
    anchor = 'class m{async searchAsync(a,b){'
    if source.count(anchor) != 1:
        raise RuntimeError('Unexpected Vane chat agent')
    return source.replace(anchor, anchor + '''
        try { return await this.runSearch(a,b); }
        catch (err) {
            const status = Number.isInteger(err?.status) ? err.status : 0;
            const reason = ({
                400:"Проверьте Model key и поддержку инструментов и структурированных ответов.",
                401:"Проверьте авторизацию подключения.",
                402:"Проверьте баланс и тариф модели.",
                403:"Провайдер отказал в доступе. Проверьте тариф и доступ к модели.",
                404:"Проверьте Model key и адрес подключения.",
                413:"Слишком большой запрос. Попробуйте новый чат или меньше документов.",
                429:"Достигнут лимит запросов. Подождите или смените модель.",
                502:"Шлюз не получил корректный ответ. Проверьте доступность и совместимость модели.",
                503:"Маршрут временно недоступен. Повторите позже.",
                504:"Превышено время ожидания модели. Попробуйте позже."
            })[status] || "Не удалось завершить ответ. Проверьте подключение и совместимость модели с Vane.";
            const model = b.config.llm?.config?.model;
            const title = typeof model === 'string' ? model.slice(0,120) : 'Vane';
            const data = title + (status ? ' · HTTP ' + status : '') + '. ' + reason;
            try {
                await i.A.update(j.messages).set({status:"error",responseBlocks:a.getAllBlocks()})
                    .where(k.Uo(k.eq(j.messages.backendId,a.id),k.eq(j.messages.status,"answering"))).execute();
            } catch { /* Always notify a connected client even if storage failed. */ }
            try { a.emit("error",{data}); } catch { /* The tab was closed. */ }
        }
    }async runSearch(a,b){''')


customize('.next/server/chunks/641.js',
          '4140f31ea24351ffd1b02b1f70cc090d6507acaf60b5d4e3bafaf2944890f84e', split_pages)
customize('public/_next/static/chunks/1220-5cd2adbf287bf784.js',
          '24028fd3cee772aabfb5f836f8ced901a6a155c3c302b898401e3f863eef801d',
          lambda source: stop_client(embedding_choice(chat_streams(source))))
customize('.next/server/app/api/chat/route.js',
          'c8d69f5dab7f9ddf17379d86aa0d8706c19a59cea1b862c88b02143fa82aa404', lambda source: stop_server(chat_errors(source)), 'chat-route.js')
customize('.next/server/chunks/136.js',
          'e0e4d54cead921e33871a1311a3225e5591bca21f75e9e1bf690f1b1fa1b8d20', transformers)
customize('.next/server/chunks/68.js',
          '2bd63e7efb8fd6a2a34316bdf7ae299b95699243154b609223cc0fdfd766ec14', transformers)

# One-time migration only. Preserve subsequent user configuration, including deletions.
marker = backup / 'gateway-v1'
if not marker.exists():
    path = Path('data/config.json')
    raw = path.read_bytes()
    config = json.loads(raw)
    providers = config['modelProviders']
    route = next(p for p in providers if p['id'] == 'router')
    token = json.loads(Path('/lab/config.json').read_bytes())['modelProviders'][0]['config']['apiKey']
    base = 'http://host.docker.internal:19431'
    if route['config']['baseURL'] == 'http://router:4000/v1' and route['config']['apiKey'] == token:
        route['config']['baseURL'] = base + '/v1'
        route['hash'] = hashlib.sha256(json.dumps(route['config'], sort_keys=True, separators=(',', ':')).encode()).hexdigest()
    if not any(p['id'] == 'vane-token-harbor' for p in providers):
        cfg = {'apiKey': token, 'baseURL': base + '/harbor/v1'}
        models = ['deepseek-v4.1-flash:free', 'mimo-v2.6-flash:free']
        providers.append({'id': 'vane-token-harbor', 'name': 'Token Harbor', 'type': 'openai',
                          'chatModels': [{'key': name, 'name': name} for name in models],
                          'embeddingModels': [], 'config': cfg,
                          'hash': hashlib.sha256(json.dumps(cfg, separators=(',', ':')).encode()).hexdigest()})
    if not (backup / 'config.json').exists():
        save(backup / 'config.json', raw)
    save(path, json.dumps(config, ensure_ascii=False, indent=2).encode())
    marker.touch(mode=0o600)

# Remove only stale aliases in our own connections, once. Keep other providers,
# custom models and the original configuration for recovery.
marker = backup / 'minilm-l12-q8-v1'
if not marker.exists():
    path = Path('data/config.json')
    raw = path.read_bytes()
    config = json.loads(raw)
    changed = False
    for provider in config['modelProviders']:
        if provider['id'] not in ('local', 'router', 'vane-token-harbor'):
            continue
        keys = {RETIRED, RETIRED.split('/')[1]}
        if provider['id'] == 'local':
            keys.add(MINILM)  # now supplied by the built-in list
        models = provider.get('embeddingModels', [])
        kept = [m for m in models if m['key'] not in keys]
        if kept != models:
            provider['embeddingModels'] = kept
            changed = True
    if changed:
        if not (backup / 'before-minilm-l12.json').exists():
            save(backup / 'before-minilm-l12.json', raw)
        save(path, json.dumps(config, ensure_ascii=False, indent=2).encode())
    marker.touch(mode=0o600)
PY
else
    cp /lab/config.json data/config.json
fi
cat /lab/engines.yml > /etc/searxng/settings.yml
printf '\nserver:\n  secret_key: "%s"\n' "$(cat /proc/sys/kernel/random/uuid)" >> /etc/searxng/settings.yml
exec /home/vane/entrypoint.sh
