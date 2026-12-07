'use strict';

const { port } = require('./config.json');
const ORIGIN = 'http://localhost:' + port;
const READER_LOADER = '<script src="/__aht/reader.js" data-translate-injected="true" defer></script>';

const SNIPPET = `
<script data-translate-injected="true">
(function(){
    if(location.protocol !== 'file:') return;

    var rawPath = location.pathname;
    var lowerPath = rawPath.toLowerCase();
    var i = lowerPath.lastIndexOf('/help/');
    if(i === -1) return;
    var rel = rawPath.substring(i + 6).replace(/^\\/+/, '');

    var targetUrl = '${ORIGIN}/' + rel + location.search + location.hash;

    function tryRedirect() {
        var img = new Image();
        img.onload = function() {
            location.href = targetUrl;
        };
        img.onerror = function() {
            showHint();
        };
        img.src = '${ORIGIN}/__health';
    }

    function showHint() {
        var h = document.createElement('div');
        h.textContent = '翻译服务未运行 · 点击重试';
        h.style.cssText = 'position:fixed;bottom:24px;right:24px;z-index:2147483647;'
            + 'padding:8px 16px;background:rgba(0,0,0,0.72);color:#fff;border-radius:6px;'
            + 'font-size:13px;font-family:"Microsoft YaHei",sans-serif;cursor:pointer;'
            + 'opacity:0;transition:opacity 0.4s;';
        h.onclick = function() { h.remove(); tryRedirect(); };
        document.body.appendChild(h);
        requestAnimationFrame(function() { h.style.opacity = '1'; });
        setTimeout(function() {
            h.style.opacity = '0';
            setTimeout(function() { if(h.parentNode) h.remove(); }, 400);
        }, 8000);
    }

    if(document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', tryRedirect);
    } else {
        tryRedirect();
    }
})();
</script>
`;

