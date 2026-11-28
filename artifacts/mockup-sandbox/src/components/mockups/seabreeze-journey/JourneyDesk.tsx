import { useState } from "react";
import { ArrowDownLeft, ArrowRight, ArrowUpRight, Check, ChevronDown, CircleHelp, Clock3, FileText, History, Plus, Radio, RefreshCw, Search, ShieldCheck, Truck, Waves, X } from "lucide-react";
import "./JourneyDesk.css";

type Vehicle = { plate: string; company: string; driver: string; material: string; time: string; stage: number; weight: number };
const initialVehicles: Vehicle[] = [
  { plate: "10-RL-547", company: "Baku Beton MMC", driver: "Rəşad Məmmədov", material: "Çınqıl · 5–20 mm", time: "14:20", stage: 1, weight: 28450 },
  { plate: "99-JU-218", company: "Azər İnşaat MMC", driver: "Elvin Həsənov", material: "Qum · yuyulmuş", time: "14:17", stage: 0, weight: 31680 },
  { plate: "10-TG-903", company: "Caspian Logistics", driver: "Orxan Əliyev", material: "Sement · M400", time: "13:42", stage: 2, weight: 12380 },
  { plate: "90-AP-612", company: "Baku Beton MMC", driver: "Vüqar İsmayılov", material: "Çınqıl · 5–20 mm", time: "13:36", stage: 2, weight: 11920 },
];
const stages = ["Qəbul", "Giriş çəkisi", "Ərazidə", "Çıxış çəkisi", "Tamamlandı"];
export default function JourneyDesk() {
  const [vehicles, setVehicles] = useState(initialVehicles);
  const [selected, setSelected] = useState("10-RL-547");
  const [filter, setFilter] = useState("Hamısı");
  const [query, setQuery] = useState("");
  const [view, setView] = useState("Əməliyyat masası");
  const [toast, setToast] = useState("");
  const [modal, setModal] = useState(false);
  const [newPlate, setNewPlate] = useState("");
  const [newCompany, setNewCompany] = useState("Baku Beton MMC");
  const [manual, setManual] = useState(false);
  const [project, setProject] = useState("Crescent Residences");
  const active = vehicles.find(v => v.plate === selected) || vehicles[0];
  const visible = vehicles.filter(v => (v.plate + v.company).toLocaleLowerCase().includes(query.toLocaleLowerCase()) && (filter === "Hamısı" || (filter === "Giriş" ? v.stage < 2 : v.stage >= 2 && v.stage < 4)));
  const update = (changes: Partial<Vehicle>) => setVehicles(vs => vs.map(v => v.plate === active.plate ? { ...v, ...changes } : v));
  const advance = () => { update({ stage: Math.min(4, active.stage + 1) }); setToast(active.stage === 3 ? `${active.plate} · Səfər bağlandı` : `${active.plate} · ${stages[active.stage]} təsdiqləndi`); };
  return <div className="journey-desk">
    <header className="jd-header">
      <div className="jd-brand"><div className="jd-mark"><Waves size={24}/></div><div><strong>SEABREEZE</strong><small>TƏRƏZİ POSTU</small></div></div>
      <nav className="jd-topnav" aria-label="Əsas menyu">{["Əməliyyat masası", "Səfər tarixçəsi"].map(t => <button className={view === t ? "active" : ""} key={t} onClick={() => setView(t)}>{t}</button>)}</nav>
      <div className="jd-operator"><div style={{textAlign:"right"}}><p>Aysel Qasımova</p><p className="jd-muted jd-small" style={{marginTop:4}}>1-ci növbə · 08:00–20:00</p></div><div className="jd-avatar">AQ</div></div>
    </header>
    <main className="jd-main">
      <div className="jd-title jd-between">
        <div><div className="jd-eyebrow">01 noyabr 2026 · Bazar günü</div><h1>Hər səfər nəzarətdə.</h1><p className="jd-muted jd-small">Qəbuldan çıxışa — bir iş axınında.</p></div>
        <div className="jd-flex" style={{gap:32}}><div className="jd-summary"><span><b>87</b> giriş</span><span><b>64</b> çıxış</span><span style={{color:"#24736b"}}><b>23</b> ərazidə</span></div><button className="jd-btn primary" onClick={() => setModal(true)}><Plus size={15}/> Yeni səfər</button></div>
      </div>
      <div className="jd-workspace">
        <aside className="jd-queue">
          <div className="jd-between"><h2>İş növbəsi</h2><span className="jd-count">{vehicles.filter(v=>v.stage<4).length} aktiv</span></div>
          <div className="jd-search"><Search size={14}/><input aria-label="Nömrə və ya şirkət axtar" placeholder="Nömrə və ya şirkət axtar..." value={query} onChange={e=>setQuery(e.target.value)}/></div>
          <div className="jd-filters">{["Hamısı","Giriş","Çıxış"].map(f=><button key={f} className={filter===f?"active":""} onClick={()=>setFilter(f)}>{f}{f==="Hamısı" ? ` · ${vehicles.length}` : ""}</button>)}</div>
          <div className="jd-queue-list">{visible.length ? visible.map((v,i)=><div key={v.plate}>{(i===0 || (v.stage>=2 && visible[i-1].stage<2)) && <div className="jd-queue-label">{v.stage<2 ? "GƏLƏN NƏQLİYYAT" : "ÇIXIŞ GÖZLƏYƏN"}</div>}<button className={`jd-vehicle ${v.plate===selected?"selected":""}`} onClick={()=>{setSelected(v.plate);setManual(false);setView("Əməliyyat masası");}}>
            <div className="jd-between"><strong>{v.plate}</strong>{v.plate===selected ? <span style={{color:"#347d66"}}><Radio size={15}/></span>:<span className="jd-small jd-muted">{v.time}</span>}</div>
            <p>{v.company}</p><div className="jd-between"><span className={`jd-tag ${v.stage===0?"amber":""}`}>{v.stage===4?<Check size={10}/>:v.stage<2?<ArrowDownLeft size={10}/>:<ArrowUpRight size={10}/>} {stages[v.stage]}</span><span className="jd-muted" style={{fontSize:9}}>{v.stage<2?"İndi":"38 dəq ərazidə"}</span></div>
          </button></div>):<div className="jd-empty"><Search size={24} style={{margin:"0 auto 12px"}}/>Uyğun səfər tapılmadı.<br/><button className="jd-btn" style={{marginTop:15}} onClick={()=>{setQuery("");setFilter("Hamısı");}}>Filtri təmizlə</button></div>}</div>
          <div className="jd-queue-note"><Clock3 size={14}/><span>Əvvəl gələn maşın, əvvəl xidmət.<br/>Çıxışa hazır səfəri seçərək davam edin.</span></div>
        </aside>
        <section className="jd-focus">
          <div className="jd-between"><span className="jd-eyebrow">{view==="Səfər tarixçəsi"?"SƏFƏR JURNALI":"AKTİV ƏMƏLİYYAT"}</span><span className="jd-small jd-muted">Səfər № 1848</span></div>
          <div className="jd-trip-heading jd-between"><div><div className="jd-plate">{active.plate}</div><p className="jd-small jd-muted">MAN TGS 41.400 <span style={{margin:"0 7px",color:"#b9c9be"}}>/</span> {active.driver}</p></div><Truck size={30} color="#9eb5aa"/></div>
          <div className="jd-progress">{stages.map((s,i)=><div className={`jd-step ${i<active.stage?"done":i===active.stage?"current":""}`} key={s}><i>{i<active.stage?<Check size={11}/>:i+1}</i><span>{s}</span></div>)}</div>
          {view==="Səfər tarixçəsi" ? <div className="jd-history"><div className="jd-flex"><History size={16}/><strong>Səfərin hadisələri</strong></div><p>14:20 · Səfər yaradıldı — Aysel Qasımova</p><p>14:20 · NV kartı avtomatik tanındı</p>{active.stage>=2&&<p>14:21 · Giriş çəkisi təsdiqləndi · {active.weight.toLocaleString("en-US")} kq</p>}{active.stage===4&&<p>14:58 · Səfər bağlandı</p>}<button className="jd-btn" style={{marginTop:20}} onClick={()=>setView("Əməliyyat masası")}>Əməliyyata qayıt <ArrowRight size={14}/></button></div> : active.stage===4 ? <div className="jd-history" style={{textAlign:"center",padding:"42px 24px"}}><ShieldCheck size={42} style={{margin:"0 auto 15px",color:"#24736b"}}/><h2>Səfər tamamlandı</h2><p>Bütün çəkilər və sənədlər qeydə alındı.</p><button className="jd-btn sea" style={{marginTop:22}} onClick={()=>window.print()}><FileText size={14}/> Qəbzi çap et</button></div> : <>
          <div className="jd-scale">
            <div className="jd-between"><span className="jd-scale-label">{active.stage>=2 ? "ÇIXIŞ ÇƏKİSİ · TARA":"GİRİŞ ÇƏKİSİ · BRUTTO"}</span><span className="jd-live"><span className="jd-dot"/>Sabit siqnal</span></div>
            {manual?<div className="jd-field" style={{margin:"25px 0"}}><label>Çəkini daxil edin (kq)</label><input type="number" min={0} value={active.weight} onChange={e=>update({weight:Number(e.target.value)})}/></div>:<div className="jd-weight">{active.weight.toLocaleString("en-US").replace(","," ")}<span>kq</span></div>}
            <div className="jd-signal" aria-hidden="true">{Array.from({length:51},(_,i)=><i key={i}/>)}</div>
            <div className="jd-scale-foot"><span className="jd-flex"><Radio size={12}/> Tərəzi 01 · avtomatik oxunuş</span><button onClick={()=>setToast("Tərəzi 01 · Çəki yeniləndi")}><RefreshCw size={12}/> Yenilə</button></div>
          </div>
          <div className="jd-details"><div className="jd-field"><label>Material</label><select value={active.material} onChange={e=>update({material:e.target.value})}>{["Çınqıl · 5–20 mm","Qum · yuyulmuş","Sement · M400"].map(m=><option key={m}>{m}</option>)}</select></div><div className="jd-field"><label>Təyinat layihəsi</label><select value={project} onChange={e=>setProject(e.target.value)}><option>Crescent Residences</option><option>Marina Village</option><option>SeaBreeze Resort</option></select></div></div>
          <div className="jd-instruction"><ShieldCheck size={15}/><span>{active.stage>=2?"Çıxış çəkisini yoxlayın. Təsdiqdən sonra səfərin növbəti mərhələsinə keçiləcək.":"Maşının tərəzidə tam dayandığını yoxlayın. Çəki bu səfərə avtomatik bağlanacaq."}</span></div>
          <button className="jd-btn sea jd-confirm" onClick={advance}>{active.stage===0?"Qəbulu təsdiqlə":active.stage===1?"Çəkini təsdiqlə və əraziyə burax":active.stage===2?"Çıxış çəkisinə keç":"Çıxış çəkisini təsdiqlə və səfəri bağla"}<ArrowRight size={16}/></button>
          <p className="jd-confirm-note">Qeydiyyatçı: Aysel Qasımova · Çəki mənbəyi: {manual?"Əl ilə":"Tərəzi"}</p>
          </>}
        </section>
        <aside className="jd-context">
          <div className="jd-between"><h2>Səfər məlumatı</h2><FileText size={15} color="#8ca095"/></div>
          <section className="jd-context-section"><h3>MARŞRUT</h3><div className="jd-route"><div className="jd-data"><label>Göndərən</label><strong>{active.company}</strong></div><div className="jd-data"><label>Qəbul edən</label><strong>SeaBreeze Construction</strong></div></div></section>
          <section className="jd-context-section"><h3>SÜRÜCÜ VƏ NƏQLİYYAT</h3><div className="jd-data"><label>Sürücü</label><strong>{active.driver}</strong></div><div className="jd-data"><label>Əlaqə nömrəsi</label><strong>+994 50 327 41 86</strong></div><div className="jd-data"><label>Giriş vaxtı</label><strong>01.11.2026 · {active.time}</strong></div></section>
          <section className="jd-context-section"><h3>SƏNƏDLƏR</h3><div className="jd-data"><label>Qaimə nömrəsi</label><strong className="jd-flex"><FileText size={13}/> Q-2026/0841</strong></div><div className="jd-data"><label>1C sifariş nömrəsi</label><strong>SB-026-3917</strong></div></section>
          <div className="jd-context-footer"><button className="jd-btn" style={{width:"100%"}} onClick={()=>setView(view==="Səfər tarixçəsi"?"Əməliyyat masası":"Səfər tarixçəsi")}><History size={14}/> Səfər tarixçəsi <ChevronDown size={12}/></button><button style={{display:"flex",alignItems:"center",gap:7,margin:"20px auto 0",border:0,background:"none",color:"#81958b",fontSize:10}} onClick={()=>{setManual(!manual);setView("Əməliyyat masası");}}><CircleHelp size={12}/>{manual?"Avtomatik çəkiyə qayıt":"Çəkini əl ilə daxil et"}</button></div>
        </aside>
      </div>
      <footer className="jd-footer jd-between"><span><span className="jd-dot"/> Tərəzi 01 qoşulub <span style={{margin:"0 14px",color:"#bdcbbf"}}>|</span> 1C ilə sinxronizasiya aktivdir</span><span>SeaBreeze Operations <span style={{margin:"0 12px"}}>·</span> Post 01 / Şimal girişi</span></footer>
    </main>
    {toast&&<div className="jd-toast" role="status"><Check size={18}/>{toast}<button aria-label="Bildirişi bağla" onClick={()=>setToast("")}><X size={16}/></button></div>}
    {modal&&<div className="jd-modal" onClick={()=>setModal(false)}><form className="jd-dialog" onClick={e=>e.stopPropagation()} onSubmit={e=>{e.preventDefault();if(vehicles.some(v=>v.plate===newPlate)){setToast("Bu nömrə üçün aktiv səfər mövcuddur");return;}setVehicles(v=>[{plate:newPlate,company:newCompany,driver:"Sürücü qeydiyyatı gözlənilir",material:"Çınqıl · 5–20 mm",time:"14:23",stage:0,weight:28450},...v]);setSelected(newPlate);setModal(false);setNewPlate("");setFilter("Hamısı");setQuery("");setView("Əməliyyat masası");}}>
      <div className="jd-between"><span className="jd-eyebrow">GƏLƏN NƏQLİYYAT</span><button type="button" aria-label="Bağla" style={{border:0,background:"none"}} onClick={()=>setModal(false)}><X size={18}/></button></div><h2 style={{marginTop:16}}>Yeni səfəri qarşılayın.</h2><p className="jd-small jd-muted">Nömrəni daxil edin, çəki mərhələsində davam edin.</p><div className="jd-field"><label>NV nömrəsi</label><input autoFocus required placeholder="10-AA-123" value={newPlate} onChange={e=>setNewPlate(e.target.value.toUpperCase())}/></div><div className="jd-field"><label>Göndərən şirkət</label><select value={newCompany} onChange={e=>setNewCompany(e.target.value)}>{["Baku Beton MMC","Azər İnşaat MMC","Caspian Logistics"].map(c=><option key={c}>{c}</option>)}</select></div><button className="jd-btn sea" style={{width:"100%"}} type="submit">Səfəri başlat <ArrowRight size={15}/></button>
    </form></div>}
  </div>;
}
