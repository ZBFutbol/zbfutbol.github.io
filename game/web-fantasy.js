/* ---------- Fantasy ZB: mercat d'equips, lligues, alineacions i clàusules ----------
   La web llig en directe de Firestore i escriu només el que permeten les regles (perfil, pujes, alineació, ofertes).
   La resta (entrar a lligues, vendre, clàusules...) són peticions que el servidor fa cada 15 minuts. */
const FMODES={tercera:{name:"Tercera FFCV",cats:{tercera:{squad:13,lineup:11}}},ps:{name:"Primera + Segona FFCV",cats:{primera:{squad:5,lineup:4},segona:{squad:8,lineup:7}}}};
const FZONES={castello:"Castelló",valencia:"València",alacant:"Alacant"};
const FCLAUSE=2.5,FSELL=0.95,FSHIELD=0.5;
let FZ={uid:null,state:"loading",prof:undefined,leagues:[],cur:null,tab:"mercat",view:"lligues",msg:"",prices:{},main:{},rank:null,meta:null,members:[],listings:[],bids:{},lineup:null,offIn:[],offOut:[],ledger:[],subs:[],lsubs:[],pending:{},sel:{},rival:null,rkMode:"tercera",rkBy:"general"};
const fM=x=>(Math.round(x*10)/10).toFixed(1).replace(".",",")+" M";
const fT=id=>FZ.meta?.teams?.[id];
const fName=id=>fT(id)?.name||sh(id)||id;
const fCrest=id=>{const t=fT(id);return t?.crest?`<img class="cr" src="${esc(t.crest)}" alt="" loading="lazy">`:crest(id)};
const fPrice=id=>FZ.prices[id]?.price||0;
const fForm=id=>{const h=(fT(id)?.hist||[]).slice(-3);return h.length?Math.round(h.reduce((a,x)=>a+x[1],0)/h.length*10)/10:null};
const fChange=id=>{const h=FZ.prices[id]?.hist||[];return h.length>1?Math.round((h[h.length-1][1]-h[h.length-2][1])*10)/10:0};
const fCat=id=>fT(id)?.cat;
const fGroup=id=>{const t=fT(id);return t?`${CATN(t.cat)?.replace(" FFCV","")||t.cat} · G${(t.group||"").split("-")[1]||""}`:""};
const fLeague=()=>FZ.leagues.find(l=>l.id===FZ.cur);
const fMe=()=>FZ.members.find(m=>m.id===FZ.uid);
const fOwner=id=>FZ.members.find(m=>m.squad?.[id]);
const fClause=(id,own)=>Math.round(Math.max(fPrice(id)*FCLAUSE,own?.shield||0)*100)/100;

function fUnsub(list){list.forEach(f=>{try{f()}catch(e){}});list.length=0}
function fInit(){if(FZ.started)return;FZ.started=true;
  fetch("data/game/game.json").then(r=>r.json()).then(d=>{FZ.meta=d;fDraw()}).catch(()=>{});
  const go=()=>{const F=window.ZBFB;
    FZ.subs.push(F.doc("g_state/prices",d=>{FZ.prices=d?.teams||{};fDraw()}),F.doc("g_state/main",d=>{FZ.main=d||{};fDraw()}),F.doc("g_state/rank",d=>{FZ.rank=d;fDraw()}));
    F.onAuth(uid=>{FZ.uid=uid;FZ.prof=undefined;FZ.leagues=[];fUnsub(FZ.lsubs);FZ.state=uid?"on":"out";
      if(uid){FZ.lsubs.push(F.doc("g_profiles/"+uid,p=>{FZ.prof=p;fDraw()}),
        F.col("g_leagues",ls=>{FZ.leagues=ls.sort((a,b)=>a.created.localeCompare(b.created));if(!FZ.cur&&ls[0])fOpen(ls[0].id);fDraw()},["members","array-contains",uid]))}
      fDraw()})};
  if(window.ZBFB)go();else window.addEventListener("zbfb",go,{once:true});
  setTimeout(()=>{if(FZ.state==="loading"){FZ.state="fberr";fDraw()}},15000)}

let FLSUB=[];
function fOpen(id){FZ.cur=id;fUnsub(FLSUB);if(!id)return;const F=window.ZBFB,P="g_leagues/"+id,u=FZ.uid;
  FZ.members=[];FZ.listings=[];FZ.bids={};FZ.lineup=null;FZ.offIn=[];FZ.offOut=[];FZ.ledger=[];FZ.sel={};
  FLSUB.push(F.col(P+"/members",x=>{FZ.members=x;fDraw()}),
    F.col(P+"/listings",x=>{FZ.listings=x;fDraw()},["status","==","open"]),
    F.col(P+"/bids",x=>{FZ.bids=Object.fromEntries(x.map(b=>[b.listing,b]));fDraw()},["uid","==",u]),
    F.doc(P+"/lineups/"+u,x=>{FZ.lineup=x;fDraw()}),
    F.col(P+"/offers",x=>{FZ.offIn=x;fDraw()},["to","==",u]),
    F.col(P+"/offers",x=>{FZ.offOut=x;fDraw()},["from","==",u]),
    F.col(P+"/ledger",x=>{FZ.ledger=x.sort((a,b)=>(b.at||"").localeCompare(a.at||""));fDraw()},["uid","==",u]))}

