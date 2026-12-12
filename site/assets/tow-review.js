/* Private team correction and cross-reference workspace. No public source writes. */
(() => {
  'use strict';
  const $=id=>document.getElementById(id), model=window.PDXRecovery;
  const form=$('towOverrideForm'), fields=form.elements, config=window.TOW_TRACKER_CONFIG||{};
  let db=null,archive=[],overrides=[],selected=null,editing=null,reviewSource=null,reviewConflict=false,epoch=0,busy=false;
  let bridge={sync:null,alerts:[],error:''},bridgeLimit=50,bridgeEpoch=0;
  let source=null,candidates=[],verifiedAlerts=[],crossEpoch=0,crossBusy=false,limit=50, map=null,marker=null;
  const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
  const button=(label,fn)=>{const n=el('button',label,'secondary');n.type='button';n.onclick=fn;return n;};
  const status=m=>$('towReviewStatus').textContent=m;
  const crossStatus=m=>$('crossStatus').textContent=m;
  const fmt=r=>[r.vehicle||'Unknown vehicle',r.license_plate,r.license_state,r.vin_last4?'VIN ••••'+r.vin_last4:''].filter(Boolean).join(' · ');
  const findTow=id=>archive.find(r=>String(r.id)===String(id));
  const findOverride=id=>overrides.find(r=>String(r.tow_id)===String(id));
  const current=e=>db&&e===epoch;
  async function reloadOverrides(){
    const e=epoch, rows=await model.rowsFrom(db,model.OVERRIDES,'*','tow_id');
    if(current(e))overrides=rows;
  }
  function renderSearch(){
    const q=$('towSearch').value.trim().toLowerCase(), qnorm=model.norm(q);
    const result=$('towSearchResults');result.replaceChildren();
    const matches=q?archive.filter(r=>String(r.id)===q||[r.vehicle,r.towed_from,r.license_plate,r.vin_last4].join(' ').toLowerCase().includes(q)||(qnorm&&model.norm(r.license_plate)===qnorm)):archive.filter(r=>findOverride(r.id));
    if(!matches.length){result.append(el('p',q?'No matching Oregon tow records.':'Search a tow ID, or open a “Correct location / pin” link on the map. Saved corrections will appear here.'));return;}
    for(const r of matches.slice(0,35)){
      const card=el('article',undefined,'entry'),o=findOverride(r.id);
      card.append(el('h3',fmt(r)),el('p','AutoReturn #'+r.id+' · '+(r.reason_raw||r.reason_category||'Unspecified reason')),el('p',r.towed_from||'Original pickup location missing'),button(o?'Edit saved correction':'Correct location / review',()=>openTow(r.id)));
      result.append(card);
    }
    if(matches.length>35)result.append(el('p','Showing 35 of '+matches.length+' results. Narrow the search.'));
  }
  function syncPin(){
    const a=fields.latitude.value,b=fields.longitude.value,valid=model.inBounds(a,b);
    $('towPinStatus').textContent=valid?'Custom team pin: '+Number(a).toFixed(6)+', '+Number(b).toFixed(6):'No custom pin. A corrected address with an Oregon city can be geocoded on the team map.';
    if(marker){marker.setMap(null);marker=null;}
    if(map&&valid){const pos={lat:+a,lng:+b};marker=new google.maps.Marker({map,position:pos,draggable:true});map.panTo(pos);
      marker.addListener('dragend',e=>{const lat=e.latLng.lat(),lng=e.latLng.lng();if(model.inBounds(lat,lng)&&confirm('Use this independently verified recovery pin?')){fields.latitude.value=lat.toFixed(6);fields.longitude.value=lng.toFixed(6);}syncPin();});}
  }
  function closeTow(){
    selected=null;editing=null;reviewSource=null;reviewConflict=false;form.reset();form.hidden=true;$('towSelected').textContent='';$('towOriginal').textContent='';$('towEvidence').textContent='';$('towPicker').hidden=true;syncPin();
  }
  function openTow(id,lead=null){
    const r=findTow(id);if(!r){status('Tow record unavailable in the current Oregon archive.');return;}
    if(!/^\d{1,20}$/.test(String(r.id))){status('Invalid AutoReturn ID.');return;}
    selected=r;editing=findOverride(id)||null;reviewConflict=!!lead?.conflict;reviewSource=lead?(lead.verified?'stolen_db_confirmed':'stolen_db_review'):(editing?.reviewed_source||null);
    form.reset();for(const k of ['location','city','latitude','longitude','classification','private_notes'])fields[k].value=editing?.[k]??'';
    // Keep the original location immutable. Pre-fill only the correction editor, not the database.
    if(!editing?.location)fields.location.value=r.towed_from||'';
    if(!editing?.city)fields.city.value='';
    if(lead&&!lead.conflict&&!editing?.classification)fields.classification.value=lead.verified?'confirmed':'possible';
    $('towSelected').textContent=fmt(r)+' · AutoReturn #'+r.id;
    $('towOriginal').textContent='Original tow reason: '+(r.reason_raw||r.reason_category||'Unknown')+' · Original pickup: '+(r.towed_from||'Not supplied')+' · '+model.datePT(r.towed_at||r.towed_at_raw);
    $('towEvidence').textContent=lead?'Private database comparison: '+lead.evidence+' · '+(lead.private_vehicle||'')+' · '+(lead.private_status||'')+(lead.conflict?' · CONFLICT — do not confirm this match.':''): '';
    $('deleteTowOverride').hidden=!editing;form.hidden=false;$('towPicker').hidden=true;syncPin();form.scrollIntoView({behavior:'smooth',block:'start'});
  }
  function collect(){
    if(!selected||!fields.verified.checked)throw Error('Select a tow and verify your correction.');
    const val=k=>String(fields[k].value||'').trim(), city=val('city'),loc=val('location');
    const pinA=val('latitude'),pinB=val('longitude'),hasPin=!!(pinA||pinB),classification=val('classification')||null;
    if(reviewConflict&&classification==='confirmed')throw Error('The compared identifiers conflict. Do not confirm from this lead; resolve the mismatch independently first.');
    if(hasPin&&!model.inBounds(pinA,pinB))throw Error('Both coordinates must be valid and within the Oregon region.');
    const changedAddress=!!city;
    if(changedAddress&&loc.length<2)throw Error('Enter the corrected street/intersection as well as the Oregon city.');
    if(!changedAddress&&loc!==String(selected.towed_from||'').trim()&&loc)throw Error('Enter the Oregon city for a changed address.');
    if(!changedAddress&&!hasPin&&!classification)throw Error('Enter an address correction, independently verified pin, or reviewed classification.');
    return {tow_id:String(selected.id),location:changedAddress?loc:null,city:changedAddress?city:null,latitude:hasPin?+pinA:null,longitude:hasPin?+pinB:null,classification,reviewed_source:classification?(reviewSource||'team'):null,private_notes:val('private_notes')};
  }
  async function writeOverride(data,previous){
    const q=previous?db.from(model.OVERRIDES).update(data).eq('tow_id',data.tow_id).eq('updated_at',previous.updated_at):db.from(model.OVERRIDES).insert(data);
    const {data:saved,error}=await q.select('tow_id');
    if(error)throw error;
    if(!saved?.length)throw Error('Correction changed or access was revoked. Reload and review before trying again.');
  }
  form.onsubmit=async e=>{
    e.preventDefault();if(!db||busy)return;const generation=epoch;busy=true;$('saveTowOverride').disabled=true;
    try{
      const data=collect();
      if(data.classification==='confirmed'&&!confirm('Independently verified this vehicle identity AND recovery? The original tow reason stays unchanged.'))return;
      await writeOverride(data,editing);
      if(!current(generation))return;await reloadOverrides();closeTow();renderSearch();status('Saved. Return to the team map and click Refresh team map data.');renderCandidates();
    }catch(e){if(current(generation))status(e.message);}finally{busy=false;$('saveTowOverride').disabled=false;}
  };
  $('deleteTowOverride').onclick=async()=>{
    if(!editing||!db||busy||!confirm('Remove this correction and restore the original tow map data?'))return;
    const generation=epoch;busy=true;
    try{const {data,error}=await db.from(model.OVERRIDES).delete().eq('tow_id',editing.tow_id).eq('updated_at',editing.updated_at).select('tow_id');if(error)throw error;if(!data?.length)throw Error('Correction changed. Refresh before removing.');if(current(generation)){await reloadOverrides();closeTow();renderSearch();renderCandidates();status('Correction removed.');}}catch(e){if(current(generation))status(e.message);}finally{busy=false;}
  };
  $('closeTowOverride').onclick=closeTow;$('towSearch').oninput=renderSearch;
  async function openPicker(){
    if(!selected)throw Error('Select a tow record first.');
    $('towPicker').hidden=false;
    if(!map){await model.googleMaps(config.googleMapsApiKey);if(!db||!selected)throw Error('Sign in again.');
      map=new google.maps.Map($('towPicker'),{center:{lat:45.52,lng:-122.67},zoom:10,streetViewControl:false,mapTypeControl:false});
      map.addListener('click',e=>{if(!db||!selected)return;const a=e.latLng.lat(),b=e.latLng.lng();if(!model.inBounds(a,b)){status('Outside the Oregon region.');return;}if(confirm('Use this independently verified location as the team pin?')){fields.latitude.value=a.toFixed(6);fields.longitude.value=b.toFixed(6);syncPin();}});
    }
    syncPin();return map;
  }
  $('towPick').onclick=async()=>{try{await openPicker();}catch(e){status(e.message);}};
  $('towPreview').onclick=async()=>{
    try{const loc=fields.location.value.trim(),city=fields.city.value.trim();if(!loc||!city)throw Error('Enter street/intersection and Oregon city to preview.');const m=await openPicker();const results=await new Promise(resolve=>new google.maps.Geocoder().geocode({address:loc+', '+city+', Oregon',componentRestrictions:{country:'US'}},(rows,s)=>resolve({rows,s})));const first=results.rows?.[0];if(results.s!=='OK'||first?.partial_match||!first?.address_components?.some(c=>c.types.includes('administrative_area_level_1')&&c.short_name==='OR'))throw Error('Could not reliably locate that Oregon address.');m.setCenter(first.geometry.location);m.setZoom(16);status('Address preview: the lookup does not save Google coordinates. Save the corrected address or place an independently verified pin.');}catch(e){status(e.message);}
  };
  $('towClearPin').onclick=()=>{fields.latitude.value=fields.longitude.value='';syncPin();};
  fields.latitude.onchange=fields.longitude.onchange=syncPin;
  function renderBridge(){
    const container=$('autoBridgeResults');container.replaceChildren();
    const syncedConfirmed=new Set(bridge.alerts.filter(a=>a.state==='confirmed').map(a=>String(a.tow_id)));
    const stale=bridge.sync?.last_sync_at?overrides.filter(o=>o.classification==='confirmed'&&o.reviewed_source==='stolen_db_confirmed'&&!syncedConfirmed.has(String(o.tow_id))&&findTow(o.tow_id)):[];
    $('autoBridgeStatus').textContent=model.bridgeSummary(bridge)+(stale.length?' '+stale.length+' previously imported confirmation(s) no longer appear confirmed at source; review below.':'');
    for(const o of stale){
      const r=findTow(o.tow_id),card=el('article',undefined,'entry');
      card.append(el('h3',fmt(r)),el('p','Previously imported confirmation not present in the latest source snapshot — verify in original database. Existing team classification retained pending review.','possible'),button('Review previous import',()=>openTow(r.id)));
      container.append(card);
    }
    const q=$('autoBridgeSearch').value.trim().toLowerCase();
    const rows=bridge.alerts.map(a=>({...a,tow:findTow(a.tow_id)}))
      .filter(a=>a.tow&&(!q||[a.tow_id,a.tow.vehicle,a.tow.license_plate,a.evidence,a.state].join(' ').toLowerCase().includes(q)))
      .sort((a,b)=>Number(b.state==='confirmed')-Number(a.state==='confirmed')||String(b.tow.towed_at||'').localeCompare(String(a.tow.towed_at||'')));
    for(const a of rows.slice(0,bridgeLimit)){
      const card=el('article',undefined,'entry'),r=a.tow;
      card.append(el('h3',fmt(r)),el('p','Tow #'+r.id+' · '+(r.reason_raw||r.reason_category||'Unknown reason')),
        el('p',r.towed_from||'No reported pickup location'),el('p',a.state==='confirmed'?'Confirmed in original database · included automatically unless a team classification overrides it.':'Pending lead — verify in original database. Not automatically classified as stolen.',a.state==='pending'?'possible':''),
        el('p','Source evidence: '+(a.evidence||'Review source alert')),button('Review tow / correct pin',()=>openTow(r.id)));
      container.append(card);
    }
    if(!rows.length)container.append(el('p','No synchronized alerts in the currently loaded Oregon archive match this filter.'));
    $('autoBridgeMore').hidden=rows.length<=bridgeLimit;
  }
  async function refreshBridge(){
    if(!db)return;const e=epoch,b=++bridgeEpoch;
    $('autoBridgeRefresh').disabled=true;
    try{
      const result=await model.readSourceBridge(db);
      if(!current(e)||b!==bridgeEpoch)return;
      if(result.error&&bridge.sync){$('autoBridgeStatus').textContent='⚠ Could not refresh. '+model.bridgeSummary(bridge);return;}
      bridge=result;renderBridge();
    }catch(err){if(current(e)&&b===bridgeEpoch)$('autoBridgeStatus').textContent='Automatic source link unavailable: '+err.message;}
    finally{if(current(e)&&b===bridgeEpoch)$('autoBridgeRefresh').disabled=false;}
  }
  $('autoBridgeRefresh').onclick=refreshBridge;
  $('autoBridgeSearch').oninput=()=>{bridgeLimit=50;renderBridge();};
  $('autoBridgeMore').onclick=()=>{bridgeLimit+=50;renderBridge();};
  // The private vehicle project already maintains automatic tow-alert candidates.
  // Authenticate separately using the original project; never embed a service-role key or send its data to GitHub.
  async function disconnect(){
    const old=source;source=null;crossEpoch++;candidates=[];verifiedAlerts=[];limit=50;
    $('crossResults').replaceChildren();$('crossSearch').value='';$('crossTools').hidden=true;$('crossLogin').hidden=false;$('crossPassword').value='';$('crossKey').value='';crossStatus('Disconnected.');
    if(old)try{await old.auth.signOut({scope:'local'});}catch(_){}
  }
  const crossCurrent=(e,c)=>!!db&&!!source&&epoch===e&&crossEpoch===c;
  $('crossLogin').onsubmit=async e=>{
    e.preventDefault();if(!db||crossBusy)return;crossBusy=true;const generation=epoch,c=++crossEpoch;
    let candidate=null;
    try{
      const cfg={supabaseUrl:$('crossUrl').value.trim(),supabasePublishableKey:$('crossKey').value.trim()};
      if(cfg.supabaseUrl.replace(/\/$/,'')===String(config.supabaseUrl||'').replace(/\/$/,''))throw Error('Use the DIFFERENT, original stolen-car database project URL and publishable key.');
      candidate=model.client(cfg,false);
      const {data,error}=await candidate.auth.signInWithPassword({email:$('crossEmail').value.trim(),password:$('crossPassword').value});$('crossPassword').value='';if(error)throw error;
      const role=await candidate.rpc('pdxsc_role');if(role.error)throw role.error;if(!['owner','admin'].includes(role.data))throw Error('An authorized owner/admin account is required in the original stolen-car database.');
      if(!current(generation)||c!==crossEpoch){await candidate.auth.signOut({scope:'local'});return;}
      source=candidate;$('crossLogin').hidden=true;$('crossTools').hidden=false;$('crossKey').value='';crossStatus('Private vehicle database connected.');await scan();
    }catch(e){if(candidate&&!source)try{await candidate.auth.signOut({scope:'local'});}catch(_){}if(current(generation))crossStatus(e.message);}finally{crossBusy=false;}
  };
  async function scan(){
    if(!source||!db)return;
    const e=epoch,c=++crossEpoch;crossStatus('Checking all Oregon tow reasons against the private database…');$('crossScan').disabled=true;$('crossImport').disabled=true;
    try{
      const role=await source.rpc('pdxsc_role');if(role.error)throw role.error;if(!['owner','admin'].includes(role.data))throw Error('Private database access expired. Reconnect.');
      const vehicles=await model.rowsFrom(source,'vehicles','id,status,plate,plate_state,vin,theft_date,recovered_date,year,make,model,color','id',q=>q.in('status',['reported','stolen','recovered']));
      if(!crossCurrent(e,c))return;
      // Full VIN stays in this tab's temporary query data; matches store suffix only.
      let results=model.matches(archive,vehicles),alertError='',alertsLoaded=false;
      try{
        const alerts=await model.rowsFrom(source,'tow_recovery_candidates','id,tow_id,state,available,evidence,tow_vehicle,tow_plate,tow_state,vin_last4','id',q=>q.eq('state','confirmed'));
        if(!crossCurrent(e,c))return;
        alertsLoaded=true;verifiedAlerts=[...new Map(alerts.filter(a=>a.state==='confirmed'&&findTow(a.tow_id)).map(a=>[String(a.tow_id),a])).values()];
      }catch(err){verifiedAlerts=[];alertError=' Existing alert history unavailable: '+err.message;}
      if(!crossCurrent(e,c))return;
      // Confirmed alert is a reviewed event, not inferred from plate or suffix alone.
      const verifiedIds=new Set(verifiedAlerts.map(a=>String(a.tow_id)));
      results=results.filter(r=>!verifiedIds.has(r.tow_id));
      const stale=alertsLoaded?overrides.filter(o=>o.reviewed_source==='stolen_db_confirmed'&&o.classification==='confirmed'&&!verifiedIds.has(String(o.tow_id))&&findTow(o.tow_id)):[];
      results.push(...stale.map(o=>({tow_id:String(o.tow_id),private_status:'Previously imported confirmed alert',evidence:'Alert no longer appears confirmed in source — review saved classification',conflict:true})));
      results.push(...verifiedAlerts.map(a=>({tow_id:String(a.tow_id),private_vehicle:a.tow_vehicle,private_plate:a.tow_plate,private_state:a.tow_state,private_suffix:a.vin_last4,private_status:'Verified recovery alert',evidence:'Confirmed in existing recovery-alert history',verified:true,conflict:false})));
      candidates=results.sort((a,b)=>Number(!!b.verified)-Number(!!a.verified)||Number(a.conflict)-Number(b.conflict)||String(findTow(b.tow_id)?.towed_at||'').localeCompare(String(findTow(a.tow_id)?.towed_at||'')));
      limit=50;renderCandidates();crossStatus('Checked '+archive.length+' Oregon tow records against '+vehicles.length+' eligible vehicle records. '+candidates.length+' candidate(s), including '+verifiedAlerts.length+' already-confirmed recovery alert(s). Leads are not automatic proof of recovery.'+(stale.length?' '+stale.length+' imported confirmation(s) need review because the source alert is no longer confirmed.':'')+alertError);
    }catch(err){if(crossCurrent(e,c)){candidates=[];verifiedAlerts=[];renderCandidates();crossStatus(err.message);}}
    finally{if(crossCurrent(e,c)){$('crossScan').disabled=false;$('crossImport').disabled=false;}}
  }
  function renderCandidates(){
    const result=$('crossResults');result.replaceChildren();
    const q=$('crossSearch').value.trim().toLowerCase();
    const rows=candidates.filter(h=>{const r=findTow(h.tow_id);return !q||[h.tow_id,h.private_vehicle,h.private_plate,h.private_suffix,h.evidence,r?.reason_raw,r?.vehicle].join(' ').toLowerCase().includes(q);});
    for(const h of rows.slice(0,limit)){
      const r=findTow(h.tow_id);if(!r)continue;
      const o=findOverride(h.tow_id),card=el('article',undefined,'entry');
      card.append(el('h3',fmt(r)),el('p','Tow #'+r.id+' · '+(r.reason_raw||r.reason_category||'Unknown reason')+' · '+model.datePT(r.towed_at||r.towed_at_raw)),el('p',r.towed_from||'No reported pickup location'),el('p','Private database: '+[h.private_vehicle,h.private_plate,h.private_state,h.private_suffix?'VIN ••••'+h.private_suffix:'',h.private_status].filter(Boolean).join(' · ')),el('p',h.evidence+(h.conflict?' — DO NOT treat as a confirmed match.':''),h.conflict?'possible':''),el('p',o?.classification?'Team map classification: '+o.classification:'No team map classification saved.'),button('Review tow / correct pin',()=>openTow(h.tow_id,h)));
      result.append(card);
    }
    if(!rows.length)result.append(el('p','No candidates match this filter.'));
    $('crossMore').hidden=rows.length<=limit;
  }
  $('crossScan').onclick=scan;$('crossLogout').onclick=disconnect;$('crossSearch').oninput=()=>{limit=50;renderCandidates();};$('crossMore').onclick=()=>{limit+=50;renderCandidates();};
  $('crossImport').onclick=async()=>{
    if(!source||!db||busy)return;const e=epoch,c=crossEpoch;busy=true;$('crossImport').disabled=true;
    try{
      // Re-read the existing confirmed event history immediately before any writes.
      const role=await source.rpc('pdxsc_role');if(role.error)throw role.error;if(!['owner','admin'].includes(role.data))throw Error('Reconnect the private database.');
      const alerts=await model.rowsFrom(source,'tow_recovery_candidates','id,tow_id,state','id',q=>q.eq('state','confirmed'));
      if(!crossCurrent(e,c))return;
      await reloadOverrides();if(!crossCurrent(e,c))return;
      const ids=[...new Set(alerts.filter(a=>a.state==='confirmed'&&/^\d{1,20}$/.test(String(a.tow_id))&&findTow(a.tow_id)).map(a=>String(a.tow_id)))];
      const pending=ids.filter(id=>findTow(id).reason_category!=='stolen_recovery'&&findOverride(id)?.classification!=='confirmed');
      if(!pending.length){crossStatus('No additional verified non-stolen-coded tow events to add.');return;}
      if(!confirm('Add '+pending.length+' independently confirmed recovery-alert event(s) to the private team map? Original tow reasons and corrections remain unchanged.'))return;
      let added=0,errors=0;
      for(const id of pending){
        if(!crossCurrent(e,c))break;
        const old=findOverride(id);
        try{await writeOverride({tow_id:id,classification:'confirmed',reviewed_source:'stolen_db_confirmed'},old);added++;}catch(_){errors++;}
      }
      if(crossCurrent(e,c)){await reloadOverrides();renderSearch();renderCandidates();crossStatus('Added '+added+' verified tow recovery event(s). '+errors+' skipped due to a conflict or write error. Refresh the team map. The original vehicle database was not modified.');}
    }catch(err){if(crossCurrent(e,c))crossStatus(err.message);}finally{busy=false;$('crossImport').disabled=false;}
  };
  function deactivate(){epoch++;bridgeEpoch++;bridge={sync:null,alerts:[],error:''};bridgeLimit=50;$('autoBridgeSearch').value='';$('autoBridgeResults').replaceChildren();$('autoBridgeStatus').textContent='';$('autoBridgeRefresh').disabled=false;db=null;archive=[];overrides=[];closeTow();$('towSearch').value='';$('towSearchResults').replaceChildren();status('');void disconnect();$('crossEmail').value='';$('crossUrl').value='';if(marker){marker.setMap(null);marker=null;}map=null;$('towPicker').replaceChildren();}
  async function activate(database,records){db=database;archive=records;const e=++epoch;try{await reloadOverrides();if(!current(e))return;renderSearch();const requested=new URLSearchParams(location.search).get('tow');if(requested){$('towSearch').value=requested;renderSearch();openTow(requested);}status('Ready to correct original tow map locations.');void refreshBridge();}catch(e){status('Correction storage unavailable: '+e.message);}}
  window.PDXTowReview={activate,deactivate,setArchive(records){if(db){archive=records;renderSearch();renderBridge();void refreshBridge();}}};
})();