// 翻译增强：标记导航为 translate=no，内容页提供阅读模式按钮
// URL 加 ?__reader=1 进入左右分栏阅读 + Edge 翻译模式
const HINT = `
<script data-translate-injected="true">
(function(){
    if(location.hostname!=='localhost'&&location.hostname!=='127.0.0.1')return;

    // === READER MODE: ?__reader=1 in URL ===
    if(new URLSearchParams(location.search).get('__reader')==='1'){
        // Keep browser translation enabled for the page. Only the original
        // English column below opts out of translation.
        document.documentElement.lang='en';
        document.documentElement.setAttribute('translate','yes');
        document.body.setAttribute('translate','yes');

        document.body.style.visibility='visible';
        // Hide everything, extract content
        var contentEl=document.getElementById('page_content')||
                       document.getElementById('ww_content_container');
        var content=contentEl?contentEl.innerHTML:'';
        if(!content||content.trim().length<50){
            document.body.innerHTML='<p style="color:#999;text-align:center;padding:60px">Content not available</p>';
            return;
        }
        // Remove injected scripts from content
        content=content.replace(/<script[^>]*data-translate-injected[^>]*>[\\s\\S]*?<\\/script>/g,'');

        // Minimalist header
        var title=contentEl?((contentEl.querySelector('h1,h2,h3')||{}).textContent||''):'';
        var headerHtml='<header translate="no" class="notranslate" style="height:44px;display:flex;align-items:center;justify-content:center;'
            +'background:#fafafa;border-bottom:1px solid #eee;flex-shrink:0">'
            +'<span id="_tr_title" style="font-size:13px;font-weight:500;color:#444;font-family:system-ui,-apple-system,sans-serif;letter-spacing:0.02em"></span>'
            +'</header>';

        // Minimalist footer
        var footerHtml='<footer translate="no" class="notranslate" style="height:32px;display:flex;align-items:center;justify-content:center;gap:16px;'
            +'background:#fafafa;border-top:1px solid #eee;flex-shrink:0;font-size:11px;'
            +'font-family:system-ui,-apple-system,sans-serif;color:#999">'
            +'<span style="display:flex;align-items:center;gap:4px"><span style="width:6px;height:6px;border-radius:50%;background:#b0b0b0;display:inline-block"></span> English</span>'
            +'<span style="color:#ddd">|</span>'
            +'<span style="display:flex;align-items:center;gap:4px"><span style="width:6px;height:6px;border-radius:50%;background:#c0504d;display:inline-block"></span> 中文翻译</span>'
            +'<span id="_tr_image_status" translate="no" class="notranslate" style="margin-left:12px" aria-live="polite">图片文字将用 OCR 识别并在线翻译</span>'
            +'</footer>';

        // contain 隔离布局与绘制；will-change 提升到 GPU 合成层
        var colStyle='width:50%;overflow-y:auto;padding:32px 36px;box-sizing:border-box;'+
            'contain:layout style paint;will-change:scroll-position;'+
            'font-family:"Georgia","Noto Serif",serif;font-size:15px;line-height:1.85;color:#333';

        document.body.innerHTML=''
            +'<div style="display:flex;flex-direction:column;height:100vh;background:#fff;margin:0">'
            +headerHtml
            +'<div id="_tr_dual" style="flex:1;display:flex;overflow:hidden">'
            +'<div id="_tr_left" translate="no" class="notranslate" style="'+colStyle+';border-right:1px solid #eee;background:#fdfdfd">'
            +'<div id="_tr_left_inner" translate="no" class="notranslate">'+content+'</div></div>'
            +'<div id="_tr_right" translate="yes" lang="en" style="'+colStyle+';background:#fff">'
            +'<div id="_tr_right_inner">'+content+'</div></div>'
            +'</div>'
            +footerHtml
            +'</div>';
        var left=document.getElementById('_tr_left'),right=document.getElementById('_tr_right');
        var leftInner=document.getElementById('_tr_left_inner'),rightInner=document.getElementById('_tr_right_inner');
        document.getElementById('_tr_title').textContent=title;

        var imageStatus=document.getElementById('_tr_image_status');
        var imageWorkerPromise=null;
        var imageQueue=Promise.resolve();
        window.addEventListener('pagehide',function(){
            if(imageWorkerPromise)imageWorkerPromise.then(function(worker){return worker.terminate();}).catch(function(){});
        },{once:true});
        var activeOcr=0;
        var completedOcr=0;
        var translatedImages=0;
        rightInner.querySelectorAll('img').forEach(function(img){
            img.style.maxWidth='100%';
            img.style.height='auto';
            img.style.objectFit='contain';
        });
        var setImageStatus=function(message){imageStatus.textContent=message;};
        var loadOcrScript=function(){
            if(window.Tesseract)return Promise.resolve(window.Tesseract);
            if(window.__ahtTesseractPromise)return window.__ahtTesseractPromise;
            window.__ahtTesseractPromise=new Promise(function(resolve,reject){
                var script=document.createElement('script');
                script.src='/__aht/tesseract.min.js';
                script.onload=function(){resolve(window.Tesseract);};
                script.onerror=function(){
                    window.__ahtTesseractPromise=null;
                    reject(new Error('OCR 加载失败'));
                };
                document.head.appendChild(script);
            });
            return window.__ahtTesseractPromise;
        };
        var getImageWorker=function(){
            if(!imageWorkerPromise){
                imageWorkerPromise=loadOcrScript().then(function(T){
                    setImageStatus('正在下载英文 OCR 模型…');
                    return T.createWorker('eng',T.OEM.LSTM_ONLY,{
                        workerPath:'/__aht/tesseract-worker.min.js',
                        corePath:'/__aht/tesseract-core-simd-lstm.wasm.js',
                        langPath:'/__aht/langdata',
                        cachePath:'aht-tesseract-eng-v1',
                        workerBlobURL:false,
                        gzip:true,
                        logger:function(message){
                            var progress=Math.round((message.progress||0)*100);
                            var labels={
                                'loading tesseract core':'正在加载 OCR 引擎',
                                'loading language traineddata':'正在准备图片识别模型',
                                'initializing tesseract':'正在初始化图片识别',
                                'initializing api':'正在启动图片识别',
                                'recognizing text':'正在识别图片文字'
                            };
                            if(labels[message.status])setImageStatus(labels[message.status]+' '+progress+'%');
                        }
                    });
                }).catch(function(error){
                    imageWorkerPromise=null;
                    throw error;
                });
            }
            return imageWorkerPromise;
        };
        var imagePixels=function(img){
            if(img.__ahtPixels)return img.__ahtPixels;
            var canvas=document.createElement('canvas');
            canvas.width=img.naturalWidth;
            canvas.height=img.naturalHeight;
            var context=canvas.getContext('2d',{willReadFrequently:true});
            // Transparent GIF pixels appear on the reader's white page, so sample that visible color.
            context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);
            context.drawImage(img,0,0);
            img.__ahtPixels={canvas:canvas,context:context,width:canvas.width,height:canvas.height,
                data:context.getImageData(0,0,canvas.width,canvas.height).data};
            return img.__ahtPixels;
        };
        var rgb=function(color){return 'rgb('+color.join(',')+')';};
        var sampleColor=function(img,box){
            var pixels=imagePixels(img),counts=Object.create(null),colors=Object.create(null);
            var x0=Math.max(0,Math.floor(box.x0)),x1=Math.min(pixels.width,Math.ceil(box.x1));
            var y0=Math.max(0,Math.floor(box.y0)),y1=Math.min(pixels.height,Math.ceil(box.y1));
            for(var y=y0;y<y1;y+=2){
                for(var x=x0;x<x1;x+=2){
                    var offset=(y*pixels.width+x)*4,p=pixels.data;
                    var color=[p[offset],p[offset+1],p[offset+2]];
                    var key=color.map(function(value){return Math.round(value/16);}).join(',');
                    counts[key]=(counts[key]||0)+1;
                    if(!colors[key])colors[key]=[0,0,0];
                    colors[key][0]+=color[0];colors[key][1]+=color[1];colors[key][2]+=color[2];
                }
            }
            var keys=Object.keys(counts).sort(function(a,b){return counts[b]-counts[a];});
            var background=colors[keys[0]]?colors[keys[0]].map(function(total){return Math.round(total/counts[keys[0]]);}):[255,255,255];
            if(Math.min.apply(Math,background)>252)background=[255,255,255];
            var lightness=background[0]*.2126+background[1]*.7152+background[2]*.0722;
            return {background:rgb(background),foreground:lightness<175?'#fff':'#172321',color:background};
        };
        var panelText=function(img,line){
            var pixels=imagePixels(img);
            if(pixels.interfaceImage&&line.bbox.y0<img.naturalHeight*.12)return true;
            if(/^Time[ ]*\\(sec\\)$/i.test(line.text.trim()))return true;
            if(pixels.panelRatio===undefined){
                var panel=0,total=0;
                for(var offset=0;offset<pixels.data.length;offset+=32){
                    var r=pixels.data[offset],g=pixels.data[offset+1],b=pixels.data[offset+2];
                    total++;
                    if(Math.min(r,g,b)>75&&Math.min(r,g,b)<250&&Math.max(r,g,b)-Math.min(r,g,b)<35)panel++;
                }
                pixels.panelRatio=panel/Math.max(1,total);
            }
            var color=sampleColor(img,line.bbox).color;
            if(pixels.interfaceImage&&Math.max.apply(Math,color)-Math.min.apply(Math,color)>35&&
                Math.min.apply(Math,color)<200)return true;
            if(pixels.diagramImage&&!pixels.interfaceImage)return false;
            if(pixels.panelRatio<.22)return false;
            return Math.min.apply(Math,color)<250&&
                Math.max.apply(Math,color)-Math.min.apply(Math,color)<35;
        };
        var plainInk=function(img,box){
            var pixels=imagePixels(img),ink=0,total=0;
            for(var y=Math.max(0,Math.floor(box.y0));y<Math.min(pixels.height,box.y1);y+=2){
                for(var x=Math.max(0,Math.floor(box.x0));x<Math.min(pixels.width,box.x1);x+=2){
                    var offset=(y*pixels.width+x)*4,r=pixels.data[offset],g=pixels.data[offset+1],b=pixels.data[offset+2];
                    total++;
                    if(Math.max(r,g,b)<180)ink++;
                }
            }
            return ink/Math.max(1,total)>.035;
        };
        var textLines=function(tsv,scale,originX,originY,annotations){
            var rows=(tsv||'').split(String.fromCharCode(10)),groups=Object.create(null);
            rows.slice(1).forEach(function(row){
                var cells=row.split(String.fromCharCode(9));
                if(cells[0]!=='5'||cells.length<12||!cells[11].trim())return;
                var key=cells[2]+':'+cells[3]+':'+cells[4],group=groups[key];
                var x=Number(cells[6])/scale+originX,y=Number(cells[7])/scale+originY;
                var width=Number(cells[8])/scale,height=Number(cells[9])/scale;
                if(!group)group=groups[key]={words:[],bbox:{x0:x,y0:y,x1:x+width,y1:y+height},confidence:0};
                group.words.push({text:cells.slice(11).join(' '),x0:x,y0:y,x1:x+width,y1:y+height,confidence:Number(cells[10])});
                group.bbox.x0=Math.min(group.bbox.x0,x);group.bbox.y0=Math.min(group.bbox.y0,y);
                group.bbox.x1=Math.max(group.bbox.x1,x+width);group.bbox.y1=Math.max(group.bbox.y1,y+height);
                group.confidence+=Number(cells[10]);
            });
            return Object.keys(groups).flatMap(function(key){
                var clusters=[],words=groups[key].words;
                if(annotations){
                    var prose=words.filter(function(word){return /^[A-Za-z][A-Za-z,.'-]*$/.test(word.text)&&word.text.length>=2;});
                    var extra=words.filter(function(word){return !prose.includes(word);});
                    if(prose.length&&extra.every(function(word){
                        return !word.text.replace(/[|/°o~'"‘’()-]/g,'').split(String.fromCharCode(92)).join('').trim();
                    }))words=prose;
                }
                words.sort(function(a,b){return a.x0-b.x0;}).forEach(function(word){
                    var previous=clusters[clusters.length-1],height=word.y1-word.y0;
                    if(!previous||word.x0-previous.bbox.x1>Math.max(28,height*1.7)){
                        clusters.push({text:word.text,bbox:{x0:word.x0,y0:word.y0,x1:word.x1,y1:word.y1},confidence:word.confidence,count:1});
                    }else{
                        previous.text+=' '+word.text;previous.bbox.x1=Math.max(previous.bbox.x1,word.x1);
                        previous.bbox.y0=Math.min(previous.bbox.y0,word.y0);previous.bbox.y1=Math.max(previous.bbox.y1,word.y1);
                        previous.confidence=(previous.confidence*previous.count+word.confidence)/(previous.count+1);previous.count++;
                    }
                });
                return clusters;
            });
        };
        var coloredCallouts=function(img){
            var pixels=imagePixels(img),width=pixels.width,height=pixels.height,data=pixels.data;
            if(width*height>4000000||pixels.interfaceImage)return [];
            var visited=new Uint8Array(width*height),queue=new Int32Array(width*height),regions=[];
            var colored=function(index){
                var offset=index*4,r=data[offset],g=data[offset+1],b=data[offset+2];
                return data[offset+3]>240&&Math.max(r,g,b)-Math.min(r,g,b)>35&&
                    (r+g+b)>130&&(r+g+b)<700;
            };
            var sameFill=function(offset,r,g,b){
                var pr=data[offset],pg=data[offset+1],pb=data[offset+2];
                var chroma=Math.max(r,g,b)-Math.min(r,g,b),otherChroma=Math.max(pr,pg,pb)-Math.min(pr,pg,pb);
                if(otherChroma<30)return false;
                var base=Math.min(r,g,b),otherBase=Math.min(pr,pg,pb);
                return Math.abs((r-base)/chroma-(pr-otherBase)/otherChroma)+
                    Math.abs((g-base)/chroma-(pg-otherBase)/otherChroma)+
                    Math.abs((b-base)/chroma-(pb-otherBase)/otherChroma)<.25&&
                    Math.abs((r+g+b)-(pr+pg+pb))<250;
            };
            for(var start=0;start<width*height;start++){
                if(visited[start]||!colored(start))continue;
                var r0=data[start*4],g0=data[start*4+1],b0=data[start*4+2];
                var head=0,tail=1,count=0,varied=0,x0=width,x1=0,y0=height,y1=0;
                queue[0]=start;visited[start]=1;
                while(head<tail){
                    var index=queue[head++],x=index%width,y=Math.floor(index/width);
                    count++;x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
                    if(Math.abs(data[index*4]-r0)+Math.abs(data[index*4+1]-g0)+Math.abs(data[index*4+2]-b0)>35)varied++;
                    var neighbors=[x?index-1:-1,x<width-1?index+1:-1,y?index-width:-1,y<height-1?index+width:-1];
                    neighbors.forEach(function(next){
                        if(next<0||visited[next])return;
                        var offset=next*4;
                        if(!sameFill(offset,r0,g0,b0))return;
                        visited[next]=1;queue[tail++]=next;
                    });
                }
                var boxWidth=x1-x0+1,boxHeight=y1-y0+1;
                if(boxWidth<40||boxHeight<22||count/(boxWidth*boxHeight)<.72||
                    boxWidth*boxHeight>width*height*.65||boxWidth/boxHeight>12)continue;
                // A filled rectangular diagram node must have a solid outer edge.
                var edge=0,total=0;
                for(var xx=x0+3;xx<=x1-3;xx+=3){
                    [y0+1,y1-1].forEach(function(yy){
                        var o=(yy*width+xx)*4;total++;
                        if(sameFill(o,r0,g0,b0))edge++;
                    });
                }
                if(!total||edge/total<.9)continue;
                regions.push({bbox:{x0:x0+1,y0:y0+1,x1:x1,y1:y1},color:[r0,g0,b0],gradient:varied/count>.12});
                if(regions.length>=30)break;
            }
            return regions;
        };
        var fitText=function(text,width,height,preferred){
            var canvas=document.createElement('canvas'),context=canvas.getContext('2d');
            var characters=Array.from(text),size=Math.min(18,preferred);
            for(;size>7;size-=.5){
                context.font='600 '+size+'px "Microsoft YaHei",sans-serif';
                var rows=1,lineWidth=0;
                characters.forEach(function(character){
                    var advance=context.measureText(character).width;
                    if(lineWidth+advance>width){rows++;lineWidth=0;}
                    lineWidth+=advance;
                });
                if(rows*size*1.2<=height)break;
            }
            return Math.max(7,size);
        };
        var diagramTerms={
            'compliance':'柔顺性',
            'steer motion':'转向运动',
            'vertical motion (wheel actuation)':'垂向运动（车轮驱动）',
            'roll motion (wheel actuation)':'侧倾运动（车轮驱动）',
            'vertical motion (body actuation)':'垂向运动（车身驱动）',
            'roll motion (body actuation)':'侧倾运动（车身驱动）',
            'aligning torgue':'回正力矩',
            'aligning torque':'回正力矩',
            'aligning torque with sterring returnability test':'回正力矩与转向回正试验',
            'gear at mesher':'Gear AT 网格生成器',
            'gear at mesh':'Gear AT 网格',
            'gear at shape definition':'Gear AT 形状定义',
            'plant dynamics':'被控对象动态',
            'compensator dynamics':'补偿器动态',
            'name of your experiment':'实验名称',
            'factors you promoted from candidates to inclusions':'从候选项移入纳入项的因素',
            'grinding tool':'磨削工具',
            'grinding topl':'磨削工具',
            'protuberance angle':'突起角度',
            'protuberance radius':'突起半径',
            'protuberance length':'突起长度',
            'protuberance thickness':'突起厚度',
            'rim diameter':'轮缘直径',
            'tooth thickness':'齿厚',
            'space width':'齿槽宽',
            'face width':'齿宽',
            'face wid':'齿宽',
            'addendum circle':'齿顶圆',
            'pitch circle':'分度圆',
            'root circle':'齿根圆',
            'addendum':'齿顶高',
            'dedendum':'齿根高',
            'clearance':'顶隙',
            'clearance.':'顶隙',
            'left flank':'左齿面',
            'right flank':'右齿面',
            'start contact':'接触起点',
            'end contact':'接触终点'
        };
        var placeTranslations=function(img,layer,lines,translations){
            layer.textContent='';
            layer.style.display='block';
            var rect=img.getBoundingClientRect(),sx=rect.width/img.naturalWidth,sy=rect.height/img.naturalHeight;
            lines.forEach(function(line,index){
                var box=line.bbox,translation=translations[index];
                if(!box||!translation)return;
                var x=Math.max(0,box.x0*sx-2),y=Math.max(0,box.y0*sy-2);
                var lineWidth=Math.max(12,(box.x1-box.x0)*sx+4);
                var lineHeight=Math.max(10,(box.y1-box.y0)*sy+7);
                if(line.solid){x=box.x0*sx;y=box.y0*sy;lineWidth=(box.x1-box.x0)*sx;lineHeight=(box.y1-box.y0)*sy;}
                x=Math.min(x,Math.max(0,rect.width-8));
                y=Math.min(y,Math.max(0,rect.height-8));
                lineWidth=Math.min(lineWidth,rect.width-x);
                lineHeight=Math.min(lineHeight,rect.height-y);
                var sourceLineHeight=lineHeight/Math.max(1,line.lineCount||1);
                var availableWidth=Math.max(0,rect.width-x);
                var translationWidth=lineWidth;
                var fontSize=fitText(translation,Math.max(8,translationWidth-6),Math.max(8,lineHeight-4),
                    line.solid?Math.max(11,(line.fontHeight||sourceLineHeight)*sy*1.1):Math.max(9,sourceLineHeight*.85));
                var label=document.createElement('span');
                label.setAttribute('translate','no');
                label.className='notranslate';
                label.title=line.text;
                label.textContent=translation;
                var swatch=sampleColor(img,box);
                label.style.cssText='position:absolute;left:'+x+'px;top:'+y+'px;'+
                    'width:'+translationWidth+'px;max-width:'+availableWidth+'px;height:'+lineHeight+'px;'+
                    'box-sizing:border-box;padding:0 3px;display:flex;align-items:center;'+
                    'font-family:\"Microsoft YaHei\",\"Noto Sans CJK SC\",sans-serif;font-size:'+fontSize+'px;'+
                    'font-weight:600;line-height:1.2;color:'+swatch.foreground+';white-space:normal;overflow-wrap:anywhere;overflow:hidden;'+
                    'background:'+swatch.background+';border-radius:0;'+
                    (line.solid?'justify-content:center;text-align:center;':'');
                layer.appendChild(label);
                var range=document.createRange();range.selectNodeContents(label);
                while(fontSize>7&&range.getBoundingClientRect().height>lineHeight){
                    fontSize=Math.max(7,fontSize-.5);
                    label.style.fontSize=fontSize+'px';
                }
            });
            layer.style.display='block';
        };
        var processImage=function(img){
            if(img.getAttribute('data-aht-image-state'))return;
            if(!img.complete||!img.naturalWidth||img.naturalWidth<100||img.naturalHeight<55)return;
            var imageUrl;
            try{imageUrl=new URL(img.currentSrc||img.src,location.href);}
            catch(_){return;}
            if(imageUrl.origin!==location.origin||!/\\.(?:png|jpe?g|gif|webp|bmp)$/i.test(imageUrl.pathname))return;
            img.setAttribute('data-aht-image-state','working');
            var wrapper=img.__ahtWrapper,layer=img.__ahtLayer;
            if(!wrapper){
                var computed=getComputedStyle(img),display=computed.display,rect=img.getBoundingClientRect();
                if(!rect.width||!rect.height){img.removeAttribute('data-aht-image-state');return;}
                var displayWidth=Math.min(rect.width,rect.height*img.naturalWidth/img.naturalHeight);
                wrapper=document.createElement('span');
                wrapper.className='_tr_image_wrap';
                wrapper.style.cssText='position:relative;display:'+(display==='block'?'block':'inline-block')+
                    ';vertical-align:'+computed.verticalAlign+';float:'+computed.cssFloat+
                    ';margin:'+computed.margin+';width:'+displayWidth+'px;max-width:100%;';
                layer=document.createElement('span');
                layer.className='_tr_image_labels';
                layer.style.cssText='display:none;position:absolute;inset:0;width:100%;height:100%;overflow:hidden;pointer-events:none;';
                img.parentNode.insertBefore(wrapper,img);
                wrapper.appendChild(img);
                wrapper.appendChild(layer);
                img.style.setProperty('width','100%','important');
                img.style.setProperty('height','auto','important');
                img.style.setProperty('max-width','100%','important');
                img.style.setProperty('max-height','none','important');
                img.style.display='block';img.style.margin='0';img.style.cssFloat='none';
                img.__ahtWrapper=wrapper;
                img.__ahtLayer=layer;
                if(typeof ResizeObserver==='function'){
                    var resize=new ResizeObserver(function(entries){
                        var size=entries[0].contentRect;
                        wrapper.style.height=size.height+'px';
                        if(img.__ahtTranslation){
                            placeTranslations(img,layer,img.__ahtTranslation.lines,img.__ahtTranslation.translations);
                        }
                    });
                    resize.observe(img);
                }
            }
            layer.textContent='';
            layer.style.cssText='display:none;position:absolute;inset:0;width:100%;height:100%;overflow:hidden;pointer-events:none;';
            var ocrScale=Math.max(1,Math.min(3,2200/Math.max(img.naturalWidth,img.naturalHeight)));
            var ocrImage=img;
            if(ocrScale>1){
                ocrImage=document.createElement('canvas');
                ocrImage.width=Math.round(img.naturalWidth*ocrScale);
                ocrImage.height=Math.round(img.naturalHeight*ocrScale);
                var ocrContext=ocrImage.getContext('2d');
                ocrContext.imageSmoothingEnabled=true;
                ocrContext.imageSmoothingQuality='high';
                ocrContext.drawImage(img,0,0,ocrImage.width,ocrImage.height);
            }
            activeOcr++;
            setImageStatus('正在识别和翻译图片文字…');
            return getImageWorker().then(function(worker){
                return worker.recognize(ocrImage,{rotateAuto:true},{tsv:true}).then(function(result){
                    return {worker:worker,result:result};
                });
            }).then(function(ocr){
                var worker=ocr.worker,result=ocr.result;
                var lines=[];
                var rows=(result.data.tsv||'').split(String.fromCharCode(10));
                var groups=Object.create(null);
                rows.slice(1).forEach(function(row){
                    var cells=row.split(String.fromCharCode(9));
                    if(cells.length<12||cells[0]!=='5')return;
                    var text=cells.slice(11).join('\t').trim();
                    if(!text)return;
                    var key=cells[2]+':'+cells[3]+':'+cells[4];
                    var left=parseFloat(cells[6]),top=parseFloat(cells[7]);
                    var wordWidth=parseFloat(cells[8]),wordHeight=parseFloat(cells[9]);
                    var confidence=parseFloat(cells[10]);
                    if(!isFinite(left)||!isFinite(top)||!isFinite(wordWidth)||!isFinite(wordHeight))return;
                    var group=groups[key];
                    if(!group){
                        group=groups[key]={words:[],box:{x0:left,y0:top,x1:left+wordWidth,y1:top+wordHeight},confidence:0};
                    }
                    group.words.push({text:text,x0:left,y0:top,x1:left+wordWidth,y1:top+wordHeight,confidence:confidence});
                    group.box.x0=Math.min(group.box.x0,left);
                    group.box.y0=Math.min(group.box.y0,top);
                    group.box.x1=Math.max(group.box.x1,left+wordWidth);
                    group.box.y1=Math.max(group.box.y1,top+wordHeight);
                    group.confidence+=isFinite(confidence)?confidence:0;
                });
                Object.keys(groups).forEach(function(key){
                    var group=groups[key];
                    var clusters=[];
                    group.words.sort(function(a,b){return a.x0-b.x0;}).forEach(function(word){
                        var previous=clusters[clusters.length-1];
                        var height=word.y1-word.y0;
                        var previousHeight=previous?previous.box.y1-previous.box.y0:height;
                        var gap=previous?word.x0-previous.box.x1:0;
                        if(!previous||gap>Math.max(28,Math.max(height,previousHeight)*1.7)){
                            clusters.push({words:[word],box:{x0:word.x0,y0:word.y0,x1:word.x1,y1:word.y1}});
                        }else{
                            previous.words.push(word);
                            previous.box.x0=Math.min(previous.box.x0,word.x0);
                            previous.box.y0=Math.min(previous.box.y0,word.y0);
                            previous.box.x1=Math.max(previous.box.x1,word.x1);
                            previous.box.y1=Math.max(previous.box.y1,word.y1);
                        }
                    });
                    clusters.forEach(function(cluster){
                        lines.push({
                            text:cluster.words.map(function(word){return word.text;}).join(' '),
                            bbox:cluster.box,
                            confidence:cluster.words.reduce(function(sum,word){return sum+(isFinite(word.confidence)?word.confidence:0);},0)/cluster.words.length
                        });
                    });
                });
                if(ocrScale>1){
                    lines.forEach(function(line){
                        if(!line.bbox)return;
                        line.bbox={
                            x0:line.bbox.x0/ocrScale,y0:line.bbox.y0/ocrScale,
                            x1:line.bbox.x1/ocrScale,y1:line.bbox.y1/ocrScale
                        };
                    });
                }
                imagePixels(img).interfaceImage=lines.some(function(line){
                    return line.bbox.y0<img.naturalHeight*.15&&
                        /file.+edit.+view|simulate.+review.+settings|add database to session|function block parameters|numerics data/i.test(line.text);
                });
                imagePixels(img).diagramImage=lines.some(function(line){
                    return /tire object|road models|tire models|plant dynamics|compensator dynamics|pre.process|post.process/i.test(line.text);
                });
                var regions=coloredCallouts(img),solidLines=[];
                var proseColumns=[];
                lines.forEach(function(line){
                    if(line.confidence<85||(line.text.match(/[A-Za-z]{2,}/g)||[]).length<2||
                        /[$=_<>]|[A-Za-z0-9]*_[A-Za-z0-9_]+/.test(line.text)||
                        line.bbox.x1-line.bbox.x0>img.naturalWidth*.5||
                        panelText(img,line)||!plainInk(img,line.bbox))return;
                    var column=proseColumns.find(function(candidate){return Math.abs(candidate.x0-line.bbox.x0)<16;});
                    if(!column){column={x0:line.bbox.x0,lines:[]};proseColumns.push(column);}
                    column.lines.push(line);
                });
                proseColumns=proseColumns.filter(function(column){
                    return column.lines.length>=4&&column.lines.some(function(line){return (line.text.match(/[A-Za-z]{2,}/g)||[]).length>=4;});
                }).slice(0,3);
                // Dark magenta notes are often missed beside a red arrow and a window tree.
                var notePixels=imagePixels(img),noteCount=0,noteX0=img.naturalWidth,noteX1=0;
                lines.forEach(function(line){
                    if(line.confidence<85||Math.min.apply(Math,sampleColor(img,line.bbox).color)<248)return;
                    for(var ny=Math.floor(line.bbox.y0);ny<line.bbox.y1;ny++){
                        for(var nx=Math.floor(line.bbox.x0);nx<line.bbox.x1;nx++){
                            var noteOffset=(ny*notePixels.width+nx)*4;
                            var nr=notePixels.data[noteOffset],ng=notePixels.data[noteOffset+1],nb=notePixels.data[noteOffset+2];
                            if(nr>70&&nb>70&&ng<70&&nr<190&&nb<190){
                                noteCount++;noteX0=Math.min(noteX0,nx);noteX1=Math.max(noteX1,nx);
                            }
                        }
                    }
                });
                if(noteCount>80&&noteX1-noteX0<img.naturalWidth*.4){
                    proseColumns.push({x0:noteX0+4,x1:noteX1+5,lines:[]});
                }
                var readColumn=function(index){
                    var column=proseColumns[index];
                    if(!column)return Promise.resolve();
                    var rightEdges=column.lines.map(function(line){return line.bbox.x1;}).sort(function(a,b){return a-b;});
                    var x0=Math.max(0,Math.floor(column.x0-4));
                    var x1=Math.min(img.naturalWidth,Math.ceil(column.x1||rightEdges[Math.floor((rightEdges.length-1)*.9)]+10));
                    var width=x1-x0,height=img.naturalHeight;
                    var pixels=imagePixels(img),crop=document.createElement('canvas');
                    crop.width=width;crop.height=height;
                    var context=crop.getContext('2d'),mask=context.createImageData(width,height);
                    for(var y=0;y<height;y++){
                        for(var x=0;x<width;x++){
                            var source=(y*pixels.width+x+x0)*4,destination=(y*width+x)*4;
                            var r=pixels.data[source],g=pixels.data[source+1],b=pixels.data[source+2];
                            var value=Math.max(r,g,b)-Math.min(r,g,b)<45||Math.max(r,g,b)<180?
                                Math.round((r+g+b)/3):255;
                            mask.data[destination]=mask.data[destination+1]=mask.data[destination+2]=value;
                            mask.data[destination+3]=255;
                        }
                    }
                    context.putImageData(mask,0,0);
                    var enlarged=document.createElement('canvas'),scale=4;
                    enlarged.width=width*scale;enlarged.height=height*scale;
                    enlarged.getContext('2d').drawImage(crop,0,0,enlarged.width,enlarged.height);
                    return worker.setParameters({tessedit_pageseg_mode:'6'}).then(function(){
                        return worker.recognize(enlarged,{rotateAuto:false},{tsv:true});
                    }).then(function(result){
                        var refined=textLines(result.data.tsv,scale,x0,0).filter(function(line){
                            line.refined=true;
                            return line.confidence>=60&&/[A-Za-z]{3,}/.test(line.text);
                        });
                        if(refined.length>=column.lines.length){
                            lines=lines.filter(function(line){return line.bbox.x0<x0||line.bbox.x0>x1;}).concat(refined);
                        }
                    }).catch(function(){}).then(function(){
                        return worker.setParameters({tessedit_pageseg_mode:'3'});
                    }).then(function(){return readColumn(index+1);});
                };
                var readCallout=function(index){
                    var region=regions[index];
                    if(!region)return Promise.resolve();
                    var pixels=imagePixels(img),outer=region.bbox;
                    if(outer.x1-outer.x0>img.naturalWidth*.6)return readCallout(index+1);
                    var inset=region.gradient?Math.max(3,Math.min(7,(outer.y1-outer.y0)*.08)):0;
                    var box={x0:Math.ceil(outer.x0+inset),y0:Math.ceil(outer.y0+inset),
                        x1:Math.floor(outer.x1-inset),y1:Math.floor(outer.y1-inset)};
                    var width=box.x1-box.x0,height=box.y1-box.y0;
                    var lightText=sampleColor(img,box).foreground==='#fff';
                    var crop=document.createElement('canvas');
                    crop.width=width+12;crop.height=height+12;
                    var context=crop.getContext('2d');
                    context.fillStyle='#fff';context.fillRect(0,0,crop.width,crop.height);
                    var mask=context.getImageData(6,6,width,height);
                    for(var y=0;y<height;y++){
                        for(var x=0;x<width;x++){
                            var source=((box.y0+y)*pixels.width+box.x0+x)*4,destination=(y*width+x)*4;
                            var r=pixels.data[source],g=pixels.data[source+1],b=pixels.data[source+2];
                            var isText=lightText?Math.min(r,g,b)>180&&Math.max(r,g,b)-Math.min(r,g,b)<55:
                                Math.max(r,g,b)<100;
                            if(!region.gradient)isText=Math.abs(r-region.color[0])+Math.abs(g-region.color[1])+Math.abs(b-region.color[2])>150;
                            var value=isText?0:255;
                            mask.data[destination]=mask.data[destination+1]=mask.data[destination+2]=value;
                            mask.data[destination+3]=255;
                        }
                    }
                    context.putImageData(mask,6,6);
                    var enlarged=document.createElement('canvas');
                    enlarged.width=crop.width*4;enlarged.height=crop.height*4;
                    var enlargedContext=enlarged.getContext('2d');
                    enlargedContext.imageSmoothingEnabled=true;
                    enlargedContext.drawImage(crop,0,0,enlarged.width,enlarged.height);
                    return worker.setParameters({tessedit_pageseg_mode:'6'}).then(function(){
                        return worker.recognize(enlarged,{rotateAuto:false},{tsv:true});
                    }).then(function(recognized){
                        var text=(recognized.data.text||'').replace(/\\s+/g,' ').trim();
                        var wordRows=(recognized.data.tsv||'').split(String.fromCharCode(10)).slice(1).map(function(row){
                            return row.split(String.fromCharCode(9));
                        }).filter(function(cells){return cells[0]==='5'&&cells.length>=12&&cells[11].trim();});
                        var wordHeights=wordRows.map(function(cells){return Number(cells[9])/4;}).sort(function(a,b){return a-b;});
                        var typicalHeight=wordHeights[Math.floor(wordHeights.length/2)]||0;
                        var rowCount=Math.max(1,(recognized.data.text||'').trim().split(String.fromCharCode(10)).length);
                        if(text&&/[A-Za-z]{3,}/.test(text)&&recognized.data.confidence>=65&&typicalHeight>=8&&
                            !/^(?:ok|cancel|apply|help|yes|no|close|browse|update|delete|stats|effects)[.! ]*$/i.test(text)){
                            var textBox={x0:width,y0:height,x1:0,y1:0};
                            wordRows.forEach(function(cells){
                                var x=Number(cells[6])/4-6,y=Number(cells[7])/4-6;
                                textBox.x0=Math.min(textBox.x0,x);textBox.y0=Math.min(textBox.y0,y);
                                textBox.x1=Math.max(textBox.x1,x+Number(cells[8])/4);
                                textBox.y1=Math.max(textBox.y1,y+Number(cells[9])/4);
                            });
                            solidLines.push({text:text,bbox:region.gradient?{x0:box.x0+Math.max(0,textBox.x0-3),
                                y0:box.y0+Math.max(0,textBox.y0-3),x1:box.x0+Math.min(width,textBox.x1+3),
                                y1:box.y0+Math.min(height,textBox.y1+3)}:box,
                                confidence:recognized.data.confidence,lineCount:rowCount,fontHeight:typicalHeight,solid:true});
                        }
                    }).catch(function(){}).then(function(){
                        return worker.setParameters({tessedit_pageseg_mode:'3'});
                    }).then(function(){return readCallout(index+1);});
                };
                // Retry small, low-confidence fragments when they align with confident text nearby.
                var retryCandidates=lines.filter(function(line){
                    if(!line.bbox||line.confidence<15||line.confidence>=70||
                        line.bbox.y1-line.bbox.y0<6||!/[A-Za-z]{2,}/.test(line.text))return false;
                    return lines.some(function(other){
                        if(other===line||!other.bbox||other.confidence<85)return false;
                        var gap=Math.max(other.bbox.y0-line.bbox.y1,line.bbox.y0-other.bbox.y1,0);
                        return Math.abs(other.bbox.x0-line.bbox.x0)<=20&&gap<=16;
                    });
                }).slice(0,8);
                var retryLowConfidence=function(index){
                    var line=retryCandidates[index];
                    if(!line)return Promise.resolve();
                    var pad=4;
                    var x0=Math.max(0,Math.floor(line.bbox.x0-pad));
                    var y0=Math.max(0,Math.floor(line.bbox.y0-pad));
                    var x1=Math.min(img.naturalWidth,Math.ceil(line.bbox.x1+pad));
                    var y1=Math.min(img.naturalHeight,Math.ceil(line.bbox.y1+pad));
                    var width=x1-x0,height=y1-y0;
                    if(width<12||height<8)return retryLowConfidence(index+1);
                    var scale=Math.min(6,Math.max(4,900/Math.max(width,height)));
                    var crop=document.createElement('canvas');
                    crop.width=Math.round(width*scale);
                    crop.height=Math.round(height*scale);
                    var context=crop.getContext('2d');
                    context.imageSmoothingEnabled=true;
                    context.imageSmoothingQuality='high';
                    context.drawImage(img,x0,y0,width,height,0,0,crop.width,crop.height);
                    return worker.recognize(crop,{rotateAuto:false},{tsv:true}).then(function(cropResult){
                        var text=(cropResult.data.text||'').replace(/\\s+/g,' ').trim();
                        var words=(text.match(/[A-Za-z]{2,}/g)||[]);
                        if(cropResult.data.confidence>=70&&words.length>=2&&/[A-Za-z]/.test(text)){
                            var retryLines=textLines(cropResult.data.tsv,scale,x0,y0).filter(function(item){return item.confidence>=70;});
                            if(retryLines.length){
                                lines=lines.filter(function(item){return item!==line;}).concat(retryLines);
                            }
                        }
                    }).catch(function(){}).then(function(){
                        return retryLowConfidence(index+1);
                    });
                };
                var notePixels=imagePixels(img),whiteCount=0,noteSamples=0,redCount=0;
                for(var noteIndex=0;noteIndex<notePixels.data.length;noteIndex+=32){
                    var red=notePixels.data[noteIndex],green=notePixels.data[noteIndex+1],blue=notePixels.data[noteIndex+2];
                    noteSamples++;
                    if(Math.min(red,green,blue)>245)whiteCount++;
                    if(red-green>35&&red-blue>35)redCount++;
                }
                var sparseDiagram=!notePixels.interfaceImage&&!proseColumns.length&&notePixels.width*notePixels.height<=4000000&&whiteCount/Math.max(1,noteSamples)>.55&&
                    (notePixels.panelRatio||0)<.18&&lines.filter(function(line){return /[A-Za-z]{2,}/.test(line.text);}).length<=16&&
                    lines.reduce(function(sum,line){return sum+line.text.length;},0)<600;
                var readSparseNotes=function(pass){
                    if(!sparseDiagram||pass>1||(pass===1&&redCount<10))return Promise.resolve();
                    var pixels=imagePixels(img),width=pixels.width,height=pixels.height;
                    var crop=document.createElement('canvas');crop.width=width;crop.height=height;
                    var context=crop.getContext('2d'),mask=context.createImageData(width,height);
                    for(var offset=0;offset<pixels.data.length;offset+=4){
                        var r=pixels.data[offset],g=pixels.data[offset+1],b=pixels.data[offset+2];
                        var ink=pass===1?r-g>35&&r-b>35:Math.max(r,g,b)<180&&Math.max(r,g,b)-Math.min(r,g,b)<45;
                        mask.data[offset]=mask.data[offset+1]=mask.data[offset+2]=ink?0:255;
                        mask.data[offset+3]=255;
                    }
                    context.putImageData(mask,0,0);
                    var scale=Math.max(2,Math.min(4,2200/Math.max(width,height)));
                    var enlarged=document.createElement('canvas');enlarged.width=Math.round(width*scale);enlarged.height=Math.round(height*scale);
                    enlarged.getContext('2d').drawImage(crop,0,0,enlarged.width,enlarged.height);
                    return worker.setParameters({tessedit_pageseg_mode:'11'}).then(function(){
                        return worker.recognize(enlarged,{rotateAuto:false},{tsv:true});
                    }).then(function(result){
                        var notes=textLines(result.data.tsv,scale,0,0,true).filter(function(line){
                            return line.confidence>=85&&line.bbox.y1-line.bbox.y0>=8&&/[A-Za-z]{3,}/.test(line.text);
                        });
                        lines=lines.filter(function(line){
                            return !notes.some(function(note){
                                var a=line.bbox,b=note.bbox;
                                var overlap=Math.max(0,Math.min(a.x1,b.x1)-Math.max(a.x0,b.x0))*
                                    Math.max(0,Math.min(a.y1,b.y1)-Math.max(a.y0,b.y0));
                                return note.confidence>=line.confidence-3&&overlap/Math.max(1,(a.x1-a.x0)*(a.y1-a.y0))>.55;
                            });
                        }).concat(notes);
                    }).catch(function(){}).then(function(){return worker.setParameters({tessedit_pageseg_mode:'3'});})
                        .then(function(){return readSparseNotes(pass+1);});
                };
                var processLines=function(){
                    // Replace individual OCR fragments only when the complete colored node was recognized.
                    lines=lines.filter(function(line){
                        return !solidLines.some(function(node){
                            var cx=(line.bbox.x0+line.bbox.x1)/2,cy=(line.bbox.y0+line.bbox.y1)/2;
                            return cx>=node.bbox.x0&&cx<=node.bbox.x1&&cy>=node.bbox.y0&&cy<=node.bbox.y1;
                        });
                    });
                    // Rejoin vertically stacked lines so each callout is translated as a phrase.
                    var blocks=[];
                    lines.sort(function(a,b){return a.bbox.y0-b.bbox.y0||a.bbox.x0-b.bbox.x0;});
                    lines.forEach(function(line){
                        if(sparseDiagram){
                            var tokens=line.text.trim().split(' '),decorations=['|','/',String.fromCharCode(92)];
                            while(tokens.length&&decorations.includes(tokens[0]))tokens.shift();
                            while(tokens.length&&decorations.includes(tokens[tokens.length-1]))tokens.pop();
                            var clean=tokens.join(' ');
                            if(/^[A-Za-z ,().'-]+$/.test(clean)&&/[A-Za-z]{5,}/.test(clean))line.text=clean;
                        }
                        if(!line.bbox||line.confidence<70||!/[A-Za-z]{2,}/.test(line.text)||
                            (line.bbox.y1-line.bbox.y0)<6.5||panelText(img,line))return;
                        var lineHeight=line.bbox.y1-line.bbox.y0;
                        if(lineHeight<8&&imagePixels(img).panelRatio>.22&&!imagePixels(img).diagramImage)return;
                        var block=null;
                        for(var i=blocks.length-1;i>=0;i--){
                            var candidate=blocks[i],gap=line.bbox.y0-candidate.lastY1;
                            if(gap>Math.max(5,candidate.lastLineHeight*.9))continue;
                            var center=(line.bbox.x0+line.bbox.x1)/2;
                            var candidateCenter=(candidate.bbox.x0+candidate.bbox.x1)/2;
                            var overlap=Math.min(line.bbox.x1,candidate.bbox.x1)-Math.max(line.bbox.x0,candidate.bbox.x0);
                            if(gap>=-Math.max(3,Math.min(lineHeight,candidate.lastLineHeight)*.5)&&overlap>0&&
                                (Math.abs(line.bbox.x0-candidate.anchorX)<=20||Math.abs(center-candidateCenter)<=16)&&
                                lineHeight/candidate.lastLineHeight<1.8&&lineHeight/candidate.lastLineHeight>.55){
                                block=candidate;
                                break;
                            }
                        }
                        if(!block){
                            blocks.push({
                                text:line.text,bbox:{x0:line.bbox.x0,y0:line.bbox.y0,x1:line.bbox.x1,y1:line.bbox.y1},
                                confidence:line.confidence,lineCount:1,anchorX:line.bbox.x0,
                                lastY1:line.bbox.y1,lastLineHeight:lineHeight,refined:line.refined
                            });
                            return;
                        }
                        block.text+=' '+line.text;
                        block.bbox.x0=Math.min(block.bbox.x0,line.bbox.x0);
                        block.bbox.y0=Math.min(block.bbox.y0,line.bbox.y0);
                        block.bbox.x1=Math.max(block.bbox.x1,line.bbox.x1);
                        block.bbox.y1=Math.max(block.bbox.y1,line.bbox.y1);
                        block.confidence=(block.confidence*block.lineCount+line.confidence)/(block.lineCount+1);
                        block.lineCount++;
                        block.lastY1=line.bbox.y1;
                        block.lastLineHeight=lineHeight;
                        block.refined=block.refined||line.refined;
                    });
                    lines=blocks.map(function(block){
                        return {text:block.text,bbox:block.bbox,confidence:block.confidence,lineCount:block.lineCount,refined:block.refined};
                    });
                    lines=lines.concat(solidLines).filter(function(line){
                        var words=(line.text.match(/[A-Za-z]{2,}/g)||[]);
                        var codeLike=/^[-+]|[$=_<>]|[A-Za-z0-9]*_[A-Za-z0-9_]+|[A-Za-z]+[0-9]+|(?:model|part|joint|motion)[ ]+[0-9]+|[&|]/i.test(line.text)||
                            /^(?:undo[ ]+(?:begin|end)|macro[ ]+(?:read|end))\\b/i.test(line.text)||
                            /\\b(?:file|dataset)[ ]+(?:tir|adm|rdf)\\b/i.test(line.text)||
                            (line.text.includes(':')&&!/^Step[ ]+[0-9]+:/i.test(line.text))||line.text.includes(String.fromCharCode(92));
                        var last=line.text.trim().slice(-1);
                        var endsLikeCode=['-','+','/','*','&','|',String.fromCharCode(92),':'].includes(last);
                        if(/^[A-Z0-9 +/.,()-]+$/.test(line.text.trim()))return false;
                        if(words.length>=12&&/\\b(the|this|because|we|you)\\b/i.test(line.text))codeLike=false;
                        if(/^(?:km|mm|cm|m|mi)[ ]*\\/[ ]*(?:hr|h|s|sec|hour)$/i.test(line.text.trim()))return false;
                        return line.text&&(words.length>=2||line.solid||/^(?:build|solve|modeling|simulation|results|addendum|dedendum|clearance[.]?)$/i.test(line.text.trim()))&&
                            !codeLike&&!endsLikeCode&&/[A-Za-z]/.test(line.text)&&
                            line.confidence>=(line.solid?65:(line.refined?75:85))&&
                            (line.bbox.y1-line.bbox.y0)>=8&&
                            (line.bbox.x1-line.bbox.x0)<=img.naturalWidth*.6&&
                            line.text.trim().length<=600&&line.bbox&&line.bbox.x0>=0&&line.bbox.y0>=0;
                    }).slice(0,100);
                    lines=lines.filter(function(line,index){
                        return !lines.some(function(other,otherIndex){
                            if(otherIndex===index)return false;
                            var normalize=function(text){return text.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();};
                            var currentText=normalize(line.text),otherText=normalize(other.text);
                            if(otherText===currentText&&otherIndex>index)return false;
                            if(otherText.length<currentText.length)return false;
                            var words=currentText.split(' '),otherWords=otherText.split(' ');
                            var shared=words.filter(function(word){return otherWords.includes(word);}).length;
                            if(!otherText.includes(currentText)&&shared/Math.max(1,words.length)<.8)return false;
                            if(otherText.length===currentText.length&&otherIndex>index)return false;
                            var box=line.bbox,large=other.bbox;
                            var overlap=Math.max(0,Math.min(box.x1,large.x1)-Math.max(box.x0,large.x0))*
                                Math.max(0,Math.min(box.y1,large.y1)-Math.max(box.y0,large.y0));
                            return overlap/Math.max(1,(box.x1-box.x0)*(box.y1-box.y0))>.6;
                        });
                    });
                    if(!lines.length){
                        img.setAttribute('data-aht-image-state','empty');
                        return;
                    }
                    setImageStatus('正在翻译识别出的图片文字…');
                    return fetch('/__aht/translate',{
                        method:'POST',headers:{'Content-Type':'application/json'},
                        body:JSON.stringify({texts:lines.map(function(line){return line.text.replace(/\\s+/g,' ').trim();})})
                    }).then(function(response){
                        return response.json().then(function(data){
                            if(!response.ok)throw new Error(data.error||'图片翻译失败');
                            return data.translations;
                        });
                    }).then(function(translations){
                        lines.forEach(function(line,index){
                            var key=line.text.toLowerCase().replace(/[{}]/g,function(value){return value==='{'?'(':')';});
                            if(diagramTerms[key])translations[index]=diagramTerms[key];
                        });
                        img.__ahtTranslation={lines:lines,translations:translations};
                        placeTranslations(img,layer,lines,translations);
                        img.setAttribute('data-aht-image-state','done');
                        translatedImages++;
                    });
                };
                return retryLowConfidence(0).then(function(){return readColumn(0);}).then(function(){return readCallout(0);})
                    .then(function(){return readSparseNotes(0);}).then(processLines);
            }).catch(function(){
                img.setAttribute('data-aht-image-state','error');
                layer.textContent='图片翻译失败，点击重试';
                layer.style.cssText='position:absolute;left:4px;top:4px;padding:4px 8px;background:#fff;'+
                    'color:#b42318;font:12px \"Microsoft YaHei\",sans-serif;cursor:pointer;pointer-events:auto;';
                layer.onclick=function(){
                    img.removeAttribute('data-aht-image-state');
                    layer.onclick=null;
                    translateImage(img);
                };
            }).then(function(){
                activeOcr--;
                completedOcr++;
                if(!activeOcr){
                    setImageStatus(translatedImages?
                        '已翻译 '+translatedImages+' 张图片；低清文字可能未识别':
                        '已检查 '+completedOcr+' 张图片；未发现可识别英文');
                }
            });
        };
        var translateImage=function(img){
            if(img.getAttribute('data-aht-image-state')||!img.complete||!img.naturalWidth||
                img.naturalWidth<100||img.naturalHeight<55)return;
            img.setAttribute('data-aht-image-state','queued');
            imageQueue=imageQueue.catch(function(){}).then(function(){
                img.removeAttribute('data-aht-image-state');
                return processImage(img);
            });
        };
        var imageObserver=null;
        if(typeof IntersectionObserver==='function'){
            imageObserver=new IntersectionObserver(function(entries){
                entries.forEach(function(entry){
                    if(entry.isIntersecting){
                        translateImage(entry.target);
                        imageObserver.unobserve(entry.target);
                    }
                });
            },{root:right,rootMargin:'100% 0px'});
            rightInner.querySelectorAll('img').forEach(function(img){
                if(img.complete)imageObserver.observe(img);
                else img.addEventListener('load',function(){imageObserver.observe(img);},{once:true});
            });
        }else{
            rightInner.querySelectorAll('img').forEach(translateImage);
        }

        // === 给两侧 DOM 树中所有元素打索引（DFS 序，两侧完全一致） ===
        var indexAll=function(root){
            var i=0;
            (function walk(el){
                if(el.nodeType===1){el.setAttribute('data-tr-i',i++);}
                for(var c=el.firstChild;c;c=c.nextSibling){walk(c);}
            })(root);
        };
        indexAll(leftInner);
        indexAll(rightInner);

        // Adams may attach legacy onclick handlers or rewrite hrefs after this
        // reader is built. Keep each visible link's authored destination.
        var originalLinkHrefs=new WeakMap();
        var leftAnchorTargets=new Map(),rightAnchorTargets=new Map();
        [leftInner,rightInner].forEach(function(root){
            root.querySelectorAll('a[href]').forEach(function(link){
                originalLinkHrefs.set(link,link.getAttribute('href'));
            });
        });
        leftInner.querySelectorAll('[id]').forEach(function(node){
            if(!leftAnchorTargets.has(node.id))leftAnchorTargets.set(node.id,node);
        });
        rightInner.querySelectorAll('[id]').forEach(function(node){
            if(!rightAnchorTargets.has(node.id))rightAnchorTargets.set(node.id,node);
        });

        // === 给左栏所有子元素标记不可翻译（兼容有道/Google/Edge 等翻译插件） ===
        (function markNoTranslate(el){
            if(el.nodeType===1){el.setAttribute('translate','no');el.classList.add('notranslate');}
            for(var c=el.firstChild;c;c=c.nextSibling){markNoTranslate(c);}
        })(leftInner);

        // === 保留原始页面的 hash 锚点定位 ===
        if(location.hash){
            var hashId=decodeHash(location.hash);
            var hashTarget=document.getElementById(hashId);
            if(hashTarget){
                setTimeout(function(){
                    var tr=hashTarget.getBoundingClientRect();
                    var lr=left.getBoundingClientRect();
                    left.scrollTop=tr.top-lr.top+left.scrollTop-100;
                    // 同步右栏
                    var lm=left.scrollHeight-left.clientHeight;
                    var rm=right.scrollHeight-right.clientHeight;
                    if(lm>0)right.scrollTop=(left.scrollTop/lm)*(rm>0?rm:0);
                },100);
            }
        }

        // === 滚动同步（百分比映射，长文本对齐一致）===
        var syncing=false;

        left.addEventListener('scroll',function(){
            if(syncing)return;
            syncing=true;
            var lm=left.scrollHeight-left.clientHeight;
            var rm=right.scrollHeight-right.clientHeight;
            if(lm>0)right.scrollTop=(left.scrollTop/lm)*(rm>0?rm:0);
            syncing=false;
        },{passive:true});

        right.addEventListener('scroll',function(){
            if(syncing)return;
            syncing=true;
            var lm=left.scrollHeight-left.clientHeight;
            var rm=right.scrollHeight-right.clientHeight;
            if(rm>0)left.scrollTop=(right.scrollTop/rm)*(lm>0?lm:0);
            syncing=false;
        },{passive:true});

        // === 滚动穿透：一侧到底后，滚轮继续传递给对侧 ===
        left.addEventListener('wheel',function(e){
            if(e.deltaY>0&&left.scrollTop>=left.scrollHeight-left.clientHeight-1){
                syncing=true;
                var rm=right.scrollHeight-right.clientHeight;
                right.scrollTop=Math.min(right.scrollTop+e.deltaY,rm);
                requestAnimationFrame(function(){syncing=false;});
            }else if(e.deltaY<0&&left.scrollTop<=0){
                syncing=true;
                right.scrollTop=Math.max(right.scrollTop+e.deltaY,0);
                requestAnimationFrame(function(){syncing=false;});
            }
        },{passive:true});

        right.addEventListener('wheel',function(e){
            if(e.deltaY>0&&right.scrollTop>=right.scrollHeight-right.clientHeight-1){
                syncing=true;
                var lm=left.scrollHeight-left.clientHeight;
                left.scrollTop=Math.min(left.scrollTop+e.deltaY,lm);
                requestAnimationFrame(function(){syncing=false;});
            }else if(e.deltaY<0&&right.scrollTop<=0){
                syncing=true;
                left.scrollTop=Math.max(left.scrollTop+e.deltaY,0);
                requestAnimationFrame(function(){syncing=false;});
            }
        },{passive:true});

        function handleLinkClick(e){
            var targetNode=e.target&&e.target.nodeType===1?e.target:e.target&&e.target.parentElement;
            var a=targetNode&&targetNode.closest?targetNode.closest('a'):null;
            if(!a)return;
            if(e.button!==0||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;
            var rawHref=originalLinkHrefs.has(a)?originalLinkHrefs.get(a):a.getAttribute('href');
            if(!rawHref||rawHref==='#'||rawHref.startsWith('javascript:'))return;

            var resolved;
            try{resolved=new URL(rawHref,location.href);}catch(_){return;}
            var isSamePage=(resolved.origin===location.origin&&
                            resolved.pathname===location.pathname&&
                            resolved.search===location.search);
            if(resolved.origin===location.origin&&resolved.pathname===location.pathname&&
               resolved.search==='')isSamePage=true;

            if(isSamePage||rawHref.charAt(0)==='#'){
                var id=decodeHash(resolved.hash);
                if(id){
                    var leftTarget=leftAnchorTargets.get(id);
                    var rightTarget=rightAnchorTargets.get(id);
                    var pane=leftTarget?left:(rightTarget?right:null);
                    var anchorTarget=leftTarget||rightTarget;
                    if(anchorTarget){
                        e.preventDefault();
                        e.stopPropagation();
                        if(e.stopImmediatePropagation)e.stopImmediatePropagation();
                        var paneRect=pane.getBoundingClientRect();
                        var targetRect=anchorTarget.getBoundingClientRect();
                        pane.scrollTo({top:pane.scrollTop+targetRect.top-paneRect.top,behavior:'instant'});
                        return;
                    }
                }
                // If the target is outside the extracted help content, let
                // the browser perform its normal same-document anchor action.
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            if(e.stopImmediatePropagation)e.stopImmediatePropagation();
            if(resolved.origin===location.origin&&/\\.html?$/i.test(resolved.pathname)){
                resolved.searchParams.set('__reader','1');
            }
            window.open(resolved.href,'_blank');
        }
        function decodeHash(hash){
            try{return decodeURIComponent(hash.replace(/^#/,''));}
            catch(_){return hash.replace(/^#/,'');}
        }
        // Capture before Adams' legacy target onclick handlers can intercept
        // navigation from either bilingual column.
        document.addEventListener('click',handleLinkClick,true);

        document.title='Bilingual Reader - '+(contentEl?contentEl.querySelector('h1,h2,h3')?contentEl.querySelector('h1,h2,h3').textContent:'':'');
        return;
    }

    // === NORMAL MODE: mark nav as translate="no" ===
    var skipIds=['menu_content','menu_frame','menu_backdrop','toolbar_div',
        'header_div','footer_div','panels','toc','index','nav_buttons_div',
        'back_to_top','lightbox_background','parcels','modal_container',
        'unsupported_browser_container','progress','noscript_padding',
        'noscript_warning','search_div','search_title','search_iframe',
        'wwconnect_header','page_dates','dropdown_button_container'];
    for(var i=0;i<skipIds.length;i++){
        var el=document.getElementById(skipIds[i]);
        if(el)el.setAttribute('translate','no');
    }
    var crumbs=document.querySelector('.ww_skin_breadcrumbs');
    if(crumbs)crumbs.setAttribute('translate','no');
    var toolbar=document.querySelector('.ww_skin_page_toolbar');
    if(toolbar)toolbar.setAttribute('translate','no');

    // Check if this is a content page
    var contentEl=document.getElementById('page_content')||
                   document.getElementById('ww_content_container');
    if(!contentEl)return;
    // NOTE: intentionally no text-length guard here. The reader UI used to be
    // injected inline (~15 KB of script text) and script text counts towards
    // document.body.textContent, so the old "< 5000 characters" check was always
    // satisfied and never filtered anything. Now that the UI is an external file
    // that text is no longer in the page, so the guard is dropped to keep the
    // buttons on every content page - exactly the behaviour before this change.

    // Target the top window so position:fixed works relative to browser viewport
    var topWin=window.top||window;
    var topDoc=topWin.document;

    // Inject styles into top window (so overlay renders correctly there)
    if(!topDoc.getElementById('_tr_styles')){
        var topStyle=topDoc.createElement('style');
        topStyle.id='_tr_styles';
        topStyle.textContent=
        '._tr_overlay{position:fixed;top:0;left:0;width:100%;height:100%;z-index:2147483640;'+
        'background:rgba(0,0,0,0.5);display:flex;align-items:center;justify-content:center}'+
        '._tr_reader{position:relative;width:90%;max-width:900px;height:85%;background:#fff;'+
        'border-radius:8px;box-shadow:0 8px 40px rgba(0,0,0,0.3);display:flex;flex-direction:column;overflow:hidden}'+
        '._tr_reader_head{display:flex;align-items:center;justify-content:space-between;padding:12px 20px;'+
        'border-bottom:1px solid #e0e0e0;background:#fafafa;flex-shrink:0}'+
        '._tr_reader_title{font-size:16px;font-weight:600;color:#333;font-family:"Microsoft YaHei",sans-serif}'+
        '._tr_reader_close{cursor:pointer;font-size:22px;color:#888;line-height:1;padding:0 4px}'+
        '._tr_reader_close:hover{color:#333}'+
        '._tr_reader_body{flex:1;overflow-y:auto;padding:24px 32px;color:#222;background:#fff}'+
        '._tr_reader_body *{max-width:100%!important;box-sizing:border-box}'+
        '._tr_reader_body table{width:100%!important}'+
        '._tr_reader_body img{max-width:100%!important;height:auto!important}';
        topDoc.head.appendChild(topStyle);
    }

    // Remove any previous buttons (when navigating between pages in iframe)
    var oldDual=topDoc.getElementById('_tr_dual_btn');
    if(oldDual)oldDual.remove();
    var oldRead=topDoc.getElementById('_tr_read_btn');
    if(oldRead)oldRead.remove();

    // Shared button base — matches Adams help blue/corporate theme
    var btnBase='position:fixed;right:24px;z-index:2147483646;'+
        'min-width:96px;padding:10px 22px;border-radius:8px;'+
        'font-size:14px;font-weight:500;font-family:"Microsoft YaHei","Segoe UI",sans-serif;'+
        'cursor:pointer;text-align:center;line-height:1.5;white-space:nowrap;'+
        'transition:all 0.2s;border:none;margin:0;color:#fff;';

    // Dual View — primary, Adams blue
    var dualBtn=topDoc.createElement('button');
    dualBtn.type='button';
    dualBtn.id='_tr_dual_btn';
    dualBtn.style.cssText=btnBase+'bottom:80px;'+
        'background:#106ebe;box-shadow:0 2px 8px rgba(16,110,190,0.3);';
    dualBtn.textContent='对照翻译';
    dualBtn.onmouseover=function(){dualBtn.style.background='#0e5fa5';dualBtn.style.boxShadow='0 4px 14px rgba(16,110,190,0.4)'};
    dualBtn.onmouseout=function(){dualBtn.style.background='#106ebe';dualBtn.style.boxShadow='0 2px 8px rgba(16,110,190,0.3)'};
    dualBtn.onclick=function(){
        var url=new URL(location.href);
        url.searchParams.set('__reader','1');
        topWin.open(url.href,'_blank');
    };
    topDoc.body.appendChild(dualBtn);

    // Reading Mode — secondary, muted blue-gray
    var readBtn=topDoc.createElement('button');
    readBtn.type='button';
    readBtn.id='_tr_read_btn';
    readBtn.style.cssText=btnBase+'bottom:142px;'+
        'background:#5c7a92;box-shadow:0 2px 8px rgba(0,0,0,0.12);';
    readBtn.textContent='阅读模式';
    readBtn.onmouseover=function(){readBtn.style.background='#4a6378';readBtn.style.boxShadow='0 4px 14px rgba(0,0,0,0.18)'};
    readBtn.onmouseout=function(){readBtn.style.background='#5c7a92';readBtn.style.boxShadow='0 2px 8px rgba(0,0,0,0.12)'};
    topDoc.body.appendChild(readBtn);

    window.addEventListener('beforeunload',function(){
        if(activeOverlay)activeOverlay.remove();
        topDoc.removeEventListener('keydown',onReaderKey);
        if(dualBtn.parentNode)dualBtn.remove();
        if(readBtn.parentNode)readBtn.remove();
    });

    var readerOpen=false;
    var activeOverlay=null;
    var closeActiveReader=null;
    function onReaderKey(e){
        if(e.key==='Escape'&&closeActiveReader)closeActiveReader();
    }

    readBtn.onclick=function(){
        if(readerOpen)return;
        readerOpen=true;
        readBtn.textContent='已开启';
        readBtn.style.background='#3b755f';
        readBtn.style.boxShadow='0 2px 8px rgba(59,117,95,0.3)';

        var content=contentEl.innerHTML;
        if(!content||content.trim().length<50){
            content='<p style="color:#999;text-align:center;padding:40px">Content loading, please retry</p>';
        }

        var overlay=topDoc.createElement('div');
        overlay.className='_tr_overlay';
        activeOverlay=overlay;

        var reader=topDoc.createElement('div');
        reader.className='_tr_reader';
        reader.setAttribute('role','dialog');
        reader.setAttribute('aria-label','阅读模式');
        reader.setAttribute('aria-modal','true');

        var head=topDoc.createElement('div');
        head.className='_tr_reader_head';
        head.innerHTML='<span class="_tr_reader_title">Reading Mode</span>'
            +'<div style="display:flex;align-items:center;gap:12px">'
            +'<button type="button" id="_tr_fs" style="cursor:pointer;font-size:16px;color:#888;padding:2px 6px" title="Fullscreen" aria-label="全屏">&#9974;</button>'
            +'<button type="button" class="_tr_reader_close" aria-label="关闭阅读模式">&times;</button>'
            +'</div>';

        var body=topDoc.createElement('div');
        body.className='_tr_reader_body';
        var template=document.createElement('template');
        template.innerHTML=content;
        var resolveUrls=function(selector,attribute){
            template.content.querySelectorAll(selector).forEach(function(el){
                var value=el.getAttribute(attribute);
                if(!value)return;
                try{el.setAttribute(attribute,new URL(value,contentEl.baseURI).href);}
                catch(_){/* Leave malformed URLs alone. */}
            });
        };
        resolveUrls('a[href],area[href]','href');
        resolveUrls('img[src],source[src],audio[src],video[src]','src');
        resolveUrls('video[poster]','poster');
        body.appendChild(topDoc.importNode(template.content,true));

        reader.appendChild(head);
        reader.appendChild(body);
        overlay.appendChild(reader);
        topDoc.body.appendChild(overlay);

        head.querySelector('._tr_reader_close').onclick=closeReader;
        head.querySelector('._tr_reader_close').focus();
        closeActiveReader=closeReader;
        topDoc.addEventListener('keydown',onReaderKey);
        head.querySelector('#_tr_fs').onclick=function(){
            if(topDoc.fullscreenElement)topDoc.exitFullscreen();
            else reader.requestFullscreen();
        };
        overlay.onclick=function(e){
            if(e.target===overlay)closeReader();
        };

        function closeReader(){
            overlay.remove();
            activeOverlay=null;
            closeActiveReader=null;
            topDoc.removeEventListener('keydown',onReaderKey);
            readerOpen=false;
            readBtn.textContent='阅读模式';
            readBtn.style.background='#5c7a92';
            readBtn.style.boxShadow='0 2px 8px rgba(0,0,0,0.12)';
            readBtn.focus();
        }
    }
})();
</script>
`;

module.exports = { SNIPPET, HINT, READER_LOADER };