async function fRequest(type,extra,okText){
  FZ.msg=L("Enviando…","Enviant…");fDraw();
  try{const id=await window.ZBFB.add("g_requests",{uid:FZ.uid,type,status:"pending",at:new Date().toISOString(),...extra});
    FZ.pending[id]={type,okText};FZ.msg=L("Hecho. El servidor lo aplica en unos minutos (como mucho 15).","Fet. El servidor ho aplica en uns minuts (com a molt 15).");
    const off=window.ZBFB.doc("g_requests/"+id,r=>{if(r&&r.status!=="pending"){FZ.msg=r.msg||"";delete FZ.pending[id];off();fDraw()}});
  }catch(e){FZ.msg=L("No se ha podido enviar. Revisa la conexión.","No s’ha pogut enviar. Revisa la connexió.")}
  fDraw()}

const fnorm=x=>(x||"").normalize("NFD").replace(/[̀-ͯ]/g,"").toLowerCase().replace(/[^a-z0-9]/g,"").replace(/0/g,"o").replace(/[1l]/g,"i").replace(/3/g,"e").replace(/4/g,"a").replace(/5/g,"s");
async function fCreateProfile(){const a=($("fal")?.value||"").trim().slice(0,20),z=$("fzn")?.value,f=$("ffv")?.value||"",k=fnorm(a);
  if(k.length<3){FZ.msg=L("El nombre necesita al menos 3 letras o números.","El nom necessita almenys 3 lletres o números.");return fDraw()}
  if(!FZONES[z]){FZ.msg=L("Elige tu zona.","Tria la teua zona.");return fDraw()}
  FZ.msg=L("Creando…","Creant…");fDraw();
  try{const F=window.ZBFB;await F.set("g_profiles/"+FZ.uid,{alias:a,key:k,zone:z,fav:f,created:new Date().toISOString()}).catch(async e=>{throw e});}
  catch(e){FZ.msg=L("Ese nombre, o uno casi igual, ya lo tiene otra persona.","Eixe nom, o un quasi igual, ja el té una altra persona.");return fDraw()}
  FZ.msg="";fDraw()}

function fTeamRow(id,right=""){const ch=fChange(id),fm=fForm(id);
  return `<li class="fz-team">${fCrest(id)}<span class="fz-tn"><b>${esc(fName(id))}</b><small>${esc(fGroup(id))}${fm!==null?` · ${L("forma","forma")} ${String(fm).replace(".",",")}`:""}${FZ.rank?.own?.[id]?` · ${FZ.rank.own[id]}% ${L("de las ligas","de les lligues")}`:""}</small></span><span class="fz-pr"><b>${fM(fPrice(id))}</b>${ch?`<small class="${ch>0?"up":"neg"}">${ch>0?"▲":"▼"} ${fM(Math.abs(ch))}</small>`:""}</span>${right}</li>`}

function fDraw(){if(route!=="joc")return;const V=$("v-joc");if(!V)return;fInit();
  const head=`<section class="chead jhd"><span class="pre2">Fantasy ZB</span><h1>${L("Ficha equipos, no jugadores","Fitxa equips, no jugadors")}</h1><p>${L("Compra y vende clubes de Primera, Segona y Tercera FFCV, alinea los tuyos cada jornada y suma con lo que pasa en el campo.","Compra i ven clubs de Primera, Segona i Tercera FFCV, alinea els teus cada jornada i suma amb el que passa al camp.")}</p></section>`;
  let body="";
  if(FZ.state==="loading")body=`<p class="anl">${L("Cargando…","Carregant…")}</p>`;
  else if(FZ.state==="fberr")body=`<div class="jempty"><b>${L("El juego no carga","El joc no carrega")}</b><p>${L("Revisa la conexión y vuelve a cargar la página.","Revisa la connexió i torna a carregar la pàgina.")}</p></div>`;
  else if(FZ.state==="out")body=`<div class="jempty"><b>${L("Entra con tu cuenta de Google para jugar","Entra amb el teu compte de Google per a jugar")}</b><p>${L("No mostramos tu correo ni tu nombre de Google: solo el nombre de usuario que elijas.","No mostrem el teu correu ni el teu nom de Google: només el nom d’usuari que tries.")}</p><button type="button" id="fgo" class="abtn jgo">${L("Entrar con Google","Entrar amb Google")}</button></div>${fRules()}`;
  else if(FZ.prof===undefined)body=`<p class="anl">${L("Cargando…","Carregant…")}</p>`;
  else if(!FZ.prof)body=fProfileForm();
  else body=fMain();
  V.innerHTML=head+`<section class="pan box jbody fz">${body}</section>`;
  fBind(V)}

