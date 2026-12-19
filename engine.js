/* Gestionnaire de fichiers ASEI — XLSX processing, offline, no network. */
(function(g){
'use strict';
const X=g.xml2js?g:(typeof require==='function'?require('xml-js'):null);
const enc=new TextEncoder(), dec=new TextDecoder('utf-8'), clone=x=>JSON.parse(JSON.stringify(x));
const fail=m=>{throw new Error(m)};
const MAX=128*1024*1024;
const crcTable=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0});
function crc(b){let c=0xffffffff;for(let v of b)c=crcTable[(c^v)&255]^(c>>>8);return (c^0xffffffff)>>>0}
function v(b){return new DataView(b.buffer,b.byteOffset,b.byteLength)}
function bytes(x){return x instanceof Uint8Array?x:new Uint8Array(x)}
function join(arr){let len=arr.reduce((s,b)=>s+b.length,0);if(len>MAX*3)fail('Classeur trop volumineux');let out=new Uint8Array(len),i=0;for(let b of arr){out.set(b,i);i+=b.length}return out}
async function trans(b,kind){let stream;try{stream=kind==='inflate'?new DecompressionStream('deflate-raw'):new CompressionStream('deflate-raw')}catch{fail('Moteur ZIP indisponible : actualise Chrome, Vivaldi ou Android System WebView.')}return new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(stream)).arrayBuffer())}
class Zip {
 constructor(raw){
  this.raw=bytes(raw);this.entries=new Map();this.updated=new Map();let d=v(this.raw),i=this.raw.length-22;
  if(i<0)fail('Fichier XLSX invalide');for(;i>=Math.max(0,this.raw.length-65557);i--)if(d.getUint32(i,true)===0x06054b50&&i+22+d.getUint16(i+20,true)===this.raw.length)break;
  if(i<Math.max(0,this.raw.length-65557))fail('Archive ZIP illisible');
  let n=d.getUint16(i+10,true),off=d.getUint32(i+16,true);if(n===65535||d.getUint16(i+4,true)!==0||d.getUint16(i+6,true)!==0)fail('ZIP64 ou archive multi-volume non pris en charge');
  let total=0;for(let j=0;j<n;j++){if(off+46>this.raw.length||d.getUint32(off,true)!==0x02014b50)fail('Répertoire ZIP invalide');let flags=d.getUint16(off+8,true),method=d.getUint16(off+10,true),sum=d.getUint32(off+16,true),size=d.getUint32(off+20,true),un=d.getUint32(off+24,true),nl=d.getUint16(off+28,true),el=d.getUint16(off+30,true),cl=d.getUint16(off+32,true),at=d.getUint32(off+42,true);let name=dec.decode(this.raw.subarray(off+46,off+46+nl));off+=46+nl+el+cl;if(flags&1)fail('Classeur protégé par chiffrement ZIP');if(![0,8].includes(method))fail('Compression ZIP non prise en charge');if(name.startsWith('/')||name.split('/').includes('..')||this.entries.has(name))fail('Chemin ZIP invalide');if(at+30>this.raw.length||d.getUint32(at,true)!==0x04034b50)fail('En-tête ZIP invalide');let start=at+30+d.getUint16(at+26,true)+d.getUint16(at+28,true);if(start+size>this.raw.length||un>MAX||(total+=un)>MAX*3)fail('Taille ZIP invalide ou trop importante');this.entries.set(name,{method,sum,size:un,compressed:this.raw.subarray(start,start+size)});}
 }
 has(n){return this.updated.has(n)?this.updated.get(n)!==null:this.entries.has(n)}
 names(){return [...new Set([...this.entries.keys(),...this.updated.keys()])].filter(n=>this.has(n))}
 set(n,data){this.updated.set(n,typeof data==='string'?enc.encode(data):bytes(data))}
 del(n){this.updated.set(n,null)}
 async get(n){if(this.updated.has(n)){let b=this.updated.get(n);if(b===null)fail('Composant manquant : '+n);return b}let e=this.entries.get(n);if(!e)fail('Composant manquant : '+n);let b=e.method===0?e.compressed:await trans(e.compressed,'inflate');if(b.length!==e.size||crc(b)!==e.sum)fail('Intégrité ZIP incorrecte : '+n);return b}
 async text(n){return dec.decode(await this.get(n))}
 async pack(){
  let local=[],central=[],offset=0;for(let n of this.names()){let e=this.entries.get(n);if(this.updated.has(n)){let b=this.updated.get(n),c=await trans(b,'deflate');e={method:c.length<b.length?8:0,compressed:c.length<b.length?c:b,size:b.length,sum:crc(b)}}let name=enc.encode(n),h=new Uint8Array(30+name.length),d=v(h);d.setUint32(0,0x04034b50,true);d.setUint16(4,20,true);d.setUint16(6,0x800,true);d.setUint16(8,e.method,true);d.setUint16(12,33,true);d.setUint32(14,e.sum,true);d.setUint32(18,e.compressed.length,true);d.setUint32(22,e.size,true);d.setUint16(26,name.length,true);h.set(name,30);local.push(h,e.compressed);let c=new Uint8Array(46+name.length),q=v(c);q.setUint32(0,0x02014b50,true);q.setUint16(4,20,true);q.setUint16(6,20,true);q.setUint16(8,0x800,true);q.setUint16(10,e.method,true);q.setUint16(14,33,true);q.setUint32(16,e.sum,true);q.setUint32(20,e.compressed.length,true);q.setUint32(24,e.size,true);q.setUint16(28,name.length,true);q.setUint32(42,offset,true);c.set(name,46);central.push(c);offset+=h.length+e.compressed.length}
  let cd=join(central),end=new Uint8Array(22),d=v(end);d.setUint32(0,0x06054b50,true);d.setUint16(8,central.length,true);d.setUint16(10,central.length,true);d.setUint32(12,cd.length,true);d.setUint32(16,offset,true);return join([...local,cd,end])
 }
}
const opt={compact:false,ignoreDeclaration:false,ignoreComment:false,alwaysChildren:true,trim:false,captureSpacesBetweenElements:true};
function parse(s){if(/<!DOCTYPE|<!ENTITY/i.test(s))fail('XML non autorisé dans le classeur');try{return X.xml2js(s,opt)}catch(e){fail('XML Excel illisible : '+e.message)}}
function xml(d){return X.js2xml(d,{compact:false,spaces:0})}
const E=(name,attributes={},elements=[])=>({type:'element',name,attributes,elements});
const T=text=>({type:'text',text:String(text)});
const ln=n=>n?.name?.split(':').pop();
const els=(n,name)=> (n?.elements||[]).filter(e=>e.type==='element'&&(!name||ln(e)===name));
const child=(n,name)=>els(n,name)[0];
const attr=n=>n.attributes||(n.attributes={});
const root=d=>els(d)[0];
const txt=n=>(n?.elements||[]).map(e=>e.type==='text'||e.type==='cdata'?String(e.text??e.cdata??''):txt(e)).join('');
function add(n,e){(n.elements||=[]).push(e);return e}
function remove(n,e){n.elements=(n.elements||[]).filter(x=>x!==e)}
function replace(n,e,x){n.elements[n.elements.indexOf(e)]=x}
function walk(n,fn){if(n.type==='element')fn(n);for(let e of n.elements||[])if(e.type==='element')walk(e,fn)}
function ensure(n,name,before){let x=child(n,name);if(x)return x;x=E(name);let b=before&&child(n,before);if(b)n.elements.splice(n.elements.indexOf(b),0,x);else add(n,x);return x}
const folder=p=>p.slice(0,p.lastIndexOf('/')+1);
function resolve(base,path){if(path.startsWith('/'))return path.slice(1);let out=folder(base).split('/').filter(Boolean);for(let x of path.split('/'))if(x==='..')out.pop();else if(x&&x!=='.')out.push(x);return out.join('/')}
const relpath=p=>folder(p)+'_rels/'+p.split('/').pop()+'.rels';
const NSR='http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const NSC='application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml';
const normalize=x=>String(x??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ').trim();
const colnum=s=>{let n=0;if(!/^[A-Z]{1,3}$/.test(s))fail('Colonne invalide : '+s);for(let c of s)n=n*26+c.charCodeAt(0)-64;if(n>16384)fail('Colonne Excel hors limite');return n};
function colstr(n){let s='';for(;n>0;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s}
const pos=c=>{let m=/^([A-Z]+)(\d+)$/.exec(attr(c).r||'');if(!m)fail('Cellule sans référence');return [Number(m[2]),colnum(m[1])]};
const headerText=v=>v?.type==='s'?v.text:v?.value??'';
function simpleValue(c,ss){
 if(!c)return null;let a=attr(c),t=a.t||'n',val=child(c,'v'),f=child(c,'f');
 if(t==='s'){if(!val)return null;let k=Number(txt(val)),si=ss[k];if(!si)fail('Texte partagé Excel invalide');return {type:'s',text:els(si,'t').map(txt).join('')+els(si,'r').map(r=>txt(child(r,'t'))).join(''),rich:clone(si.elements||[])}} 
 if(t==='inlineStr'){let si=child(c,'is');if(!si)return null;return {type:'s',text:els(si,'t').map(txt).join('')+els(si,'r').map(r=>txt(child(r,'t'))).join(''),rich:clone(si.elements||[])}}
 if(f&&!val)fail('Formule sans résultat enregistré : '+a.r+'. Ouvre et enregistre le fichier dans Excel.');
 if(!val)return null;let value=txt(val);if(t==='str')return {type:'s',text:value};if(value==='')return null;return {type:t,value};
}
const nonempty=x=>x&&(x.type==='s'?x.text.trim()!=='':x.value!=='');
function put(c,value){
 c.elements=(c.elements||[]).filter(e=>!['v','f','is'].includes(ln(e)));
 delete attr(c).t;if(value==null)return;
 if(value.type==='s'){attr(c).t='inlineStr';add(c,E('is',{},value.rich||[E('t',{'xml:space':'preserve'},[T(value.text)])]))}
 else{if(value.type!=='n')attr(c).t=value.type;add(c,E('v',{},[T(value.value)]))}
}
class Book {
 static async open(data){let b=new Book();b.z=new Zip(data);b.wb=parse(await b.z.text('xl/workbook.xml'));b.rels=parse(await b.z.text('xl/_rels/workbook.xml.rels'));b.ct=parse(await b.z.text('[Content_Types].xml'));b.ss=b.z.has('xl/sharedStrings.xml')?els(root(parse(await b.z.text('xl/sharedStrings.xml'))),'si'):[];b.sheetNodes=els(child(root(b.wb),'sheets'),'sheet');b.date1904=['1','true'].includes(attr(child(root(b.wb),'workbookPr')||{}).date1904);b.cache=new Map();return b}
 names(){return this.sheetNodes.map(s=>attr(s).name)}
 sheetNode(name){let n=this.sheetNodes.find(s=>attr(s).name===name);if(!n)fail('Onglet introuvable : '+name);return n}
 relation(id){let n=els(root(this.rels),'Relationship').find(r=>attr(r).Id===id);if(!n)fail('Relation Excel introuvable');return n}
 path(name){return resolve('xl/workbook.xml',attr(this.relation(attr(this.sheetNode(name))['r:id'])).Target)}
 async sheet(name){if(!this.cache.has(name))this.cache.set(name,new Sheet(parse(await this.z.text(this.path(name))),this.ss));return this.cache.get(name)}
 storeSheet(name){let s=this.cache.get(name);if(s)this.z.set(this.path(name),xml(s.doc))}
}
class Sheet {
 constructor(doc,ss){this.doc=doc;this.node=root(doc);this.data=child(this.node,'sheetData');if(!this.data)fail('Onglet sans données');this.ss=ss;this.rows=new Map();for(let r of els(this.data,'row')){let n=Number(attr(r).r),cells=new Map();for(let c of els(r,'c')){let [rid,col]=pos(c);if(rid!==n)fail('Ligne Excel incohérente');cells.set(col,c)}this.rows.set(n,{node:r,cells})}}
 val(r,c){return simpleValue(this.rows.get(r)?.cells.get(c),this.ss)}
 headers(r=1){return [...(this.rows.get(r)?.cells||[])].sort((a,b)=>a[0]-b[0]).map(([c])=>({col:colstr(c),label:String(headerText(this.val(r,c)))})).filter(x=>x.label)}
 last(cols,start=2){let max=start-1;for(let [n,row] of this.rows){if(n<start)continue;for(let c of cols){let cell=row.cells.get(c);if(cell&&nonempty(simpleValue(cell,this.ss))){max=Math.max(max,n);break}}}return max}
 // A literal-only bound avoids prefilled formulas determining the proposed stock cutoff.
 lastLiteral(cols,start=2){let max=start-1;for(let [n,row] of this.rows)if(n>=start&&cols.some(c=>{let x=row.cells.get(c);return x&&!child(x,'f')&&nonempty(simpleValue(x,this.ss))}))max=Math.max(max,n);return max}
 cell(r,c,fallback){let row=this.rows.get(r);if(!row){row={node:E('row',{r:String(r)}),cells:new Map()};this.rows.set(r,row);add(this.data,row.node)}let x=row.cells.get(c);if(!x){let st=attr(fallback||{}).s;x=E('c',{r:colstr(c)+r,...(st!==undefined?{s:st}:{})});row.cells.set(c,x);add(row.node,x)}return x}
 finalize(){
  let rows=[...this.rows.entries()].sort((a,b)=>a[0]-b[0]);this.data.elements=rows.map(([n,r])=>{r.node.elements=[...r.cells.entries()].sort((a,b)=>a[0]-b[0]).map(x=>x[1]).concat(els(r.node).filter(x=>ln(x)!=='c'));delete attr(r.node).spans;return r.node});
  let maxr=1,maxc=1;for(let [n,r] of rows){if(r.cells.size){maxr=Math.max(maxr,n);for(let c of r.cells.keys())maxc=Math.max(maxc,c)}}let dimension=child(this.node,'dimension');if(dimension)attr(dimension).ref='A1:'+colstr(maxc)+maxr;
 }
}
const defaults={
 parc:{pairs:'C:A,H:B,I:C,J:D,K:E',srcStart:2,dstStart:2,srcHeaders:['Numéro GLPI','Type GLPI','Fabricant','Modèle GLPI','Numéro de série GLPI'],dstHeaders:['Numéro GLPI','Type GLPI','Fabricant','Modèle GLPI','Numéro de série GLPI']},
 users:{pairs:'B:A,C:B,D:C',srcStart:2,dstStart:2,srcHeaders:['Nom de famille','Prénom','E-mails'],dstHeaders:['Nom de famille','Prénom','E-mails']},
 stock:{pairs:Array.from({length:18},(_,i)=>colstr(i+1)+':'+colstr(i+1)).join(','),srcStart:2,dstStart:3,srcHeaders:['Date Entree','Type','DA SPIE','Ref cat','Modèle','Service TAG DELL','N° ASEI','Contrôle GLP/SCCM','Code etab','Etablissement','Date sortie','Code AD Site','Type','N°ASEI','Code Machine','Reference commande','Remarque','Gestion parc']}
};
function pairs(s){let p=String(s).toUpperCase().split(/[,;\n]+/).filter(x=>x.trim()).map(x=>{let m=/^\s*([A-Z]{1,3})\s*[:=>-]+\s*([A-Z]{1,3})\s*$/.exec(x);if(!m)fail('Correspondance invalide : '+x+' (exemple C:A)');return [colnum(m[1]),colnum(m[2])]});if(!p.length||new Set(p.map(x=>x[1])).size!==p.length)fail('Colonnes de destination vides ou en double');return p}
function range(n,min,max,label){n=Number(n);if(!Number.isInteger(n)||n<min||n>max)fail(label+' incorrecte');return n}
function normHeader(x){return normalize(x).replace(/[^a-z0-9]/g,'')}
function headerWarnings(src,dst,map,cfg,kind){
 let w=[],d=defaults[kind];let check=(actual,expected,side,col)=>{if(!actual||expected&&normHeader(actual)!==normHeader(expected))w.push(side+' '+colstr(col)+' : '+(actual||'(vide)')+(expected?' — attendu '+expected:''))};
 let dp=pairs(d.pairs);for(let [sc,dc] of map){
  let j=dp.findIndex(([a,b])=>a===sc&&b===dc);
  let sh=String(headerText(src.val(cfg.srcStart-1,sc))),dh=String(headerText(dst.val(kind==='stock'&&cfg.dstStart===3?1:cfg.dstStart-1,dc)));
  check(sh,j>=0?d.srcHeaders[j]:null,'Source',sc);check(dh,j>=0?d.dstHeaders?.[j]:null,'Destination',dc);
  if(j<0)w.push('Association personnalisée '+colstr(sc)+' → '+colstr(dc));
 }
 return [...new Set(w)];
}
function parseMerge(s){let m=/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(s);return m?[colnum(m[1]),Number(m[2]),colnum(m[3]),Number(m[4])]:null}
function inspectImport(src,dst,cfg,kind){
 let map=pairs(cfg.pairs);let start=range(cfg.srcStart,2,1048576,'Première ligne source'),dest=range(cfg.dstStart,2,1048576,'Première ligne destination');
 let last=cfg.last==null||cfg.last===''?src.last(map.map(x=>x[0]),start):range(cfg.last,start,1048576,'Dernière ligne');
 if(last<start)fail('Aucune donnée à importer');
 if(last-start+1>100000||dest+last-start>1048576)fail('Limite : 100 000 lignes par import');
 if(last>[...src.rows.keys()].reduce((a,b)=>Math.max(a,b),0))fail('Dernière ligne au-delà de la zone du classeur');
 let oldLast=dst.last(map.map(x=>x[1]),dest),newLast=dest+last-start;for(let m of els(child(dst.node,'mergeCells'),'mergeCell')){let box=parseMerge(attr(m).ref);if(box&&box[3]>=dest&&box[1]<=Math.max(newLast,oldLast)&&map.some(x=>x[1]>=box[0]&&x[1]<=box[2]))fail('Fusion de cellules dans la zone de destination : '+attr(m).ref)}
 let actual=0,errors=0,formulas=0;
 for(let r=start;r<=last;r++){let row=false;for(let [c] of map){let val=src.val(r,c);if(nonempty(val)){row=true;if(val.type==='e')errors++}if(child(src.rows.get(r)?.cells.get(c),'f'))formulas++}if(row)actual++}
 if(!actual)fail('Aucune valeur utile dans les lignes sélectionnées');
 return {map,start,dest,last,oldLast,newLast,actual,errors,formulas,warnings:headerWarnings(src,dst,map,{srcStart:start,dstStart:dest},kind)};
}
function updateFilter(sheet,oldLast,newLast,cols,dest){
 for(let f of els(sheet.node).filter(e=>['autoFilter','sortState'].includes(ln(e))))walk(f,n=>{
  if(!['autoFilter','sortState','sortCondition'].includes(ln(n)))return;let ref=attr(n).ref,m=/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(ref||'');
  if(m&&Number(m[4])>=dest&&Number(m[4])<=Math.max(oldLast,newLast)+2)attr(n).ref=m[1]+m[2]+':'+m[3]+Math.max(newLast,Number(m[2]));
 });
}
function applyImport(src,dst,p){
 let fallback=new Map(p.map.map(([,c])=>[c,[...dst.rows.entries()].filter(([n,r])=>n>=p.dest&&r.cells.has(c)).sort((a,b)=>a[0]-b[0]).at(-1)?.[1].cells.get(c)]));
 for(let r=p.dest;r<=Math.max(p.oldLast,p.newLast);r++)for(let [sc,dc] of p.map){
  let old=dst.rows.get(r)?.cells.get(dc),val=r<=p.newLast?src.val(p.start+r-p.dest,sc):null;
  if(old||val!=null){let cell=old||dst.cell(r,dc,fallback.get(dc));put(cell,val);if(p.numberFormat&&val?.type==='n')p.numberFormat(src.rows.get(p.start+r-p.dest)?.cells.get(sc),cell)}
 }
 updateFilter(dst,p.oldLast,p.newLast,p.map.map(x=>x[1]),p.dest);dst.finalize();
}
function themeSignature(d){let a=[];walk(root(d),n=>{if(ln(n)==='clrScheme')a.push(els(n).map(x=>[ln(x),attr(els(x)[0]||{}).lastClr||attr(els(x)[0]||{}).val]));if(['majorFont','minorFont'].includes(ln(n)))a.push(attr(child(n,'latin')||{}).typeface)});return JSON.stringify(a)}
function count(n){attr(n).count=String(els(n).length)}
function stable(n){return JSON.stringify(n,(k,x)=>k==='attributes'&&x?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x)}
function mergeStyles(dst,src){
 let d=root(dst),s=root(src),maps={};let df=ensure(d,'numFmts','fonts'),sf=child(s,'numFmts'),used=new Set(els(df).map(x=>Number(attr(x).numFmtId)));let fm=new Map();
 for(let n of els(sf,'numFmt')){let a=attr(n),existing=els(df,'numFmt').find(x=>attr(x).formatCode===a.formatCode),id;if(existing)id=Number(attr(existing).numFmtId);else{id=164;while(used.has(id))id++;used.add(id);let x=clone(n);attr(x).numFmtId=String(id);add(df,x)}fm.set(Number(a.numFmtId),id)}
 count(df);if(!els(df).length)remove(d,df);
 const remap=(x,key,dict)=>{let a=attr(x);if(a[key]!==undefined){let old=Number(a[key]);if(dict instanceof Map){if(dict.has(old))a[key]=String(dict.get(old));else if(old>=164)fail('Format numérique personnalisé introuvable')}else{if(dict[old]===undefined)fail('Style Excel invalide');a[key]=String(dict[old])}}};
 // Dedup styles by exact XML structure where possible.
 function append(name,transform){let section=ensure(d,name,name==='dxfs'?'tableStyles':null),source=child(s,name);let existing=new Map(els(section).map((x,i)=>[stable(x),i]));let result=[];for(let n of els(source)){let x=clone(n);transform?.(x);let key=stable(x),i=existing.get(key);if(i===undefined){i=els(section).length;add(section,x);existing.set(key,i)}result.push(i)}count(section);return result}
 for(let k of ['fonts','fills','borders'])maps[k]=append(k);
 const formatXf=x=>{for(let [k,width] of [['fontId','fonts'],['fillId','fills'],['borderId','borders']])remap(x,k,maps[width]);remap(x,'numFmtId',fm)};
 maps.cellStyleXfs=append('cellStyleXfs',formatXf);
 maps.cellXfs=append('cellXfs',x=>{formatXf(x);remap(x,'xfId',maps.cellStyleXfs)});
 let ds=ensure(d,'cellStyles','dxfs');for(let n of els(child(s,'cellStyles'))){let x=clone(n);remap(x,'xfId',maps.cellStyleXfs);let a=attr(x),match=els(ds).find(z=>attr(z).name===a.name);if(match&&attr(match).xfId===a.xfId)continue;if(match){let i=1,name=a.name;do{a.name=name+' import '+i++}while(els(ds).some(z=>attr(z).name===a.name));delete a.builtinId;delete a.customBuiltin}add(ds,x)}count(ds);
 maps.dxfs=append('dxfs',x=>walk(x,n=>{if(ln(n)==='numFmt')remap(n,'numFmtId',fm)}));
 return maps
}
function uniqueRid(rels){let used=new Set(els(root(rels),'Relationship').map(x=>attr(x).Id));let i=1;while(used.has('rId'+i))i++;return 'rId'+i}
function override(b,path,type){let ct=root(b.ct);if(!els(ct,'Override').some(x=>attr(x).PartName==='/'+path))add(ct,E('Override',{PartName:'/'+path,ContentType:type}))}
async function extendAppMetadata(target,oldNames,name){
 let path='docProps/app.xml';if(!target.z.has(path))return;let d=parse(await target.z.text(path)),r=root(d),h=child(child(r,'HeadingPairs'),'vector'),t=child(child(r,'TitlesOfParts'),'vector');if(!h||!t)return;
 let v=els(h,'variant'),titles=els(t);let n=child(v[1],'i4');if(!n||Number(txt(n))!==oldNames.length||!oldNames.every((x,i)=>txt(titles[i])===x))return;
 n.elements=[T(oldNames.length+1)];let prefix=titles[0]?.name||'vt:lpstr',next=titles[oldNames.length];if(next)t.elements.splice(t.elements.indexOf(next),0,E(prefix,{},[T(name)]));else add(t,E(prefix,{},[T(name)]));attr(t).size=String(els(t).length);target.z.set(path,xml(d))
}
async function duplicateSheet(target,source,name){
 if(!name||name.length>31||/[\[\]:*?\/\\]/.test(name))fail('Nom d’onglet non valide');
 let src=await source.sheet(name),doc=clone(src.doc),sh=root(doc);
 // External references and unsupported dependencies must not be copied blindly.
 if(els(sh).some(n=>['drawing','legacyDrawing','legacyDrawingHF','tableParts','oleObjects','controls','extLst','pivotTableParts','picture'].includes(ln(n))))fail('Cet onglet contient des objets Excel non pris en charge par la copie intégrale V1.0.');
 let fExternal=false, sheetRefs=new Set();walk(sh,n=>{if(ln(n)==='f'){let f=txt(n);if(/\[[^\]]+\]/.test(f))fExternal=true;for(let m of f.matchAll(/(?:'([^']+)'|([\w.]+))!/g))sheetRefs.add(m[1]||m[2]);}});if(fExternal)fail('Formule liée à un classeur externe : copie intégrale refusée.');
 for(let ref of sheetRefs)if(ref!==name&&!target.names().includes(ref))fail('Onglet référencé absent de la destination : '+ref);
 if(target.z.has('xl/theme/theme1.xml')&&source.z.has('xl/theme/theme1.xml')&&themeSignature(parse(await target.z.text('xl/theme/theme1.xml')))!==themeSignature(parse(await source.z.text('xl/theme/theme1.xml'))))fail('Thèmes Excel différents : copie intégrale bloquée pour conserver les couleurs.');
 let dstyle=parse(await target.z.text('xl/styles.xml')),sstyle=parse(await source.z.text('xl/styles.xml')),styles=mergeStyles(dstyle,sstyle);
 function remap(a,k,arr){if(a[k]!==undefined){let j=arr[Number(a[k])];if(j===undefined)fail('Indice de style introuvable');a[k]=String(j)}}
 walk(sh,n=>{let a=attr(n),l=ln(n);if(['row','c'].includes(l))remap(a,'s',styles.cellXfs);if(l==='col')remap(a,'style',styles.cellXfs);remap(a,'dxfId',styles.dxfs);if(l==='c'&&a.t==='s'){let val=simpleValue(n,source.ss);if(child(n,'f')){attr(n).t='str';let v=child(n,'v');v.elements=[T(val.text)]}else put(n,val)}});
 for(let view of els(child(sh,'sheetViews'),'sheetView'))delete attr(view).tabSelected;
 let destName=target.names().find(n=>normalize(n)===normalize(name));if(destName&&destName!==name)fail('Onglet homonyme dans le fichier général : '+destName);
 let destPath,idx,relsRoot=root(target.rels),sheetNodes=child(root(target.wb),'sheets');
 if(destName){idx=target.names().indexOf(name);destPath=target.path(name);let rp=relpath(destPath);if(target.z.has(rp)){let dr=parse(await target.z.text(rp));if(els(root(dr),'Relationship').some(r=>!attr(r).Type?.endsWith('/printerSettings')))fail('L’onglet existant possède des objets liés : remplacement refusé.');target.z.del(rp)}}
 else{await extendAppMetadata(target,target.names(),name);let i=1;while(target.z.has('xl/worksheets/sheet'+i+'.xml'))i++;destPath='xl/worksheets/sheet'+i+'.xml';let rid=uniqueRid(target.rels),sid=Math.max(0,...target.sheetNodes.map(n=>Number(attr(n).sheetId)))+1;let node=E('sheet',{name,sheetId:String(sid),'r:id':rid});add(sheetNodes,node);target.sheetNodes.push(node);idx=target.sheetNodes.length-1;add(relsRoot,E('Relationship',{Id:rid,Type:NSR+'worksheet',Target:destPath.replace(/^xl\//,'')}));override(target,destPath,NSC)}
 let srp=relpath(source.path(name));if(source.z.has(srp)){let rd=parse(await source.z.text(srp));for(let r of els(root(rd),'Relationship')){let a=attr(r);if(!a.Type?.endsWith('/printerSettings')||a.TargetMode==='External')fail('Relation d’onglet non prise en charge : '+a.Type);let srcPath=resolve(source.path(name),a.Target),i=1;while(target.z.has('xl/printerSettings/asei'+i+'.bin'))i++;let path='xl/printerSettings/asei'+i+'.bin';target.z.set(path,await source.z.get(srcPath));a.Target='../printerSettings/asei'+i+'.bin';if(!els(root(target.ct),'Default').some(x=>attr(x).Extension==='bin'))add(root(target.ct),E('Default',{Extension:'bin',ContentType:'application/vnd.openxmlformats-officedocument.spreadsheetml.printerSettings'}))}target.z.set(relpath(destPath),xml(rd))}
 let defs=child(root(target.wb),'definedNames');if(defs)for(let n of els(defs,'definedName'))if(Number(attr(n).localSheetId)===idx&&attr(n).localSheetId!==undefined)remove(defs,n);
 let sidx=source.names().indexOf(name);for(let n of els(child(root(source.wb),'definedNames'),'definedName'))if(attr(n).localSheetId!==undefined&&Number(attr(n).localSheetId)===sidx){let c=clone(n);attr(c).localSheetId=String(idx);defs=defs||ensure(root(target.wb),'definedNames','calcPr');add(defs,c)}
 target.z.set(destPath,xml(doc));target.z.set('xl/styles.xml',xml(dstyle));
}
function invalidateCalc(b){let rr=root(b.rels);for(let r of els(rr,'Relationship'))if(attr(r).Type?.endsWith('/calcChain')){let path=resolve('xl/workbook.xml',attr(r).Target);b.z.del(path);remove(rr,r);for(let n of els(root(b.ct),'Override'))if(attr(n).PartName==='/'+path)remove(root(b.ct),n)}let c=ensure(root(b.wb),'calcPr','extLst');Object.assign(attr(c),{fullCalcOnLoad:'1',forceFullCalc:'1'});b.z.set('xl/workbook.xml',xml(b.wb));b.z.set('xl/_rels/workbook.xml.rels',xml(b.rels));b.z.set('[Content_Types].xml',xml(b.ct))}
async function planImport(target,configs){
 let result=[],used=new Set();for(let cfg of configs){let {kind,book,sourceSheet,targetSheet}=cfg;if(!defaults[kind])fail('Type d’import inconnu');if(target===book||target.date1904!==book.date1904)fail('Système de dates Excel incompatible');if(used.has(targetSheet))fail('Deux imports visent le même onglet');used.add(targetSheet);let src=await book.sheet(sourceSheet),dst=await target.sheet(targetSheet);let p=inspectImport(src,dst,cfg,kind);result.push({...p,kind,sourceSheet,targetSheet,src,dst,book,copyWhole:kind==='stock'&&!!cfg.copyWhole})}
 for(let p of result)if(p.copyWhole&&([...used,'Gestion  Entrée','anc','utilisateur','Feuil1','Etab'].some(n=>normalize(n)===normalize(p.sourceSheet))))fail('L’onglet daté ne doit pas écraser un onglet d’importation');
 return result;
}
async function prepareFormats(target,p){
 let d=parse(await target.z.text('xl/styles.xml')),s=parse(await p.book.z.text('xl/styles.xml')),dr=root(d),sr=root(s),dx=child(dr,'cellXfs'),sx=els(child(sr,'cellXfs')),df=ensure(dr,'numFmts','fonts'),sf=els(child(sr,'numFmts')),formats=new Map(),cached=new Map();
 let used=new Set(els(df,'numFmt').map(n=>Number(attr(n).numFmtId)));
 function format(id){if(id<164)return id;if(formats.has(id))return formats.get(id);let q=sf.find(n=>Number(attr(n).numFmtId)===id);if(!q)fail('Format source absent');let same=els(df,'numFmt').find(n=>attr(n).formatCode===attr(q).formatCode),i;if(same)i=Number(attr(same).numFmtId);else{i=164;while(used.has(i))i++;used.add(i);let x=clone(q);attr(x).numFmtId=String(i);add(df,x)}formats.set(id,i);return i}
 p.numberFormat=(sourceCell,cell)=>{let a=attr(cell),did=Number(a.s||0),source=sx[Number(attr(sourceCell||{}).s||0)],base=els(dx)[did];if(!source||!base)fail('Format de cellule introuvable');let formatId=format(Number(attr(source).numFmtId||0));if(Number(attr(base).numFmtId||0)===formatId)return;let key=did+':'+formatId;if(!cached.has(key)){let x=clone(base);attr(x).numFmtId=String(formatId);attr(x).applyNumberFormat='1';let key2=stable(x),i=els(dx).findIndex(n=>stable(n)===key2);if(i<0){i=els(dx).length;add(dx,x)}cached.set(key,i)}a.s=String(cached.get(key));};
 return ()=>{count(dx);count(df);if(!els(df,'numFmt').length)remove(dr,df);target.z.set('xl/styles.xml',xml(d));delete p.numberFormat};
}
async function execute(target,plan,acceptWarnings=false){
 if(!plan.length)fail('Aucun import sélectionné');if(!acceptWarnings&&plan.some(p=>p.warnings.length||p.errors))fail('Vérifie les différences d’en-têtes ou les valeurs en erreur avant validation');
 for(let p of plan){let save=p.kind==='stock'?await prepareFormats(target,p):null;applyImport(p.src,p.dst,p);save?.();target.storeSheet(p.targetSheet)}
 for(let p of plan)if(p.copyWhole)await duplicateSheet(target,p.book,p.sourceSheet);
 invalidateCalc(target);return await target.z.pack();
}
const api={Zip,Book,defaults,normalize,pairs,colstr,colnum,planImport,execute,crc};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else g.ASEIEngine=api
})(typeof globalThis!=='undefined'?globalThis:this);
