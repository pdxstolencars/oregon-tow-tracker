/* Shared PDXSC manual recovery model; usable by public map and admin. */
((root) => {
  'use strict';
  const TABLE = 'pdxsc_manual_recoveries';
  const PUBLIC_COLUMNS = 'id,recovery_date,vehicle,plate,plate_state,vin_last4,location,city,latitude,longitude,recovery_type,classification,autoreturn_id,published';
  const TYPES = {owner:'Owner recovery',community:'Community recovery',law_enforcement:'Law enforcement recovery',other:'Other manual recovery'};
  const norm = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g,'');
  const datePT = raw => {
    const s=String(raw || '');
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const d=new Date(s);
    if (!Number.isFinite(+d)) return '';
    const parts=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(d);
    return ['year','month','day'].map(t=>parts.find(p=>p.type===t)?.value).join('-');
  };
  const inBounds = (lat,lng) => lat!==null && lat!=='' && lat!==undefined && lng!==null && lng!=='' && lng!==undefined && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) && +lat>=41.8 && +lat<=46.3 && +lng>=-124.9 && +lng<=-116.3;
  function validateConfig(config){
    if(!config.supabaseUrl || !config.supabasePublishableKey) throw Error('Manual recovery database is not configured.');
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(config.supabaseUrl)) throw Error('Use the HTTPS Supabase project URL.');
    if (/^sb_secret_/i.test(config.supabasePublishableKey)) throw Error('Never use a secret key in browser configuration.');
    if (config.supabasePublishableKey.split('.').length===3) {
      try {
        const role=JSON.parse(root.atob(config.supabasePublishableKey.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).role;
        if(role!=='anon') throw Error();
      }catch(e){throw Error('Use the public anon key or publishable key, never a service-role key.');}
    } else if(!/^sb_publishable_/i.test(config.supabasePublishableKey)) throw Error('Use the Supabase publishable key or legacy anon JWT.');
  }
  function client(config,admin=false) {
    validateConfig(config);
    if(!root.supabase?.createClient) throw Error('Supabase client did not load.');
    return root.supabase.createClient(config.supabaseUrl,config.supabasePublishableKey,{auth:{persistSession:admin,autoRefreshToken:admin,detectSessionInUrl:false,storageKey:admin?'pdxsc-recovery-admin-auth':'pdxsc-recovery-public-auth'}});
  }
  async function allRows(db, isAdmin=false) {
    const rows=[];
    for(let offset=0;;offset+=500) {
      const query=db.from(TABLE).select(isAdmin?'*':PUBLIC_COLUMNS).order('id',{ascending:true}).range(offset,offset+499);
      const {data,error}=await query;
      if(error) throw error;
      if(!Array.isArray(data)) throw Error('Invalid recovery response');
      rows.push(...data);
      if(data.length<500) return rows;
    }
  }
  function toRecord(r) {
    return {id:'manual:'+r.id, database_id:r.id, source:'manual', recovery_date:r.recovery_date, towed_at:r.recovery_date,
      vehicle:r.vehicle, license_plate:r.plate||'', license_state:r.plate_state||'', vin_last4:r.vin_last4||'',
      towed_from:[r.location,r.city,'Oregon'].filter(Boolean).join(', '), location:r.location,city:r.city,
      lat:r.latitude,lng:r.longitude, reason_category:r.classification==='possible'?'possible_stolen':'stolen_recovery',
      reason_raw:TYPES[r.recovery_type]||'Manual recovery', status:'Community-reported', recovery_type:r.recovery_type,
      autoreturn_id:r.autoreturn_id||null, geo_scope:'include'};
  }
  function merged(archive, manual, source='all') {
    if(source==='autoreturn') return archive.slice();
    if(source==='manual') return manual.slice();
    const known=new Set(archive.map(r=>String(r.id)));
    const linked=new Map(manual.filter(r=>r.autoreturn_id&&known.has(String(r.autoreturn_id))).map(r=>[String(r.autoreturn_id),r]));
    return archive.map(r=>{
      const report=linked.get(String(r.id));
      if(!report)return r;
      return {...r,linked_manual_id:report.id,linked_manual_type:report.recovery_type,original_reason_category:r.reason_category,
        reason_category:r.reason_category==='stolen_recovery'||report.reason_category==='stolen_recovery'?'stolen_recovery':'possible_stolen',
        ...(r.towed_from?{}:{towed_from:report.towed_from,lat:report.lat,lng:report.lng})};
    }).concat(manual.filter(r=>!r.autoreturn_id||!known.has(String(r.autoreturn_id))));
  }
  function duplicateCandidates(input, rows, archive) {
    const date=input.recovery_date;
    const plate=norm(input.plate), state=norm(input.plate_state), vin=norm(input.vin_last4), vehicle=norm(input.vehicle);
    const hits=[];
    for(const r of rows) {
      if(r.id===input.id || r.recovery_date!==date) continue;
      const samePlate=plate && state && plate===norm(r.plate) && state===norm(r.plate_state);
      const sameVin=vin && vehicle && vin===norm(r.vin_last4) && vehicle===norm(r.vehicle);
      const sameLocation=norm(input.location)===norm(r.location) && norm(input.city)===norm(r.city) && vehicle===norm(r.vehicle);
      if(samePlate || sameVin || sameLocation) hits.push({kind:'manual',id:r.id,label:r.vehicle+' · '+r.location,reason:samePlate?'same plate/state and date':sameVin?'same VIN suffix/vehicle and date':'same vehicle/location/date — review'});
    }
    for(const r of archive) {
      if(!['stolen_recovery','possible_stolen'].includes(r.reason_category)) continue;
      if(datePT(r.towed_at||r.towed_at_raw)!==date) continue;
      const samePlate=plate && state && plate===norm(r.license_plate) && state===norm(r.license_state);
      const suffix=norm(r.vin_last4)||norm(r.vin).slice(-4);
      const sameVin=vin && vehicle && vin===suffix && vehicle===norm(r.vehicle);
      if(samePlate || sameVin) hits.push({kind:'autoreturn',id:String(r.id),label:r.vehicle+' · '+(r.towed_from||'Location unknown'),reason:samePlate?'same plate/state and date':'same VIN suffix/vehicle and date — review'});
    }
    return hits;
  }
  const OVERRIDES='pdxsc_tow_overrides';
  async function authorized(db){
    const {data:s,error:e}=await db.auth.getSession();
    if(e)throw e;
    if(!s?.session?.user)return null;
    const {data,error}=await db.from('pdxsc_recovery_admins').select('user_id').eq('user_id',s.session.user.id).maybeSingle();
    if(error)throw error;
    return data?s.session.user:null;
  }
  async function rowsFrom(db,table,columns='*',id='id',configure=q=>q){
    const rows=[];
    for(let offset=0;;offset+=500){
      const {data,error}=await configure(db.from(table).select(columns)).order(id,{ascending:true}).range(offset,offset+499);
      if(error)throw error;
      if(!Array.isArray(data))throw Error('Invalid database response');
      rows.push(...data);
      if(data.length<500)return rows;
    }
  }
  function applyOverrides(archive,overrides){
    const byId=new Map(overrides.map(o=>[String(o.tow_id),o]));
    return archive.map(r=>{
      const o=byId.get(String(r.id));if(!o)return r;
      const corrected=!!o.location||inBounds(o.latitude,o.longitude);
      const reported=o.location?[o.location,o.city,'Oregon'].filter(Boolean).join(', '):r.towed_from;
      return {...r,original_towed_from:r.towed_from,original_reason_category:r.reason_category,
        tow_override:true,location_corrected:corrected,towed_from:reported,
        ...(corrected?{lat:inBounds(o.latitude,o.longitude)?Number(o.latitude):null,lng:inBounds(o.latitude,o.longitude)?Number(o.longitude):null}:{}),
        ...(o.classification?{reason_category:o.classification==='confirmed'?'stolen_recovery':r.reason_category==='stolen_recovery'?'stolen_recovery':'possible_stolen',reviewed_source:o.reviewed_source}:{} )};
    });
  }
  // Server-to-server bridge exposes only tow IDs and reviewed alert state.
  // Older deployments without the migration remain usable.
  async function readSourceBridge(db){
    if(typeof db?.rpc!=='function')return {sync:null,alerts:[],error:''};
    const {data,error}=await db.rpc('pdxsc_read_source_alerts');
    if(error)return {sync:null,alerts:[],error:error.message||'Source sync unavailable.'};
    if(!data?.sync)return {sync:null,alerts:[],error:''};
    const alerts=Array.isArray(data.alerts)?data.alerts.filter(a=>/^\d{1,20}$/.test(String(a.tow_id))&&['confirmed','pending'].includes(a.state)):[];
    return {sync:data.sync,alerts,error:''};
  }
  function applySourceAlerts(archive,alerts){
    const confirmed=new Set((alerts||[]).filter(a=>a.state==='confirmed').map(a=>String(a.tow_id)));
    return archive.map(r=>{
      if(!confirmed.has(String(r.id))||r.reason_category==='stolen_recovery'||r.reviewed_source)return r;
      return {...r,original_reason_category:r.original_reason_category||r.reason_category,
        reason_category:'stolen_recovery',reviewed_source:'stolen_db_confirmed',source_bridge_verified:true};
    });
  }
  function bridgeSummary(bridge){
    if(!bridge?.sync?.last_sync_at)return bridge?.error?'Automatic alert link unavailable. Existing team data still available.':'Automatic alert link awaiting its first synchronization.';
    const age=Date.now()-Date.parse(bridge.sync.last_sync_at);
    const confirmed=bridge.alerts.filter(a=>a.state==='confirmed').length;
    const pending=bridge.alerts.filter(a=>a.state==='pending').length;
    return (age>15*60*1000?'⚠ Source link delayed · ':'Source database linked · ')+confirmed+' confirmed · '+pending+' pending review · last sync '+new Date(bridge.sync.last_sync_at).toLocaleString('en-US',{timeZone:'America/Los_Angeles'})+' PT.';
  }
  // Read-only cross-reference. Compare all included Oregon tows, not just stolen-coded reasons.
  function matches(archive,vehicles){
    const plates=new Map(),suffixes=new Map();
    const add=(m,k,v)=>{if(k){if(!m.has(k))m.set(k,[]);m.get(k).push(v);}};
    const suffix=v=>/^[A-HJ-NPR-Z0-9]{17}$/.test(norm(v))?norm(v).slice(-4):'';
    for(const v of vehicles){
      if(!['reported','stolen','recovered'].includes(v.status))continue;
      add(plates,norm(v.plate),v);add(suffixes,suffix(v.vin),v);
    }
    const out=[];
    for(const t of archive){
      const p=norm(t.license_plate),st=norm(t.license_state),last=norm(t.vin_last4)||suffix(t.vin);
      const day=datePT(t.towed_at||t.towed_at_raw);
      const potentials=new Map();
      for(const v of [...(plates.get(p)||[]),...(suffixes.get(last)||[])])potentials.set(v.id,v);
      for(const v of potentials.values()){
        // Historical tows before a known theft date are not recovery candidates.
        if(v.theft_date&&day&&day<v.theft_date)continue;
        if(v.status==='recovered'&&(!v.recovered_date||!day||day!==v.recovered_date))continue;
        const plate=!!p&&norm(v.plate)===p;
        const sameState=!!st&&!!norm(v.plate_state)&&st===norm(v.plate_state);
        const conflict=plate&&((st&&norm(v.plate_state)&&!sameState)||(last&&suffix(v.vin)&&last!==suffix(v.vin)));
        const vin=!!last&&last===suffix(v.vin);
        if(!plate&&!vin)continue;
        out.push({tow_id:String(t.id),vehicle_id:v.id,private_vehicle:[v.year,v.make,v.model,v.color].filter(Boolean).join(' '),private_plate:v.plate||'',private_state:v.plate_state||'',private_suffix:suffix(v.vin),theft_date:v.theft_date||'',private_status:v.status,evidence:conflict?'conflict':plate&&sameState&&vin?'plate + state + VIN suffix':plate&&sameState?'plate + state':plate?'plate (state unverified)':'VIN suffix only',conflict:!!conflict});
      }
    }
    return out;
  }
  let googlePromise;
  function googleMaps(key){
    if(root.google?.maps?.Map)return Promise.resolve(root.google.maps);
    if(!key)return Promise.reject(Error('Google Maps API key is not configured.'));
    if(!googlePromise)googlePromise=new Promise((resolve,reject)=>{
      const script=root.document.createElement('script'), callback='pdxscGoogleReady';
      const timer=root.setTimeout(()=>{cleanup();reject(Error('Google Maps took too long to load.'));},25000);
      function cleanup(){root.clearTimeout(timer);delete root[callback];}
      root[callback]=()=>{cleanup();resolve(root.google.maps);};
      script.src='https://maps.googleapis.com/maps/api/js?key='+encodeURIComponent(key)+'&loading=async&callback='+callback+'&libraries=marker';
      script.async=true;script.onerror=()=>{cleanup();script.remove();reject(Error('Google Maps script failed to load.'));};
      root.document.head.append(script);
    }).catch(e=>{googlePromise=null;throw e;});
    return googlePromise;
  }
  const api={googleMaps,TABLE,PUBLIC_COLUMNS,TYPES,norm,datePT,inBounds,client,allRows,toRecord,merged,duplicateCandidates,OVERRIDES,authorized,rowsFrom,applyOverrides,readSourceBridge,applySourceAlerts,bridgeSummary,matches};
  root.PDXRecovery=api;
  if(typeof module!=='undefined') module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