function fProfileForm(){const opts=KEYS.map(k=>`<optgroup label="${esc(CATN(k))}">${(CATS[k]?.teams||[]).map(id=>`<option value="${id}">${esc(sh(id))}</option>`).join("")}</optgroup>`).join("");
  return `<h3 class="jh">${L("Crea tu usuario","Crea el teu usuari")}</h3><div class="jform">
   <label>${L("Nombre de usuario","Nom d’usuari")} <small class="jnote">${L("no se podrá cambiar","no es podrà canviar")}</small><input id="fal" maxlength="20" autocomplete="nickname"></label>
   <label>${L("Zona","Zona")}<select id="fzn"><option value="">${L("— Elige —","— Tria —")}</option>${Object.entries(FZONES).map(([k,v])=>`<option value="${k}">${v}</option>`).join("")}</select></label>
   <label>${L("Equipo favorito (opcional)","Equip favorit (opcional)")}<select id="ffv"><option value="">—</option>${opts}</select></label></div>
   <div class="jsave"><button type="button" id="fcp" class="abtn">${L("Crear usuario","Crear usuari")}</button><span class="anl">${esc(FZ.msg)}</span></div>`}

function fMain(){const L0=fLeague();
  const nav=`<div class="jtabs fz-nav">${[["lligues",L("Mis ligas","Les meues lligues")],...(L0?[["lliga",esc(L0.name)]]:[]),["general",L("Clasificaciones","Classificacions")],["normes",L("Normas","Normes")]].map(([k,l])=>`<button type="button" data-fv="${k}" aria-selected="${FZ.view===k}">${l}</button>`).join("")}</div>`;
  const msg=FZ.msg?`<p class="jmk on">${esc(FZ.msg)}</p>`:"";
  const v=FZ.view==="lliga"&&L0?fLeagueView(L0):FZ.view==="general"?fGeneral():FZ.view==="normes"?fRules():fLeagues();
  return `<p class="fz-hi">${L("Hola","Hola")}, <b>${esc(FZ.prof.alias)}</b> · ${FZONES[FZ.prof.zone]||""} <button type="button" id="fso" class="jso">${L("Cerrar sesión","Tancar sessió")}</button></p>${nav}${msg}${v}`}

function fLeagues(){
  const list=FZ.leagues.length?`<ol class="jrank">${FZ.leagues.map(l=>{const me=null;return `<li><span class="jn"><b>${esc(l.name)}</b><small>${FMODES[l.mode]?.name||l.mode} · ${l.members.length}/${l.max} ${L("usuarios","usuaris")} · ${L("código","codi")} <code>${esc(l.code)}</code></small></span><button type="button" class="abtn fz-sm" data-fl="${l.id}">${L("Entrar","Entrar")}</button></li>`}).join("")}</ol>`:`<p class="anl">${L("Todavía no estás en ninguna liga. Crea una e invita a tus amigos con el código, o entra en la de alguien.","Encara no estàs en cap lliga. Crea’n una i convida els teus amics amb el codi, o entra en la d’algú.")}</p>`;
  return `${list}<h4>${L("Crear una liga","Crear una lliga")}</h4><div class="jform"><label>${L("Nombre","Nom")}<input id="fln" maxlength="30"></label>
   <label>${L("Modo","Mode")}<select id="flm">${Object.entries(FMODES).map(([k,m])=>`<option value="${k}">${m.name}</option>`).join("")}</select></label></div>
   <div class="jsave"><button type="button" id="flc" class="abtn">${L("Crear liga","Crear lliga")}</button></div>
   <h4>${L("Entrar con un código","Entrar amb un codi")}</h4><div class="jform"><label>${L("Código de la liga","Codi de la lliga")}<input id="flj" maxlength="6" style="text-transform:uppercase"></label></div>
   <div class="jsave"><button type="button" id="flg" class="abtn">${L("Entrar","Entrar")}</button></div>
   <p class="anl">${L("Al entrar recibes una plantilla al azar de unos 200 M y 50 M para fichar.","En entrar reps una plantilla a l’atzar d’uns 200 M i 50 M per a fitxar.")}</p>`}

