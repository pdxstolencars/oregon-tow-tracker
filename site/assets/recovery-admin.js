(() => {
  'use strict';
  const $=id=>document.getElementById(id), model=window.PDXRecovery;
  const config=window.TOW_TRACKER_CONFIG||{}, form=$('recordForm');
  const fields=form.elements, statuses=['AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY','BC','AB','SK','MB','ON','QC','NB','NS','PE','NL','NT','NU','YT'];
  statuses.forEach(s=>$('plateState').add(new Option(s,s)));
  let db,user,rows=[],archive=[],archiveOK=false,editing=null,busy=false,map,marker,pickerLoading,authEpoch=0;
  const status=(s,error=false)=>{$('status').textContent=s;$('status').classList.toggle('error',error);};
  const element=(tag,text,cls)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(cls)el.className=cls;return el;};
  const button=(title,fn,cls='secondary')=>{const b=element('button',title,cls);b.type='button';b.addEventListener('click',fn);return b;};
  const setBusy=v=>{busy=v;for(const el of document.querySelectorAll('form button,#refresh,#logout,.entry button,#newRecord'))el.disabled=v;};
  function reset(){
    editing=null;form.reset();fields.recovery_date.value=model.datePT(new Date().toISOString());$('formTitle').textContent='Add manual recovery';$('save').textContent='Save recovery';$('duplicates').hidden=true;syncPin();
  }
  function collect(){
    const val=k=>String(fields[k].value||'').trim();
    const plate=model.norm(val('plate')), vin=model.norm(val('vin_last4')), region=val('plate_state');
    if(plate && (!region||plate.length>12))throw Error('Enter a valid plate and state.');
    if(vin && !/^[A-HJ-NPR-Z0-9]{4}$/.test(vin))throw Error('Use exactly the last four VIN characters, excluding I, O and Q.');
    if((val('latitude')||val('longitude')) && !model.inBounds(val('latitude'),val('longitude')))throw Error('Enter both coordinates within the Oregon region or clear them.');
    if(val('recovery_date')>model.datePT(new Date().toISOString()))throw Error('Recovery date cannot be in the future.');
    const data={recovery_date:val('recovery_date'),vehicle:val('vehicle'),plate:plate||null,plate_state:plate?region:null,vin_last4:vin||null,
      location:val('location'),city:val('city'),latitude:val('latitude')?Number(val('latitude')):null,longitude:val('longitude')?Number(val('longitude')):null,
      recovery_type:val('recovery_type'),classification:val('classification'),autoreturn_id:val('autoreturn_id')||null,
      published:fields.published.checked,private_notes:val('private_notes'),private_source:val('private_source')};
    if(data.autoreturn_id && data.autoreturn_id!==editing?.autoreturn_id) {
      if(!archiveOK || !archive.some(r=>String(r.id)===data.autoreturn_id&&['stolen_recovery','possible_stolen'].includes(r.reason_category)))throw Error('Link must match a stolen-related AutoReturn record in the currently loaded archive.');
    }
    return data;
  }
  function showDuplicates(hits){
    const el=$('duplicates');el.replaceChildren();el.hidden=!hits.length;
    if(!hits.length)return;
    el.append(element('p','Possible duplicate — review before saving.'));
    for(const hit of hits.slice(0,20)){
      const line=element('div');line.append(element('p',hit.label+' · '+hit.reason));
      if(hit.kind==='autoreturn')line.append(button('Link AutoReturn #'+hit.id,()=>{fields.autoreturn_id.value=hit.id;}));
      else line.append(button('Open existing record',()=>{const r=rows.find(r=>r.id===hit.id);if(r&&confirm('Open the existing record? Unsaved form changes will be lost.'))edit(r);}));
      el.append(line);
    }
  }
  async function refresh(){
    if(!user)return;
    // Fresh data before edits, including new records from other admins.
    rows=await model.allRows(db,true);
    render();
  }
  async function loadArchive(){
    try{const res=await fetch('data/records.json',{cache:'no-store'});if(!res.ok)throw Error();const data=await res.json();if(!Array.isArray(data.records))throw Error();archive=data.records.filter(r=>r.geo_scope==='include').map(r=>({...r,reason_category:/\b(?:POSSSTLN|POSSTLN|POSSSTOLEN)\b|\b(?:POSS(?:IBLE)?|SUSPECTED|UNCONFIRMED)\s+(?:STOLEN|STLN)\b/i.test(r.reason_raw||'')?'possible_stolen':r.reason_category}));archiveOK=true;}catch{archive=[];archiveOK=false;}
    window.PDXTowReview?.setArchive(archive);
  }
  function render(){
    const q=$('search').value.toLowerCase().trim(), v=$('visibility').value;
    const filtered=rows.filter(r=>(v==='all'||(v==='published')===r.published)&&(!q||[r.vehicle,r.plate,r.location,r.city,r.recovery_date,r.autoreturn_id,r.vin_last4].join(' ').toLowerCase().includes(q))).sort((a,b)=>b.recovery_date.localeCompare(a.recovery_date));
    $('recordCount').textContent=filtered.length+' / '+rows.length;
    const list=$('records');list.replaceChildren();
    if(!filtered.length) list.append(element('p','No manual records match.'));
    for(const r of filtered){
      const item=element('article',undefined,'entry');item.append(element('h3',r.vehicle),element('span',r.published?'Published':'Draft',r.published?'badge':'badge draft'));
      item.append(element('p',r.recovery_date+' · '+(model.TYPES[r.recovery_type]||r.recovery_type)+' · '+r.classification,r.classification==='possible'?'possible':''));
      item.append(element('p',[r.location,r.city,r.plate,r.plate_state,r.vin_last4&&'VIN ••••'+r.vin_last4].filter(Boolean).join(' · ')));
      if(r.autoreturn_id)item.append(element('p','Linked AutoReturn #'+r.autoreturn_id));
      const actions=element('div',undefined,'toolbar');actions.append(button('Edit / move pin',()=>edit(r)),button('Delete',()=>remove(r),'danger'));item.append(actions);list.append(item);
    }
  }
  function edit(r){
    editing={...r};form.reset();
    for(const key of ['recovery_date','vehicle','plate','plate_state','vin_last4','location','city','latitude','longitude','recovery_type','classification','autoreturn_id','private_notes','private_source'])fields[key].value=r[key]??'';
    fields.published.checked=r.published;fields.oregon.checked=false;$('formTitle').textContent='Edit manual recovery';$('save').textContent='Save changes';$('duplicates').hidden=true;syncPin();form.scrollIntoView({behavior:'smooth',block:'start'});
  }
  async function remove(r){
    if(busy||!confirm('Permanently delete this manual recovery? AutoReturn records will not be affected.'))return;
    setBusy(true);
    try{const {data,error}=await db.from(model.TABLE).delete().eq('id',r.id).eq('updated_at',r.updated_at).select('id');if(error)throw error;if(!data?.length)throw Error('Record changed or was deleted by another admin. Refresh and try again.');if(editing?.id===r.id)reset();await refresh();status('Manual recovery deleted.');}catch(e){status(e.message,true);}finally{setBusy(false);}
  }
  form.addEventListener('submit',async e=>{
    e.preventDefault();if(busy||!user)return;setBusy(true);
    try{
      const data=collect();
      await refresh();await loadArchive();
      const hits=model.duplicateCandidates({...data,id:editing?.id},rows,archive);
      showDuplicates(hits);
      const unlinked=hits.filter(h=>h.kind==='manual'||h.id!==data.autoreturn_id);
      if(unlinked.length && !confirm('Possible duplicate found. Review the suggestions. Save this as a separate recovery anyway?')){status('Not saved — review possible duplicates.');return;}
      if(data.published&&!confirm('Publish this record on the team map? The vehicle, plate, VIN suffix, recovery date and location are visible to authorized team members. Private notes and source remain private.')){status('Not published.');return;}
      const q=editing?db.from(model.TABLE).update(data).eq('id',editing.id).eq('updated_at',editing.updated_at):db.from(model.TABLE).insert(data);
      const {data:saved,error}=await q.select('id');
      if(error){if(error.code==='23505')throw Error('Duplicate record or AutoReturn link already exists. Review the record list.');throw error;}
      if(!saved?.length)throw Error('Record changed or access was revoked. Refresh before retrying.');
      reset();await refresh();status(data.published?'Recovery saved and published.':'Draft saved. Not visible on the team map.');
    }catch(e){status(e.message,true);}finally{setBusy(false);}
  });
  // Google lookup is only a viewport preview. It never copies Google geocodes into the saved form.
  async function loadMap(){
    if(map)return map;
    if(!config.googleMapsApiKey)throw Error('Configure the restricted Google Maps browser key first. You may still save an address or independently supplied coordinates.');
    $('picker').hidden=false;
    if(!pickerLoading)pickerLoading=(async()=>{
      const generation=authEpoch;await model.googleMaps(config.googleMapsApiKey);if(!user||generation!==authEpoch)throw Error('Sign in again.');
      map=new google.maps.Map($('picker'),{center:{lat:45.52,lng:-122.67},zoom:11,mapTypeControl:false,streetViewControl:false});
      map.addListener('click',e=>{if(!confirm('Use this independently verified recovery location as the team map pin?'))return;const lat=e.latLng.lat(),lng=e.latLng.lng();if(!model.inBounds(lat,lng)){status('Pin outside the Oregon region.',true);return;}fields.latitude.value=lat.toFixed(6);fields.longitude.value=lng.toFixed(6);syncPin();});
      syncPin();return map;
    })().catch(e=>{pickerLoading=null;throw e;});
    return pickerLoading;
  }
  function syncPin(){
    const lat=fields.latitude.value,lng=fields.longitude.value,valid=model.inBounds(lat,lng);
    $('pinStatus').textContent=valid?'Custom pin: '+Number(lat).toFixed(6)+', '+Number(lng).toFixed(6):'No custom coordinates. The team map will geocode the reported location.';
    if(marker){marker.setMap(null);marker=null;}
    if(map&&valid){const pos={lat:+lat,lng:+lng};marker=new google.maps.Marker({map,position:pos,draggable:true,title:'Verified recovery pin'});marker.addListener('dragend',e=>{const a=e.latLng.lat(),b=e.latLng.lng();if(model.inBounds(a,b)&&confirm('Save this updated pin position in the form?')){fields.latitude.value=a.toFixed(6);fields.longitude.value=b.toFixed(6);}syncPin();});map.panTo(pos);}
  }
  for(const k of ['latitude','longitude'])fields[k].addEventListener('change',syncPin);
  $('openMap').onclick=async()=>{try{await loadMap();}catch(e){status(e.message,true);}};
  $('findAddress').onclick=async()=>{try{if(!fields.location.value.trim()||!fields.city.value.trim())throw Error('Enter a recovery location and Oregon city first.');const m=await loadMap();const results=await new Promise(resolve=>new google.maps.Geocoder().geocode({address:fields.location.value+', '+fields.city.value+', Oregon',componentRestrictions:{country:'US'}},(results,status)=>resolve({results,status})));const r=results.results?.[0];if(results.status!=='OK'||!r?.address_components?.some(c=>c.types.includes('administrative_area_level_1')&&c.short_name==='OR'))throw Error('No reliable Oregon result. Check the location.');m.setCenter(r.geometry.location);m.setZoom(16);status('Address preview only — geocoded coordinates are not saved.');}catch(e){status(e.message,true);}};
  $('clearPin').onclick=()=>{fields.latitude.value='';fields.longitude.value='';syncPin();};
  $('refresh').onclick=async()=>{try{await refresh();await loadArchive();status('Refreshed manual records. '+(archiveOK?'AutoReturn archive loaded.':'AutoReturn archive unavailable; cross-source duplicate check limited.'));}catch(e){status(e.message,true);}};
  $('newRecord').onclick=$('cancel').onclick=reset;
  $('search').oninput=$('visibility').onchange=render;
  async function applySession(session){
    const epoch=++authEpoch;user=null;$('workspace').hidden=true;$('login').hidden=true;
    if(!session){window.PDXTowReview?.deactivate();rows=[];archive=[];reset();$('picker').hidden=true;$('picker').replaceChildren();map=null;pickerLoading=null;$('records').replaceChildren();$('who').textContent='';$('login').hidden=false;status('Sign in to manage manual recoveries.');return;}
    const {data,error}=await db.from('pdxsc_recovery_admins').select('user_id').eq('user_id',session.user.id).maybeSingle();
    if(epoch!==authEpoch)return;
    if(error||!data){$('login').hidden=false;status('This account is not an authorized recovery-map admin.',true);await db.auth.signOut();return;}
    user=session.user;$('who').textContent=user.email||'Authorized admin';
    try{await refresh();await loadArchive();if(epoch!==authEpoch)return;reset();$('workspace').hidden=false;window.PDXTowReview?.activate(db,archive);
      try{const requested=new URLSearchParams(window.location.search).get('manual');const r=rows.find(r=>r.id===requested);if(r)edit(r);}catch(_){}
      status(archiveOK?'Ready. AutoReturn duplicate review is available.':'Ready. AutoReturn archive unavailable; cross-source duplicate review is limited.');}catch(e){if(epoch===authEpoch){$('login').hidden=false;status(e.message,true);}}
  }
  $('loginForm').onsubmit=async e=>{e.preventDefault();if(busy)return;setBusy(true);try{const {data,error}=await db.auth.signInWithPassword({email:$('email').value.trim(),password:$('password').value});if(error)throw error;$('password').value='';await applySession(data.session);}catch(e){status(e.message,true);}finally{setBusy(false);}};
  $('logout').onclick=async()=>{try{const {error}=await db.auth.signOut();if(error)throw error;rows=[];archive=[];reset();await applySession(null);}catch(e){status(e.message,true);}};
  async function init(){
    try{db=model.client(config,true);db.auth.onAuthStateChange?.(event=>{if(event==='SIGNED_OUT')window.setTimeout(()=>{rows=[];archive=[];reset();void applySession(null);},0);});const {data,error}=await db.auth.getSession();if(error)throw error;await applySession(data.session);}
    catch(e){status(e.message,true);}
  }
  init();
})();