function fLeagueView(L0){const me=fMe();if(!me)return `<p class="anl">${L("Cargando la liga…","Carregant la lliga…")}</p>`;
  const locked=!!FZ.main.locked;const value=Object.keys(me.squad).reduce((a,id)=>a+fPrice(id),0);
  const stat=`<div class="jstat"><div class="t"><b>${fM(me.cash)}</b><span>${L("Saldo","Saldo")}</span></div><div><b>${fM(value)}</b><span>${L("Valor plantilla","Valor plantilla")}</span></div><div><b>${me.pts||0}</b><span>${L("Puntos","Punts")}</span></div><div><b>${[...FZ.members].sort((a,b)=>(b.pts||0)-(a.pts||0)).findIndex(m=>m.id===FZ.uid)+1}º</b><span>${L("de","de")} ${FZ.members.length}</span></div></div>
   <p class="jmk ${locked?"off":"on"}">${locked?L("Jornada en juego: mercado y alineaciones cerrados hasta que se calculen los puntos.","Jornada en joc: mercat i alineacions tancats fins que es calculen els punts."):L("Mercado abierto. Las alineaciones se cierran con el primer partido del fin de semana.","Mercat obert. Les alineacions es tanquen amb el primer partit del cap de setmana.")}${me.cash<0?" "+L("Tienes saldo negativo: si no lo arreglas antes del cierre, esta jornada no puntúas.","Tens saldo negatiu: si no ho arregles abans del tancament, esta jornada no puntues."):""}</p>`;
  const tabs=[["mercat",L("Mercado","Mercat")],["plantilla",L("Plantilla","Plantilla")],["alineacio",L("Alineación","Alineació")],["lliga",L("Clasificación","Classificació")],["ofertes",L("Ofertas","Ofertes")+(FZ.offIn.filter(o=>o.status==="open").length?` (${FZ.offIn.filter(o=>o.status==="open").length})`:"")],["moviments",L("Movimientos","Moviments")]];
  const t=`<div class="jlg">${tabs.map(([k,l])=>`<button type="button" data-ft="${k}" aria-pressed="${FZ.tab===k}">${l}</button>`).join("")}</div>`;
  const b=FZ.tab==="plantilla"?fSquad(me,L0,locked):FZ.tab==="alineacio"?fLineup(me,L0,locked):FZ.tab==="lliga"?fTable(L0):FZ.tab==="ofertes"?fOffers():FZ.tab==="moviments"?fLedger():fMarket(me,L0,locked);
  return stat+t+b}

function fMarket(me,L0,locked){const cats=Object.keys(FMODES[L0.mode].cats);
  const ls=[...FZ.listings].sort((a,b)=>fPrice(b.team)-fPrice(a.team));
  const closes=ls[0]?.closes?L(`Las pujas se resuelven el ${ls[0].closes.slice(8,10)}/${ls[0].closes.slice(5,7)} a las 9:00.`,`Les pujes es resolen el ${ls[0].closes.slice(8,10)}/${ls[0].closes.slice(5,7)} a les 9:00.`):"";
  const rows=ls.length?`<ol class="jlog fz-list">${ls.map(li=>{const my=FZ.bids[li.id];return fTeamRow(li.team,`<span class="fz-bid"><input type="number" inputmode="decimal" step="0.1" min="${li.min}" value="${my?my.amount:""}" placeholder="${String(li.min).replace(".",",")}" data-bi="${li.id}" aria-label="${L("Tu puja en millones","La teua puja en milions")}"${locked?" disabled":""}><button type="button" class="abtn fz-sm" data-bb="${li.id}"${locked?" disabled":""}>${my?L("Cambiar","Canviar"):L("Pujar","Pujar")}</button>${my?`<button type="button" class="jso" data-bx="${li.id}">${L("Retirar","Retirar")}</button>`:""}</span>`)}).join("")}</ol>`:`<p class="anl">${L("El mercado de hoy sale a las 9:00.","El mercat d’avui ix a les 9:00.")}</p>`;
  const all=Object.keys(FZ.prices).filter(id=>cats.includes(fCat(id)));
  const mov=[...all].sort((a,b)=>fChange(b)-fChange(a));
  const bargain=[...all].filter(id=>fForm(id)!==null&&!fOwner(id)).sort((a,b)=>fForm(b)/fPrice(b)-fForm(a)/fPrice(a)).slice(0,5);
  return `<p class="anl">${L("Pujas a ciegas: nadie ve las ofertas de los demás. La puja mínima es el valor de mercado y gana la más alta si tiene saldo y sitio en la plantilla.","Pujes a cegues: ningú veu les ofertes dels altres. La puja mínima és el valor de mercat i guanya la més alta si té saldo i lloc a la plantilla.")} ${closes}</p>${rows}
   <h4>${L("Suben","Pugen")}</h4><ol class="jlog fz-list">${mov.slice(0,5).filter(id=>fChange(id)>0).map(id=>fTeamRow(id)).join("")||`<li class="anl">—</li>`}</ol>
   <h4>${L("Bajan","Baixen")}</h4><ol class="jlog fz-list">${mov.slice(-5).reverse().filter(id=>fChange(id)<0).map(id=>fTeamRow(id)).join("")||`<li class="anl">—</li>`}</ol>
   <h4>${L("Gangas libres (más puntos por millón)","Gangues lliures (més punts per milió)")}</h4><ol class="jlog fz-list">${bargain.map(id=>fTeamRow(id)).join("")}</ol>`}

function fSquad(me,L0,locked){const ids=Object.keys(me.squad).sort((a,b)=>fPrice(b)-fPrice(a));
  return Object.entries(FMODES[L0.mode].cats).map(([cat,q])=>{const mine=ids.filter(id=>fCat(id)===cat);
   return `<h4>${esc(CATN(cat))} <span class="jcnt">${mine.length}/${q.squad}</span></h4><ol class="jlog fz-list">${mine.map(id=>{const own=me.squad[id],cl=fClause(id,own),prot=own.prot&&own.prot>new Date().toISOString();
    return fTeamRow(id,`<span class="fz-act"><small>${L("Cláusula","Clàusula")} ${fM(cl)}${prot?" · "+L("protegido","protegit"):""}</small>
     <button type="button" class="abtn fz-sm" data-fs="${id}"${locked?" disabled":""}>${L("Vender","Vendre")} ${fM(fPrice(id)*FSELL)}</button>
     <span class="fz-bid"><input type="number" inputmode="decimal" step="1" min="${Math.ceil(cl+1)}" placeholder="${L("nueva cláusula","clàusula nova")}" data-hi="${id}"><button type="button" class="jso" data-hb="${id}"${locked?" disabled":""}>${L("Blindar","Blindar")}</button></span></span>`)}).join("")}</ol>`}).join("")+
   `<p class="anl">${L(`Vender a la máquina te da el 95 % del valor. Blindar cuesta ${FSHIELD} M por cada millón que sube la cláusula.`,`Vendre a la màquina et dona el 95 % del valor. Blindar costa ${FSHIELD} M per cada milió que puja la clàusula.`)}</p>`}

function fLineup(me,L0,locked){const saved=FZ.lineup?.teams||me.lastLineup||[];
  Object.keys(FMODES[L0.mode].cats).forEach(cat=>{if(!FZ.sel[cat])FZ.sel[cat]=saved.filter(id=>fCat(id)===cat&&me.squad[id])});
  return `<p class="anl">${L("Elige qué equipos puntúan esta jornada. Si no la guardas, se mantiene la última; si falta alguno, se completa con los más caros.","Tria quins equips puntuen esta jornada. Si no la guardes, es manté l’última; si en falta algun, es completa amb els més cars.")}</p>`+
   Object.entries(FMODES[L0.mode].cats).map(([cat,q])=>{const s=FZ.sel[cat]||[];return `<h4>${esc(CATN(cat))} <span class="jcnt${s.length===q.lineup?" ok":""}">${s.length}/${q.lineup}</span></h4><div class="jpick">${Object.keys(me.squad).filter(id=>fCat(id)===cat).sort((a,b)=>fPrice(b)-fPrice(a)).map(id=>`<button type="button" data-fp="${id}" data-fc="${cat}" aria-pressed="${s.includes(id)}"${locked?" disabled":""}>${fCrest(id)}<span>${esc(fName(id))}<small>${L("forma","forma")} ${fForm(id)??"–"}</small></span><em>${fM(fPrice(id))}</em></button>`).join("")}</div>`}).join("")+
   `<div class="jsave"><button type="button" id="fls" class="abtn"${locked?" disabled":""}>${L("Guardar alineación","Guardar alineació")}</button></div>`}

function fTable(L0){const ms=[...FZ.members].sort((a,b)=>(b.pts||0)-(a.pts||0));const me=fMe();
  const riv=FZ.rival&&FZ.members.find(m=>m.id===FZ.rival);
  const detail=riv&&riv.id!==FZ.uid?`<h4>${L("Plantilla de","Plantilla de")} ${esc(riv.alias)}</h4><ol class="jlog fz-list">${Object.keys(riv.squad).sort((a,b)=>fPrice(b)-fPrice(a)).map(id=>{const own=riv.squad[id],cl=fClause(id,own),prot=own.prot&&own.prot>new Date().toISOString();
    return fTeamRow(id,`<span class="fz-act"><button type="button" class="abtn fz-sm" data-fk="${id}"${prot||FZ.main.locked?" disabled":""}>${L("Pagar cláusula","Pagar clàusula")} ${fM(cl)}</button>
     <span class="fz-bid"><input type="number" inputmode="decimal" step="0.1" min="0.1" placeholder="${L("oferta","oferta")}" data-oi="${id}"><button type="button" class="jso" data-ob="${id}">${L("Ofrecer","Oferir")}</button></span></span>`)}).join("")}</ol>`:"";
  return `<ol class="jrank">${ms.map((m,i)=>`<li class="${m.id===FZ.uid?"me":""}"><span class="jp">${i+1}</span><span class="jn"><b>${esc(m.alias)}</b><small>${FZONES[m.zone]||""}${m.fav?" · "+esc(sh(m.fav)):""} · ${Object.keys(m.squad).length} ${L("equipos","equips")}</small></span><em>${m.pts||0}</em>${m.id!==FZ.uid?`<button type="button" class="jso" data-fr="${m.id}">${L("Ver","Veure")}</button>`:""}</li>`).join("")}</ol>${detail}
   <p class="anl">${L("Código para invitar:","Codi per a convidar:")} <code>${esc(L0.code)}</code> · ${L0.members.length}/${L0.max}</p>`}

function fOffers(){const open=FZ.offIn.filter(o=>o.status==="open"),alias=u=>FZ.members.find(m=>m.id===u)?.alias||"?";
  return `<h4>${L("Recibidas","Rebudes")}</h4><ol class="jlog fz-list">${open.map(o=>fTeamRow(o.team,`<span class="fz-act"><small>${esc(alias(o.from))}: ${fM(o.amount)}</small><button type="button" class="abtn fz-sm" data-oa="${o.id}">${L("Aceptar","Acceptar")}</button><button type="button" class="jso" data-or="${o.id}">${L("Rechazar","Rebutjar")}</button></span>`)).join("")||`<li class="anl">${L("Ninguna","Cap")}</li>`}</ol>
   <h4>${L("Enviadas","Enviades")}</h4><ol class="jlog fz-list">${FZ.offOut.map(o=>fTeamRow(o.team,`<span class="fz-act"><small>${esc(alias(o.to))}: ${fM(o.amount)} · ${esc(o.status==="open"?L("pendiente","pendent"):o.status)}</small>${o.status==="open"?`<button type="button" class="jso" data-oc="${o.id}">${L("Cancelar","Cancel·lar")}</button>`:""}</span>`)).join("")||`<li class="anl">${L("Ninguna","Cap")}</li>`}</ol>`}

function fLedger(){return `<ol class="jlog fz-list">${FZ.ledger.slice(0,60).map(x=>`<li class="fz-team"><span class="fz-tn"><b>${esc(x.type)}${x.team?" · "+esc(fName(x.team)):""}</b><small>${(x.at||"").slice(0,16).replace("T"," ")}${x.pts!==undefined?` · ${x.pts} ${L("puntos","punts")}`:""}</small></span><em class="${x.amount<0?"neg":""}">${x.amount>0?"+":""}${fM(x.amount)}</em></li>`).join("")}</ol>`}

function fGeneral(){const R=FZ.rank?.modes?.[FZ.rkMode]||[];let rows=[...R];
  if(FZ.rkBy==="zona")rows=rows.filter(r=>r.zone===FZ.prof.zone);
  if(FZ.rkBy==="aficio")rows=rows.filter(r=>FZ.prof.fav&&r.fav===FZ.prof.fav);
  rows.sort((a,b)=>b.pts-a.pts);
  const fav={};R.forEach(r=>{if(r.fav){(fav[r.fav]=fav[r.fav]||[]).push(r.pts)}});
  const favs=Object.entries(fav).map(([f,v])=>[f,v.length,Math.round(v.reduce((a,x)=>a+x,0)/v.length)]).sort((a,b)=>b[2]-a[2]);
  return `<div class="jlg">${Object.entries(FMODES).map(([k,m])=>`<button type="button" data-gm="${k}" aria-pressed="${FZ.rkMode===k}">${m.name}</button>`).join("")}</div>
   <div class="jlg">${[["general",L("General","General")],["zona",L("Mi zona","La meua zona")],["aficio",L("Mi afición","La meua afició")]].map(([k,l])=>`<button type="button" data-gb="${k}" aria-pressed="${FZ.rkBy===k}">${l}</button>`).join("")}</div>
   ${rows.length?`<ol class="jrank">${rows.slice(0,100).map((r,i)=>`<li class="${r.uid===FZ.uid?"me":""}"><span class="jp">${i+1}</span><span class="jn"><b>${esc(r.alias)}</b><small>${FZONES[r.zone]||""}${r.fav?" · "+esc(sh(r.fav)):""} · ${esc(r.league)}</small></span><em>${r.pts}</em></li>`).join("")}</ol>`:`<p class="anl">${L("Todavía no hay nadie.","Encara no hi ha ningú.")}</p>`}
   ${favs.length&&FZ.rkBy==="general"?`<h4>${L("Por aficiones (media de puntos)","Per aficions (mitjana de punts)")}</h4><ol class="jtot">${favs.map(([f,n,a],i)=>`<li><span class="jp">${i+1}</span><a href="#club-${f}">${crest(f)}${esc(sh(f))}<small class="anl"> · ${n}</small></a><em>${a}</em></li>`).join("")}</ol>`:""}`}

function fRules(){return `<h4>${L("Cómo se juega","Com es juga")}</h4><ul class="jnorm fz-rules">
  <li><span>${L("Modos: Tercera FFCV (13 equipos, 11 alineados) y Primera + Segona (5+8, alineas 4+7). Cada modo tiene sus ligas.","Modes: Tercera FFCV (13 equips, 11 alineats) i Primera + Segona (5+8, alienes 4+7). Cada mode té les seues lligues.")}</span></li>
  <li><span>${L("Empiezas con una plantilla al azar de unos 200 M y 50 M de saldo. Cada equipo tiene un único dueño en cada liga.","Comences amb una plantilla a l’atzar d’uns 200 M i 50 M de saldo. Cada equip té un únic propietari en cada lliga.")}</span></li>
  <li><span>${L("Cada día a las 9:00 salen 8-10 equipos libres. Pujas a ciegas durante 24 horas: gana la más alta.","Cada dia a les 9:00 ixen 8-10 equips lliures. Pujes a cegues durant 24 hores: guanya la més alta.")}</span></li>
  <li><span>${L("Cláusula = valor × 2,5. Cualquiera la puede pagar y se lleva el equipo; queda protegido 7 días. Máximo una por jornada.","Clàusula = valor × 2,5. Qualsevol la pot pagar i s’emporta l’equip; queda protegit 7 dies. Màxim una per jornada.")}</span></li>
  <li><span>${L("Cobras 0,1 M por punto de tus alineados. Pagas el 1,5 % del valor de tu plantilla cada jornada.","Cobres 0,1 M per punt dels teus alineats. Pagues l’1,5 % del valor de la plantilla cada jornada.")}</span></li>
  <li><span>${L("El precio de cada club sube o baja según sus últimos 3 partidos (máximo ±8 % por jornada) y la demanda (±2 % al día).","El preu de cada club puja o baixa segons els seus últims 3 partits (màxim ±8 % per jornada) i la demanda (±2 % al dia).")}</span></li></ul>
  <h4>${L("Puntos por partido","Punts per partit")}</h4><ul class="jnorm">${[[L("Victoria en casa / fuera","Victòria a casa / fora"),"+6 / +8"],[L("Empate en casa / fuera","Empat a casa / fora"),"+2 / +3"],[L("Ganar a uno mejor clasificado","Guanyar a un de millor classificat"),L("+1 cada 3 puestos (máx. +5)","+1 cada 3 llocs (màx. +5)")],[L("Empatar con uno mejor clasificado","Empatar amb un de millor classificat"),L("+1 cada 4 puestos (máx. +3)","+1 cada 4 llocs (màx. +3)")],[L("Perder por 1 contra uno 5+ puestos por encima","Perdre per 1 contra un 5+ llocs per damunt"),"+2"],[L("Perder contra uno 5+ puestos por debajo","Perdre contra un 5+ llocs per davall"),"−2"],[L("Cada gol a favor (máx. +4)","Cada gol a favor (màx. +4)"),"+1"],[L("Goles en contra: 0 / 1 / 2 / 3-4 / 5+","Gols en contra: 0 / 1 / 2 / 3-4 / 5+"),"+4 / +1 / 0 / −1 / −3"],[L("Amarillas: 0 / 1-2 / 3-4 / 5+","Grogues: 0 / 1-2 / 3-4 / 5+"),"+2 / +1 / 0 / −1"],[L("Roja directa / doble amarilla","Roja directa / doble groga"),"−3 / −2"],[L("No presentarse","No presentar-se"),"−10"]].map(([a,b])=>`<li><span>${a}</span><em>${b}</em></li>`).join("")}</ul>`}

function fBind(V){const q=(s,f)=>V.querySelectorAll(s).forEach(b=>b.onclick=()=>f(b));const F=window.ZBFB;
  q("#fgo",async()=>{try{await F.signIn()}catch(e){FZ.msg=L("No se ha podido entrar con Google.","No s’ha pogut entrar amb Google.");fDraw()}});
  q("#fso",()=>{fUnsub(FLSUB);FZ.cur=null;F.signOut()});
  q("#fcp",fCreateProfile);
  q("[data-fv]",b=>{FZ.view=b.dataset.fv;FZ.msg="";fDraw()});
  q("[data-fl]",b=>{fOpen(b.dataset.fl);FZ.view="lliga";FZ.msg="";fDraw()});
  q("[data-ft]",b=>{FZ.tab=b.dataset.ft;FZ.msg="";fDraw()});
  q("#flc",()=>fRequest("create",{mode:$("flm").value,name:$("fln").value.trim()}));
  q("#flg",()=>fRequest("join",{code:$("flj").value.trim().toUpperCase()}));
  q("[data-bb]",async b=>{const id=b.dataset.bb,inp=V.querySelector(`[data-bi="${id}"]`),v=parseFloat((inp.value||"").replace(",","."));const li=FZ.listings.find(x=>x.id===id);
    if(!(v>=li.min)){FZ.msg=L(`La puja mínima es ${fM(li.min)}.`,`La puja mínima és ${fM(li.min)}.`);return fDraw()}
    try{await F.set(`g_leagues/${FZ.cur}/bids/${FZ.uid}_${id}`,{uid:FZ.uid,listing:id,amount:Math.round(v*100)/100,at:new Date().toISOString()});FZ.msg=L("Puja guardada.","Puja guardada.")}catch(e){FZ.msg=L("No se ha podido guardar la puja.","No s’ha pogut guardar la puja.")}fDraw()});
  q("[data-bx]",async b=>{try{await F.del(`g_leagues/${FZ.cur}/bids/${FZ.uid}_${b.dataset.bx}`);FZ.msg=L("Puja retirada.","Puja retirada.")}catch(e){}fDraw()});
  q("[data-fs]",b=>{const id=b.dataset.fs;if(confirm(L(`¿Vender ${fName(id)} por ${fM(fPrice(id)*FSELL)}?`,`Vendre ${fName(id)} per ${fM(fPrice(id)*FSELL)}?`)))fRequest("sell",{league:FZ.cur,team:id})});
  q("[data-hb]",b=>{const id=b.dataset.hb,v=parseFloat((V.querySelector(`[data-hi="${id}"]`).value||"").replace(",","."));const cur=fClause(id,fMe().squad[id]);
    if(!(v>cur)){FZ.msg=L(`La nueva cláusula tiene que superar ${fM(cur)}.`,`La clàusula nova ha de superar ${fM(cur)}.`);return fDraw()}
    if(confirm(L(`Subir la cláusula a ${fM(v)} cuesta ${fM((v-cur)*FSHIELD)}. ¿Seguro?`,`Pujar la clàusula a ${fM(v)} costa ${fM((v-cur)*FSHIELD)}. Segur?`)))fRequest("shield",{league:FZ.cur,team:id,to:v})});
  q("[data-fr]",b=>{FZ.rival=b.dataset.fr;fDraw()});
  q("[data-fk]",b=>{const id=b.dataset.fk,o=fOwner(id),cl=fClause(id,o?.squad[id]);if(confirm(L(`¿Pagar ${fM(cl)} por ${fName(id)}?`,`Pagar ${fM(cl)} per ${fName(id)}?`)))fRequest("clause",{league:FZ.cur,team:id})});
  q("[data-ob]",async b=>{const id=b.dataset.ob,v=parseFloat((V.querySelector(`[data-oi="${id}"]`).value||"").replace(",","."));const o=fOwner(id);
    if(!(v>0)||!o)return;try{await F.add(`g_leagues/${FZ.cur}/offers`,{team:id,from:FZ.uid,to:o.id,amount:Math.round(v*100)/100,status:"open",at:new Date().toISOString()});FZ.msg=L("Oferta enviada.","Oferta enviada.")}catch(e){FZ.msg=L("No se ha podido enviar la oferta.","No s’ha pogut enviar l’oferta.")}fDraw()});
  q("[data-oa]",b=>fRequest("offerAccept",{league:FZ.cur,offer:b.dataset.oa}));
  q("[data-or]",b=>fRequest("offerReject",{league:FZ.cur,offer:b.dataset.or}));
  q("[data-oc]",async b=>{try{await F.patch(`g_leagues/${FZ.cur}/offers/${b.dataset.oc}`,{status:"cancel·lada"})}catch(e){}});
  q("[data-fp]",b=>{const id=b.dataset.fp,cat=b.dataset.fc,s=FZ.sel[cat]=FZ.sel[cat]||[],max=FMODES[fLeague().mode].cats[cat].lineup,i=s.indexOf(id);if(i>=0)s.splice(i,1);else if(s.length<max)s.push(id);const y=scrollY;fDraw();scrollTo(0,y)});
  q("#fls",async()=>{try{await F.set(`g_leagues/${FZ.cur}/lineups/${FZ.uid}`,{teams:Object.values(FZ.sel).flat(),at:new Date().toISOString()});FZ.msg=L("Alineación guardada.","Alineació guardada.")}catch(e){FZ.msg=L("No se ha podido guardar.","No s’ha pogut guardar.")}fDraw()});
  q("[data-gm]",b=>{FZ.rkMode=b.dataset.gm;fDraw()});
  q("[data-gb]",b=>{FZ.rkBy=b.dataset.gb;fDraw()});
}
/* El joc nou substitueix l'antic quan la web té Firebase (zbfutbol.github.io) */
if(window.ZB_FB){drawJoc=function(){fDraw()}}
