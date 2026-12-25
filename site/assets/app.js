/* Oregon Tow & Recovery Tracker — static client, no tracking or analytics. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const state = { records:[], demo:false, tab:'all', limit:30, map:null, mapsRequested:false, mapGeneration:0, manual:[], overrides:[], manualDB:null, manualLoading:false, mapCleanup:null, mapReady:false, authEpoch:0, mapUser:null, mapPeriodDefault:true, mapVehicleQuery:'', bridge:{sync:null,alerts:[],error:''} };
  const recovery = window.PDXRecovery;
  const isManual = r => r.source === 'manual';
  const sourceLabel = r => isManual(r) ? (recovery.TYPES[r.recovery_type] || 'Manual recovery') : r.linked_manual_type ? 'AutoReturn + '+(recovery.TYPES[r.linked_manual_type]||'manual recovery') : r.reviewed_source ? 'AutoReturn + PDXSC review' : 'AutoReturn';
  const mapArchive = () => recovery.applySourceAlerts(recovery.applyOverrides(state.records,state.overrides),state.bridge.alerts);
  const allRecoveryRecords = (source='all') => recovery.merged((state.demo?[]:mapArchive().filter(isStolenRelated)),state.manual,source);
  const editLink = r => '<a class="pin-edit" href="recovery-admin.html?'+(isManual(r)?'manual='+encodeURIComponent(r.database_id):'tow='+encodeURIComponent(r.id))+'">'+(isManual(r)?'Edit report / pin':'Correct location / pin')+' ↗</a>';
  const label = {
    stolen_recovery:'Stolen recovery', possible_stolen:'Possible stolen (unconfirmed)', needs_review:'Review needed', impound:'Impound',
    parking:'Parking / construction', private_property:'Private property impound', abandoned:'Abandoned', collision:'Collision',
    traffic:'Traffic / hazard', other:'Other'
  };
  const agencyLabel = {PPB:'Portland Police',MCSO:'Multnomah Sheriff',TRIMET:'TriMet / Transit Police',PORT_POLICE:'Port of Portland Police',PBOT:'PBOT',OTHER:'Other / unknown'};
  const html = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const norm = value => String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g,'');
  const vinLastFour = record => {
    const known = norm(record.vin_last4);
    if (/^[A-Z0-9]{4}$/.test(known)) return known;
    const full = norm(record.vin);
    return /^[A-HJ-NPR-Z0-9]{17}$/.test(full) ? full.slice(-4) : '';
  };
  const maskedVin = record => vinLastFour(record) ? '••••' + vinLastFour(record) : 'Not available';
  const parsedDate = record => new Date(record.recovery_date ? record.recovery_date+'T12:00:00-08:00' : (record.towed_at || record.towed_at_raw || 0));
  // Tow date is displayed in Pacific time, so month/year pin colors use Pacific time too.
  const DATE_FORMAT = new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',year:'numeric',month:'numeric'});
  const MONTH_COLORS = ['#3B82F6','#8B5CF6','#14B8A6','#22C55E','#84CC16','#EAB308',
                        '#F97316','#EF4444','#EC4899','#A855F7','#06B6D4','#64748B'];
  const MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  function pacificMonthYear(date=new Date()) {
    const parts = DATE_FORMAT.formatToParts(date);
    return {year:parts.find(x=>x.type==='year')?.value || '',month:Number(parts.find(x=>x.type==='month')?.value || 0)};
  }
  function recoveryMonthYear(r) {
    if (isManual(r)) return {year:r.recovery_date.slice(0,4),month:Number(r.recovery_date.slice(5,7))};
    const d = parsedDate(r);
    if (Number.isFinite(+d) && +d > 0) {
      return pacificMonthYear(d);
    }
    const raw = String(r.towed_at || r.towed_at_raw || '');
    const m = raw.match(/^(20\d\d)[-/](0?[1-9]|1[0-2])(?:[-/]|$)/);
    return m ? {year:m[1],month:Number(m[2])} : {year:'',month:0};
  }
  function monthLegend() {
    const el=$('mapMonthLegend');
    if(el) el.innerHTML=MONTH_NAMES.map((name,i)=>`<span class="legend-month"><span class="legend-dot" style="background:${MONTH_COLORS[i]}"></span>${name}</span>`).join('');
  }
  function populateMapYears() {
    const select=$('mapYear');
    if(!select) return;
    const previous=select.value;
    const current=pacificMonthYear();
    // Include all tow years (not just stolen records) and the current year even if empty.
    const years=[...new Set([current.year,...state.records.concat(state.manual).map(r=>recoveryMonthYear(r).year)].filter(Boolean))].sort((a,b)=>Number(b)-Number(a));
    select.innerHTML='<option value="all">All years</option>'+years.map(year=>`<option value="${year}">${year}</option>`).join('');
    select.value=previous==='all'||years.includes(previous)?previous:current.year;
  }
  function setCurrentMapPeriod() {
    state.mapPeriodDefault=true;
    populateMapYears();
    const current=pacificMonthYear();
    $('mapMonth').value=String(current.month);
    $('mapYear').value=current.year;
  }
  function matchesMapPeriod(r) {
    const month=$('mapMonth').value,year=$('mapYear').value;
    if(month==='all'&&year==='all')return true;
    const date=recoveryMonthYear(r);
    return (month==='all'||date.month===Number(month))&&(year==='all'||date.year===year);
  }
  const showDate = rec => {
    if(isManual(rec)) return new Date(rec.recovery_date+'T12:00:00-08:00').toLocaleDateString('en-US',{timeZone:'America/Los_Angeles',year:'numeric',month:'short',day:'numeric'});
    const d = parsedDate(rec);
    return !Number.isNaN(+d) && +d > 0
      ? d.toLocaleString('en-US',{timeZone:'America/Los_Angeles',year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}) + ' PT'
      : rec.towed_at_raw || 'Date unavailable';
  };
  const mapsLink = value => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(value);
  // Used for geocoding only. Never replace the original source 'Towed From' text.
  // PPB and PBOT serve Portland; other Oregon tows may originate statewide.
  function mapQuery(r) {
    const pickup = String(r.towed_from || '').trim();
    if (!pickup) return '';
    if (/(?:\bOregon\b|,\s*OR\b)/i.test(pickup)) return pickup;
    if (/\b(?:Portland|Gresham|Beaverton|Hillsboro|Tigard|Lake Oswego|Milwaukie|Oregon City|Troutdale|Salem|Eugene|Bend|Medford|Ashland|Corvallis|Albany|Newberg|Aurora)\b/i.test(pickup)) return pickup + ', Oregon';
    const agency = String(r.agency || '').toUpperCase();
    const towedBy = String(r.towed_by || '').toUpperCase();
    if (agency === 'PPB' || towedBy.startsWith('PBOT')) return pickup + ', Portland, Oregon';
    return pickup + ', Oregon';
  }
  const mapAnchor = (value, r) => (value || (r && (isManual(r)||r.location_corrected) && recovery.inBounds(r.lat,r.lng))) ? `<a href="${html(mapsLink(r && (isManual(r)||r.location_corrected) && recovery.inBounds(r.lat,r.lng) ? r.lat+','+r.lng : r ? mapQuery(r) : value))}" target="_blank" rel="noopener noreferrer">Google Maps ↗</a>` : '<span class="muted">Location not supplied</span>';
  const isMapTab = () => state.tab === 'map' || state.tab === 'stolenMap';
  const isStolenRelated = r => r.reason_category === 'stolen_recovery' || r.reason_category === 'possible_stolen';
  // Evidence is a Reason dropdown filter, not a separate classification: keep stolen counts unchanged.
  const isEvidenceTow = r => /\bEVID(?:ENCE)?\b|\b(?:INVESTIGATIVE|INVESTIGATION)\s+HOLD\b/i.test([r.reason_raw || '', r.status || ''].join(' '));
  function displayedCategory(r) {
    // Backward compatibility: older published JSON categorized POSSSTLN as needs_review.
    // Explicitly negative wording never establishes possible theft.
    const raw = String(r.reason_raw || '');
    if (/\bNOT\s+(?:REPORTED\s+)?(?:STOLEN|STLN)\b/i.test(raw)) return 'needs_review';
    if (/\b(?:POSSSTLN|POSSTLN|POSSSTOLEN)\b|\b(?:POSS(?:IBLE)?|SUSPECTED|UNCONFIRMED)\s+(?:STOLEN|STLN)\b/i.test(raw)) return 'possible_stolen';
    return r.reason_category;
  }
  const safeURL = value => {try {const url=new URL(value);return url.protocol === 'https:' && url.hostname === 'search.autoreturn.com' && url.pathname === '/find-vehicle/details' ? url.href : '';} catch{return '';}};
  function vehicleKey(r) {
    // A full VIN is a stronger identifier. Plate+state+model is only a possible match.
    if (/^[A-HJ-NPR-Z0-9]{17}$/.test(norm(r.vin))) return 'vin:' + norm(r.vin);
    const plate = norm(r.license_plate), region = norm(r.license_state);
    const model = norm(String(r.vehicle||'').replace(/\b(?:WHITE|BLACK|SILVER|GRAY|GREY|BLUE|RED|GREEN|BROWN|GOLD|BEIGE|TAN|YELLOW)\b/ig,''));
    return plate && region && model ? 'possible:' + plate + ':' + region + ':' + model : 'unique:' + r.id;
  }
  function vehicleHistory(r) {
    const key = vehicleKey(r);
    // When one record has full VIN and another only a masked VIN, do not silently join.
    return state.records.filter(x => {
      if (vehicleKey(x) !== key) return false;
      // Two different visible VIN suffixes must never be treated as one vehicle.
      return !(r.vin_last4 && x.vin_last4 && norm(r.vin_last4) !== norm(x.vin_last4));
    }).sort((a,b)=>+parsedDate(b)-+parsedDate(a));
  }
  // Match the source vehicle description without inferring a make or model.
  // Normalization makes CRV, CR-V and CR V equivalent.
  function matchesMapVehicle(r) {
    return !state.mapVehicleQuery || norm(r.vehicle).includes(state.mapVehicleQuery);
  }
  function resetMapVehicleFilter() {
    state.mapVehicleQuery='';
    const input=$('mapVehicleInput');if(input)input.value='';
  }
  function activeRecords() {
    const search = $('q').value.trim(), q = norm(search);
    const from = $('from').value, to = $('to').value;
    const reason = (state.tab === 'stolen' || state.tab === 'stolenMap') ? 'stolen_related' : $('reason').value;
    const pool=state.tab==='stolenMap' ? allRecoveryRecords($('mapSource').value) : state.tab==='map' ? mapArchive() : state.records;
    return pool.filter(r => {
      if (reason === 'stolen_related' && !isStolenRelated(r)) return false;
      if (reason === 'evidence_hold' && !isEvidenceTow(r)) return false;
      if (reason !== 'all' && reason !== 'stolen_related' && reason !== 'evidence_hold' && r.reason_category !== reason) return false;
      if ($('agency').value !== 'all' && r.agency !== $('agency').value) return false;
      if (isMapTab()&&(!matchesMapPeriod(r)||!matchesMapVehicle(r))) return false;
      if (state.tab === 'stolenMap' && $('mapStatus').value !== 'all' && r.reason_category !== $('mapStatus').value) return false;
      if (from||to) {
        const date = r.recovery_date || recovery.datePT(r.towed_at||r.towed_at_raw);
        if (from && (!date || date < from)) return false;
        if (to && (!date || date > to)) return false;
      }
      if (!q) return true;
      const searchFields = [r.license_plate, r.license_state, r.vehicle, r.towed_by, r.reason_raw, r.tr_number, r.id].map(norm);
      if (searchFields.some(s => s.includes(q))) return true;
      // Search the ORIGINAL reported pickup address (not the tow yard).
      // Direct matches handle a street number, street name, or complete address.
      // Separate terms also match addresses with omitted directions or punctuation:
      // e.g. "7354 86th" matches "7354 SE 86TH AVE".
      const pickup = norm(r.towed_from);
      if (pickup && pickup.includes(q)) return true;
      const addressTerms = search.split(/[\s,/#-]+/).map(norm).filter(Boolean);
      if (pickup && addressTerms.length > 1 && addressTerms.every(term => pickup.includes(term))) return true;
      // A full VIN is only a POSSIBLE suffix match if source reveals last four.
      if (r.vin && norm(r.vin).includes(q)) return true;
      if (r.vin_last4 && q.length >= 4 && (q === norm(r.vin_last4) || q.slice(-4) === norm(r.vin_last4))) return true;
      return false;
    }).sort((a,b)=> $('sort').value === 'oldest' ? +parsedDate(a)-+parsedDate(b) : +parsedDate(b)-+parsedDate(a));
  }
  function pill(r) { return `<span class="pill ${html(r.reason_category || 'other')}">${html(label[r.reason_category] || 'Other')}</span>`; }
  function card(r) {
    const plate = [r.license_plate,r.license_state].filter(Boolean).join(' · ') || 'Unknown plate';
    return `<article class="record"><div>
      <div class="record-title">${html(r.vehicle || 'Unknown vehicle')}<small>${html(plate)} · VIN ${html(maskedVin(r))} · AutoReturn #${html(r.id)}</small></div>
      <div class="record-meta"><span>◷ ${html(showDate(r))}</span><span>◆ ${html(agencyLabel[r.agency] || r.towed_by || 'Unknown agency')}</span><span>● ${html(r.status || 'Unknown status')}</span></div>
      </div><div class="record-actions">${pill(r)}<button data-history="${html(r.id)}">View tow history →</button></div>
      <div class="record-data"><div><strong>Reason listed</strong>${html(r.reason_raw || 'Not provided')}</div><div><strong>Towed from</strong>${html(r.towed_from || 'Not provided')}</div><div><strong>Tow company / yard</strong>${html(r.tow_company || 'Not provided')}</div></div></article>`;
  }
  function render() {
    // One existing team authorization gates all four views, not just the maps.
    $('trackerPrivate').hidden=!state.mapReady;
    $('mapLogin').hidden=state.mapReady;
    $('mapSession').hidden=!state.mapReady;
    $('mapPrivate').hidden=!state.mapReady;
    $('updated').hidden=!state.mapReady;
    if(!state.mapReady){
      $('records').innerHTML='';
      $('resultDescription').textContent='';
      for(const id of ['countAll','countStolen','countMatches','stolenBreakdown']) $(id).textContent='—';
      $('more').hidden=true;
      return;
    }
    const records = activeRecords();
    $('countAll').textContent = state.records.length.toLocaleString();
    const confirmed = state.records.filter(r=>r.reason_category==='stolen_recovery').length;
    const possible = state.records.filter(r=>r.reason_category==='possible_stolen').length;
    $('countStolen').textContent = (confirmed+possible).toLocaleString();
    $('stolenBreakdown').textContent = `${confirmed} recovered · ${possible} possible`;
    $('countMatches').textContent = records.length.toLocaleString();
    $('resultTitle').textContent = state.tab === 'stolen' ? 'Stolen-related tow records (confirmed + possible)' : 'Recent tow records';
    $('resultDescription').textContent = `${records.length.toLocaleString()} matching records · ${$('sort').value === 'oldest' ? 'oldest first' : 'newest first'}`;
    for (const b of document.querySelectorAll('[data-tab]')) b.classList.toggle('active',b.dataset.tab===state.tab);
    $('resultsView').hidden = isMapTab();
    $('mapView').hidden = !isMapTab();
    $('mapFilterPanel').hidden = !isMapTab();
    $('mapRecoveryFilters').hidden = state.tab !== 'stolenMap';
    $('mapModeHelp').hidden = state.tab !== 'stolenMap';
    $('mapRecoveryLegendHelp').hidden = state.tab !== 'stolenMap';
    $('mapMonthLegend').hidden = state.tab !== 'stolenMap'||$('mapMode').value==='density';
    if (!isMapTab()) { state.mapGeneration++; if(state.mapCleanup){state.mapCleanup();state.mapCleanup=null;} }
    if (isMapTab()) {
      const stolenOnly = state.tab === 'stolenMap';
      $('mapTitle').textContent = stolenOnly ? 'Team-only stolen vehicle recovery map' : 'Tow pickup locations';
      $('mapDescription').textContent = (stolenOnly ? 'Includes AutoReturn, team recoveries and reviewed stolen-car database matches. Possible stolen records are unconfirmed. · ' : '') + 'Pins indicate reported recovery / pickup locations, NOT where vehicles were originally stolen. Locations may be approximate.';
      showMap(records);
      return;
    }
    $('records').innerHTML = records.length ? records.slice(0,state.limit).map(card).join('') : '<div class="empty">No tow records match these filters. Try another plate, VIN suffix, pickup street/number, or date range.</div>';
    $('more').hidden = records.length <= state.limit;
    $('more').textContent = `Load more (${Math.min(records.length-state.limit,30)} next)`;
  }
  function feeMarkup(record) {
    const fees = Array.isArray(record.fee_details) ? record.fee_details : [];
    if (!fees.length) return '';
    return `<p class="fine">Fee details listed at time of collection (may change): ${fees.map(f => `${html(f.label)}: ${html(f.amount)}`).join(' · ')}</p>`;
  }
  function showHistory(id) {
    if(!state.mapReady)return;
    const r = (state.mapReady&&isMapTab()?mapArchive().concat(state.manual):state.records).find(x=>String(x.id)===String(id));
    if (!r) return;
    if(isManual(r)){
      $('detailContent').innerHTML=`<h2 class="detail-title">${html(r.vehicle)}</h2><p class="detail-subtitle">${html(sourceLabel(r))} · ${html(showDate(r))}</p><p>${pill(r)}</p><p>Reported recovery: ${html(r.towed_from)} · ${mapAnchor(r.towed_from,r)}</p><p>Plate: ${html([r.license_plate,r.license_state].filter(Boolean).join(' · ')||'Not provided')} · VIN ${html(maskedVin(r))}</p>${r.autoreturn_id && state.records.some(x=>String(x.id)===String(r.autoreturn_id))?`<p><button data-history="${html(r.autoreturn_id)}">View linked AutoReturn record →</button></p>`:''}<p class="fine">Team-reported recovery, not a tow record. An entry is not independent proof of ownership or theft.</p>`;
      $('detailModal').hidden=false;document.body.style.overflow='hidden';$('closeDetail').focus();return;
    }
    const history = vehicleHistory(r);
    const possible = vehicleKey(r).startsWith('possible:');
    const title = r.vehicle || 'Vehicle record';
    const plate = [r.license_plate, r.license_state].filter(Boolean).join(' · ') || 'Unknown plate';
    $('detailContent').innerHTML = `<h2 id="detailTitle" class="detail-title">${html(title)}</h2>
      <p class="detail-subtitle">License ${html(plate)} · VIN ${html(maskedVin(r))}</p>
      ${state.manual.find(m=>String(m.autoreturn_id)===String(r.id))?`<p><button data-history="${html(state.manual.find(m=>String(m.autoreturn_id)===String(r.id)).id)}">View linked manual recovery report →</button></p>`:''}
      ${state.mapReady&&r.location_corrected?'<p class="notice">Team-corrected recovery location: '+html(r.towed_from)+' · '+mapAnchor(r.towed_from,r)+'</p>':''}
      ${possible ? '<p class="notice demo">Possible history match: grouped by plate, state, and vehicle description. Plates can be reassigned; the source masks VINs. This does not confirm a single vehicle identity.</p>' : ''}
      <div class="detail-stats"><div><strong>${history.length}</strong><span>Matching tow records</span></div><div><strong>${history.filter(isStolenRelated).length}</strong><span>Stolen-related records (incl. possible)</span></div><div><strong>${html(r.license_state||'—')}</strong><span>Plate state</span></div></div>
      <h3>Recorded tow timeline</h3><div class="timeline">${history.map(x=>`
      <div class="timeline-item"><strong>${html(showDate(x))}</strong> ${pill(x)}<p>${html(x.reason_raw||'Unspecified reason')} · ${html(x.status||'Unknown status')}</p>
        ${vinLastFour(x) ? `<p class="fine">VIN ${html(maskedVin(x))}</p>` : ''}
        <p>Picked up: ${html(x.towed_from||'Location unavailable')} · ${mapAnchor(x.towed_from, x)}</p>
        <p>Agency: ${html(agencyLabel[x.agency]||x.towed_by||'Unknown')} · Storage: ${html(x.tow_company||'Unknown')}</p>
        ${x.tow_company_address?`<p>Storage yard: ${html(x.tow_company_address)}</p>`:''}
        ${feeMarkup(x)}
        <p>Record #${html(x.id)} ${safeURL(x.source_url)?`· <a href="${html(safeURL(x.source_url))}" target="_blank" rel="noopener noreferrer">Original AutoReturn record ↗</a>`:''}</p>
        ${(x.status_history||[]).length>1?`<p class="fine">Observed status changes: ${html(x.status_history.map(s=>s.status).join(' → '))}</p>`:''}
      </div>`).join('')}</div><p class="fine">Only history actually present in this archive is shown; absence does not mean the vehicle was never previously towed.</p>`;
    $('detailModal').hidden = false;
    document.body.style.overflow = 'hidden';
    $('closeDetail').focus();
  }
  function closeHistory(){ $('detailModal').hidden=true; document.body.style.overflow=''; }
  function fallbackMap(records, message) {
    $('map').innerHTML = `<div class="map-message"><div style="font-size:40px">⌖</div><strong>Google Maps integration</strong><p>${html(message)}</p></div>`;
    const locations = records.filter(r=>r.towed_from||validOregonPoint(r)).slice(0,state.tab==='stolenMap'?Number.MAX_SAFE_INTEGER:100);
    $('mapFallback').innerHTML = locations.length ? `<strong>${state.tab === 'stolenMap' ? 'Recovered / possible stolen' : 'Tow'} locations in Google Maps</strong>
      <p class="map-link-help">Select a vehicle to view its full tow details and available history. Select Google Maps to open its reported pickup location.</p>
      ${locations.map(r=>`<div class="map-link-row"><button type="button" class="map-vehicle-button" data-history="${html(r.id)}" aria-label="View tow details for ${html(r.vehicle || 'Unknown vehicle')}">${html(r.vehicle || 'Unknown vehicle')}</button> · ${html(sourceLabel(r))} · ${html(label[r.reason_category] || 'Tow')} · ${html(showDate(r))} · ${html(r.towed_from||'Custom pin')} · ${mapAnchor(r.towed_from, r)} ${editLink(r)}</div>`).join('')}` : 'No tow pickup locations available for this selection.';
  }
  // Google Maps geocodes are cached locally for at most 28 days (not permanently).
  // A new website visitor may still incur geocoding charges. See Google Maps terms.
  const GEO_CACHE_KEY = 'pdx-stolen-recovery-geocodes-v2-public-only';
  const GEO_CACHE_MS = 28 * 24 * 60 * 60 * 1000;
  // Only public archive coordinates may be stored persistently. Team-derived
  // coordinates and unsuccessful-attempt timestamps live in this signed-in page only.
  const teamGeoMemory = new Map(), recentLookupAttempts = new Map();
  const RETRY_MS = 15 * 60 * 1000;
  const sleep = ms => new Promise(done => window.setTimeout(done, ms));
  function freshPoint(item) {
    const age = Date.now() - item?.time;
    return age >= 0 && age < GEO_CACHE_MS && validOregonPoint(item);
  }
  function clearTeamGeoMemory() {
    teamGeoMemory.clear(); recentLookupAttempts.clear();
  }
  function geocodeOnce(geocoder, query) {
    return new Promise(resolve => {
      const timer=window.setTimeout(()=>resolve({results:[],status:'TIMEOUT'}),12000);
      const finish=(results,status)=>{window.clearTimeout(timer);resolve({results,status});};
      try {
        geocoder.geocode({address:query,region:'US',componentRestrictions:{country:'US'}},finish);
      } catch (_) { finish([],'ERROR'); }
    });
  }
  function loadGeoCache() {
    try {
      const entries = JSON.parse(localStorage.getItem(GEO_CACHE_KEY) || '{}');
      const clean = Object.create(null);
      for (const [query, item] of Object.entries(entries)) {
        if (freshPoint(item)) clean[query] = {lat:Number(item.lat),lng:Number(item.lng),time:item.time};
      }
      localStorage.setItem(GEO_CACHE_KEY, JSON.stringify(clean));
      return clean;
    } catch (_) { return {}; }
  }
  function saveGeoCache(cache) {
    try { localStorage.setItem(GEO_CACHE_KEY, JSON.stringify(cache)); } catch (_) { /* optional */ }
  }
  function validOregonPoint(p) {
    const lat = Number(p?.lat), lng = Number(p?.lng);
    return p?.lat != null && p?.lng != null && Number.isFinite(lat) && Number.isFinite(lng) &&
           lat >= 41.8 && lat <= 46.3 && lng >= -124.9 && lng <= -116.3;
  }
  function verifiedQuery(r) {
    const pickup = String(r.towed_from || '').trim();
    if (!pickup) return '';
    // Don't guess a city for a statewide agency or generic street name.
    const hasOregon = /\bOregon\b|,\s*OR\b/i.test(pickup);
    const hasCity = /\b(?:Portland|Gresham|Beaverton|Hillsboro|Tigard|Lake Oswego|Milwaukie|Oregon City|Troutdale|Salem|Eugene|Bend|Medford|Ashland|Corvallis|Albany|Newberg|Aurora|Vancouver)\b/i.test(pickup);
    const portlandAgency = /^(?:PPB|PBOT)/i.test(String(r.agency || '')) ||
      /^(?:PPB|PBOT|Portland Police)/i.test(String(r.towed_by || ''));
    return hasOregon || hasCity || portlandAgency ? mapQuery(r) : '';
  }
  function showMapLinks(records, includeAll = false) {
    const locations = records.filter(r => r.towed_from);
    const rows = includeAll ? locations : locations.slice(0,100);
    $('mapFallback').innerHTML = rows.length ?
      `<details ${includeAll ? '' : 'open'}><summary>Browse ${locations.length.toLocaleString()} reported pickup location(s) and vehicle records</summary>
      <p class="map-link-help">Vehicle name opens recovery details or tow history; Google Maps opens the reported location.</p>
      ${rows.map(r => `<div class="map-link-row"><button type="button" class="map-vehicle-button" data-history="${html(r.id)}">${html(r.vehicle || 'Unknown vehicle')}</button> · ${html(sourceLabel(r))} · ${html(label[r.reason_category] || 'Tow')} · ${html(showDate(r))} · ${html(r.towed_from||'Custom pin')} · ${mapAnchor(r.towed_from, r)} ${editLink(r)}</div>`).join('')}</details>` :
      'No reported pickup locations are available for this selection.';
  }
  function mapProgress(message) {
    const el = $('mapProgress');
    if (el) el.textContent = message;
  }
  async function googleReady(records) {
    const generation = ++state.mapGeneration;
    if(state.mapCleanup) {state.mapCleanup();state.mapCleanup=null;}
    const mapEl = $('map');
    mapEl.innerHTML = '';
    const config = window.TOW_TRACKER_CONFIG || {};
    const mapOptions = {center:{lat:44.7,lng:-122.7},zoom:7,mapTypeControl:false,streetViewControl:false};
    if (config.googleMapsMapId) mapOptions.mapId = config.googleMapsMapId;
    let map;
    try { map = new google.maps.Map(mapEl,mapOptions); }
    catch (error) { fallbackMap(records, 'Google Maps could not initialize: '+error.message); return; }
    state.map = map;
    const mapType = state.tab;
    const stolenOnly = mapType === 'stolenMap';
    // Every filtered stolen-related vehicle is considered; the general tow map stays capped
    // to avoid geocoding thousands of non-stolen records at a time.
    const candidates = stolenOnly ? records : records.slice(0,25);
    showMapLinks(records, stolenOnly);
    mapProgress(`Preparing ${candidates.length.toLocaleString()} ${stolenOnly?'stolen-related':'tow'} record(s) for mapping…`);
    const bounds = new google.maps.LatLngBounds();
    const info = new google.maps.InfoWindow();
    const geocoder = new google.maps.Geocoder();
    const cache = loadGeoCache();
    const mode=stolenOnly?$('mapMode').value:'pins';
    const plotted=new Set(), points=[];
    let markers=[], densityCircles=[], zoomListener=null, projectionListener=null, advanced=null, pinCount=0;
    function clearVisuals(){
      info.close();
      for(const m of markers){if(typeof m.setMap==='function') m.setMap(null);else m.map=null;}
      for(const c of densityCircles)c.setMap(null);
      markers=[];densityCircles=[];
    }
    state.mapCleanup=()=>{clearVisuals();zoomListener?.remove();projectionListener?.remove();};
    if (config.googleMapsMapId && google.maps.importLibrary) {
      try { advanced = await google.maps.importLibrary('marker'); } catch (_) {}
    }
    if (state.mapGeneration !== generation || state.tab !== mapType) return;
    function describe(r){
      return `<strong>${html(r.vehicle || 'Unknown vehicle')}</strong>
        <p>${html(sourceLabel(r))} · ${html(label[r.reason_category] || 'Tow')} · ${html(showDate(r))}</p>
        <p>${r.location_corrected?'Team-corrected recovery/pickup':'Reported recovery/pickup'}: ${html(r.towed_from || 'Unknown')}</p>
        ${r.location_corrected&&r.original_towed_from?'<p>Original tow location: '+html(r.original_towed_from)+'</p>':''}
        ${r.reviewed_source?'<p>PDXSC reviewed · Original tow reason: '+html(r.reason_raw||'Not supplied')+'</p>':''}
        <p><button class="map-vehicle-button" type="button" data-history="${html(r.id)}">View ${isManual(r)?'recovery details':'vehicle details &amp; tow history'} →</button></p>
        <p>${mapAnchor(r.towed_from,r)} ${editLink(r)}</p>${r.linked_manual_id?`<p><button class="map-vehicle-button" data-history="${html(r.linked_manual_id)}">View linked manual report →</button></p>`:''}`;
    }
    function singleMarker(point,r){
      const possible=r.reason_category==='possible_stolen', month=recoveryMonthYear(r);
      const color=stolenOnly&&month.month?MONTH_COLORS[month.month-1]:(possible?'#f3bb4b':r.reason_category==='stolen_recovery'?'#df4358':'#368edb');
      const glyph=(isManual(r)?'M':'')+(possible?'?':'');
      const glyphColor=month.month===5||month.month===6?'#202938':'#ffffff';
      let marker;
      if(advanced?.AdvancedMarkerElement && advanced?.PinElement){
        const pin=new advanced.PinElement({background:color,borderColor:'#1d293a',glyphColor,glyph});
        marker=new advanced.AdvancedMarkerElement({map,position:point,title:r.vehicle||'Vehicle',content:pin.element});
      }else{
        marker=new google.maps.Marker({map,position:point,title:r.vehicle||'Vehicle',icon:{path:google.maps.SymbolPath.CIRCLE,scale:11,fillColor:color,fillOpacity:1,strokeColor:'#142030',strokeWeight:2},label:glyph?{text:glyph,color:glyphColor,fontWeight:'bold',fontSize:'12px'}:undefined});
      }
      marker.addListener('click',()=>{info.setContent(describe(r));info.open({map,anchor:marker});});markers.push(marker);
    }
    function groupsAtZoom(pixelSize) {
      const zoom=map.getZoom()||7, projection=map.getProjection();
      const groups=new Map();
      for(const p of points){
        const w=projection?.fromLatLngToPoint(new google.maps.LatLng(p.point));
        const scale=2**zoom;
        // Group in world pixel cells, keeping identical locations accessible at maximum zoom.
        const key=w?Math.floor(w.x*scale/pixelSize)+':'+Math.floor(w.y*scale/pixelSize):p.point.lat.toFixed(4)+':'+p.point.lng.toFixed(4);
        if(!groups.has(key))groups.set(key,[]);
        groups.get(key).push(p);
      }
      return [...groups.values()];
    }
    function clusterMarker(group){
      const pos={lat:group.reduce((a,p)=>a+p.point.lat,0)/group.length,lng:group.reduce((a,p)=>a+p.point.lng,0)/group.length};
      const m=new google.maps.Marker({map,position:pos,title:group.length+' recovery records',
        icon:{path:google.maps.SymbolPath.CIRCLE,scale:Math.min(23,12+Math.log2(group.length)*2),fillColor:'#185b9f',fillOpacity:.93,strokeColor:'#d2ebff',strokeWeight:2},label:{text:String(group.length),color:'#fff',fontWeight:'bold',fontSize:'12px'}});
      m.addListener('click',()=>{
        const buttons=group.map(({r})=>`<p><button class="map-vehicle-button" data-history="${html(r.id)}">${html(r.vehicle||'Vehicle')}</button> · ${html(showDate(r))} · ${html(sourceLabel(r))} ${editLink(r)}</p>`).join('');
        info.setContent(`<strong>${group.length} records at/near this location</strong><div style="max-height:260px;overflow:auto">${buttons}</div>`);
        info.open({map,anchor:m});
      });markers.push(m);
    }
    function visualize(){
      if(state.mapGeneration!==generation||state.tab!==mapType)return;
      clearVisuals();
      if(!points.length)return;
      if(mode==='density'){
        // Custom count-weighted density layer; does not use the retired Google HeatmapLayer.
        const groups=groupsAtZoom(45), peak=groups.reduce((n,g)=>Math.max(n,g.length),1);
        const zoom=map.getZoom()||7;
        const metersPerPixel=156543.03392*Math.cos((map.getCenter()?.lat()||45)*Math.PI/180)/(2**zoom);
        for(const g of groups){
          const center={lat:g.reduce((a,p)=>a+p.point.lat,0)/g.length,lng:g.reduce((a,p)=>a+p.point.lng,0)/g.length};
          const intensity=Math.log(1+g.length)/Math.log(1+peak);
          const radius=Math.max(25,42*metersPerPixel);
          const color=intensity>.8?'#ef2725':intensity>.48?'#f89e1b':'#ffda55';
          // Concentric translucent circles produce a heat-style visual with a count legend.
          for(const [r,opacity] of [[1,.10],[.67,.18],[.35,.32]]){
            densityCircles.push(new google.maps.Circle({map,center,radius:radius*r,fillColor:color,fillOpacity:opacity*(.45+.55*intensity),strokeOpacity:0,clickable:false}));
          }
        }
      }else if(mode==='cluster'){
        for(const group of groupsAtZoom(55)){if(group.length===1)singleMarker(group[0].point,group[0].r);else clusterMarker(group);}
      }else{
        // Group only identical/nearly identical locations so overlapping markers never hide records.
        const exact=new Map();for(const p of points){const k=p.point.lat.toFixed(6)+':'+p.point.lng.toFixed(6);if(!exact.has(k))exact.set(k,[]);exact.get(k).push(p);}
        for(const g of exact.values()){if(g.length===1)singleMarker(g[0].point,g[0].r);else clusterMarker(g);}
      }
    }
    function addPin(pos,r){
      if(state.mapGeneration!==generation||state.tab!==mapType||!validOregonPoint(pos))return;
      const point={lat:Number(pos.lat),lng:Number(pos.lng)};
      points.push({point,r});bounds.extend(point);plotted.add(String(r.id));pinCount++;
    }
    // Process repeated pickup addresses once, but pin every recovered vehicle.
    const groups = new Map();
    let missingLocation = 0;
    for (const r of candidates) {
      if (validOregonPoint(r) && r.lat != null && r.lng != null) {
        addPin({lat:r.lat,lng:r.lng},r);
      } else {
        const query = verifiedQuery(r);
        if (!query) { missingLocation++; continue; }
        const key = query.trim().toUpperCase();
        if (!groups.has(key)) groups.set(key,{query,records:[]});
        groups.get(key).records.push(r);
      }
    }
    let done = 0, unmapped = missingLocation, failed = false;
    const total = groups.size, pending = [];
    // First pass: place ALL cached coordinates and verified custom pins immediately.
    // Never delay cached hits. Private addresses stay in memory for the current login.
    for (const [key, entry] of groups) {
      const cacheable=entry.records.every(r=>!isManual(r)&&!r.location_corrected&&!r.linked_manual_id);
      const point = cacheable ? cache[key] : teamGeoMemory.get(key);
      const attemptKey = (cacheable?'public:':'team:')+key;
      if(freshPoint(point)) {
        entry.records.forEach(r=>addPin(point,r)); done++;
      } else if(Date.now()-(recentLookupAttempts.get(attemptKey)??-Infinity)<RETRY_MS) {
        unmapped+=entry.records.length; done++;
      } else {
        pending.push({key,entry,cacheable,attemptKey});
      }
    }
    function fitPoints(){
      if(points.length===1){map.setCenter(points[0].point);map.setZoom(12);}
      else if(points.length>1){if(points.every(p=>p.point.lat===points[0].point.lat&&p.point.lng===points[0].point.lng)){map.setCenter(points[0].point);map.setZoom(14);}else map.fitBounds(bounds);}
    }
    const reportProgress = () => mapProgress(`${pinCount.toLocaleString()} pin(s) placed · ${done}/${total} pickup address(es) checked${unmapped?' · '+unmapped+' without reliable coordinates':''}`);
    if(points.length)fitPoints();
    visualize();reportProgress();
    if(mode!=='pins'){zoomListener=map.addListener('zoom_changed',visualize);projectionListener=map.addListener('projection_changed',visualize);}
    // Second pass: contact Google only for new/expired addresses.
    // Pace actual network calls, not the cached addresses, and never guess coordinates.
    for (let i=0;i<pending.length;i++) {
      const {key,entry,cacheable,attemptKey}=pending[i];
      if (state.mapGeneration !== generation || state.tab !== mapType) return;
      if (i>0) await sleep(350);
      if (state.mapGeneration !== generation || state.tab !== mapType) return;
      const response = await geocodeOnce(geocoder,entry.query);
      if (state.mapGeneration !== generation || state.tab !== mapType) return;
      if (response.status === 'OVER_QUERY_LIMIT' || response.status === 'REQUEST_DENIED') {
        failed = true; unmapped += entry.records.length;
        break; // Stop; no retries against a quota or access restriction.
      }
      let point=null;
      const first = response.results?.[0];
      const statePart = first?.address_components?.find(x=>x.types?.includes('administrative_area_level_1'));
      const inOregon = statePart?.short_name === 'OR' || statePart?.long_name === 'Oregon';
      if (response.status === 'OK' && first && inOregon && !first.partial_match && first.types?.some(t=>['street_address','intersection','premise','subpremise','establishment','point_of_interest','route'].includes(t))) {
        const coords = first.geometry?.location;
        const proposed = {lat:typeof coords?.lat==='function'?coords.lat():coords?.lat,
          lng:typeof coords?.lng==='function'?coords.lng():coords?.lng,time:Date.now()};
        if (validOregonPoint(proposed)) {
          point=proposed;
          if(cacheable){cache[key]=proposed;saveGeoCache(cache);}
          else teamGeoMemory.set(key,proposed);
        }
      }
      if(point)entry.records.forEach(r=>addPin(point,r));
      else {
        unmapped+=entry.records.length;
        // Short-lived local retry cooldown for completed attempts, not stored Google content.
        // Do not suppress temporary network/quota/timeout errors.
        if(response.status==='OK'||response.status==='ZERO_RESULTS')recentLookupAttempts.set(attemptKey,Date.now());
      }
      done++;reportProgress();
      if (i%5===0) visualize();
    }
    if (state.mapGeneration !== generation || state.tab !== mapType) return;
    if(pending.length)fitPoints();
    visualize();
    const notPinned = candidates.filter(r=>!plotted.has(String(r.id)));
    const missingList = notPinned.map(r=>`<div class="map-link-row"><button type="button" class="map-vehicle-button" data-history="${html(r.id)}">${html(r.vehicle || 'Unknown vehicle')}</button> · ${html(r.towed_from || 'Pickup location not provided')} ${editLink(r)}</div>`).join('');
    $('mapUnmapped').innerHTML = notPinned.length ?
      `<details><summary>${notPinned.length.toLocaleString()} record(s) not pinned — correct locations / view vehicle details</summary>${missingList}</details>` : '';
    mapProgress(`${pinCount.toLocaleString()} of ${candidates.length.toLocaleString()} record(s) pinned` +
      (failed ? ' · Google geocoding quota/access stopped further lookups; review the other records below.' :
       (notPinned.length ? ` · ${notPinned.length} could not be reliably located (not guessed).` : ' · All located.')) +
      (stolenOnly ? (mode==='density'?' · Relative concentration of filtered reported recoveries, not a crime rate.':' · Colors show recovery month; ? means possible stolen; M means manual.') : ''));
  }
  function showMap(records) {
    if(!state.mapReady)return;
    state.mapGeneration++;
    if(state.mapCleanup){state.mapCleanup();state.mapCleanup=null;}
    const key = String((window.TOW_TRACKER_CONFIG||{}).googleMapsApiKey || '').trim();
    $('mapUnmapped').innerHTML = '';
    if (!key) {
      mapProgress('Google Maps API key not configured yet. Location links and vehicle details remain available below.');
      return fallbackMap(records,'Configure the restricted Google Maps API key in site/config.js to show automatic pins.');
    }
    if (window.google?.maps?.Map) { void googleReady(records); return; }
    if (state.mapsRequested) { fallbackMap(records,'Loading Google Maps…'); return; }
    state.mapsRequested=true;
    fallbackMap(records,'Loading Google Maps…');
    recovery.googleMaps(key).then(()=>{state.mapsRequested=false;if(isMapTab()&&state.mapReady)void googleReady(activeRecords());})
      .catch(e=>{state.mapsRequested=false;if(isMapTab()&&state.mapReady)fallbackMap(activeRecords(),e.message+' Check API key, billing, restrictions and internet connection.');});
  }
  function csvCell(value) {
    let s = String(value ?? '');
    // Guard against spreadsheet formula injection from untrusted page text.
    if (/^[\s\uFEFF]*[=+@-]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }
  function exportStolenCsv() {
    if(!state.mapReady||!isMapTab())return;
    const rows = (state.tab==='stolenMap'?activeRecords():allRecoveryRecords().filter(r=>matchesMapPeriod(r)&&matchesMapVehicle(r))).filter(r=>r.towed_from||validOregonPoint(r));
    if (!rows.length) {
      $('csvStatus').textContent = 'No recovered or possible stolen records with pickup locations are available to export.';
      return;
    }
    const headings = ['Record ID','Source','Vehicle','Classification','Plate','Recovery Date','Towed By','Reason','Status','Reported Recovery Location','Map Location','Source URL'];
    const lines = [headings.map(csvCell).join(',')];
    for (const r of rows) {
      const plate = [r.license_plate,r.license_state].filter(Boolean).join(' - ');
      const data = [r.id,sourceLabel(r),r.vehicle,label[r.reason_category] || 'Tow',plate,showDate(r),r.towed_by,r.reason_raw,r.status,r.towed_from,(isManual(r)||r.location_corrected)&&recovery.inBounds(r.lat,r.lng)?r.lat+','+r.lng:mapQuery(r),safeURL(r.source_url)];
      lines.push(data.map(csvCell).join(','));
    }
    const csv = '\uFEFF' + lines.join('\r\n') + '\r\n';
    const url = URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
    const a = document.createElement('a');
    a.href=url;a.download='pdx-stolen-cars-recovery-map.csv';a.style.display='none';
    document.body.append(a);a.click();a.remove();
    window.setTimeout(()=>URL.revokeObjectURL(url),1000);
    $('csvStatus').textContent = `${rows.length} recovered or possible stolen location(s) exported, each with its classification. For authorized PDXSC team use only.`;
  }
  function bind() {
    let searchTimer;
    $('q').addEventListener('input',()=>{state.limit=30;window.clearTimeout(searchTimer);searchTimer=window.setTimeout(render,250);});
    ['reason','agency','from','to','sort','mapMonth','mapYear','mapStatus','mapSource','mapMode'].forEach(id=>$(id).addEventListener('change',()=>{if(id==='mapMonth'||id==='mapYear')state.mapPeriodDefault=false;state.limit=30;updateMapHelp();render();}));
    $('mapVehicleForm')?.addEventListener('submit',e=>{e.preventDefault();if(!state.mapReady||!isMapTab())return;const next=norm($('mapVehicleInput').value);if(next!==state.mapVehicleQuery){state.mapVehicleQuery=next;render();}});
    $('mapVehicleClear')?.addEventListener('click',()=>{if(!state.mapReady||!isMapTab())return;const changed=!!state.mapVehicleQuery;resetMapVehicleFilter();if(changed)render();});
    $('mapCurrentMonth').addEventListener('click',()=>{setCurrentMapPeriod();render();});
    $('mapAllTime').addEventListener('click',()=>{state.mapPeriodDefault=false;$('mapMonth').value='all';$('mapYear').value='all';render();});
    $('refreshManual').addEventListener('click',async()=>{
      if(!state.mapReady)return;
      try{
        const r=await fetch('data/records.json',{cache:'no-store'});
        if(r.ok){const data=await r.json();if(Array.isArray(data.records)&&data.records.length){
          state.records=data.records.filter(r=>r.geo_scope==='include').map(r=>({...r,reason_category:displayedCategory(r)}));state.demo=false;
        }}
      }catch(_){}
      if(state.mapReady){
        if(state.mapPeriodDefault)setCurrentMapPeriod();
        await ensureMapAccess(true);
      }
    });
    $('mapLoginForm').addEventListener('submit',signInMap);
    $('mapSignOut').addEventListener('click',signOutMap);
    $('clear').addEventListener('click',()=>{resetMapVehicleFilter();['q','from','to'].forEach(id=>$(id).value='');['reason','agency','sort','mapStatus','mapSource','mapMode'].forEach(id=>$(id).selectedIndex=0);setCurrentMapPeriod();state.limit=30;updateMapHelp();render();});
    $('more').addEventListener('click',()=>{state.limit+=30;render();});
    $('exportStolenCsv').addEventListener('click',exportStolenCsv);
    document.querySelectorAll('[data-tab]').forEach(b=>b.addEventListener('click',()=>{state.tab=b.dataset.tab;state.limit=30;if(isMapTab()&&state.mapPeriodDefault)setCurrentMapPeriod();render();if(isMapTab())void ensureMapAccess();}));
    // Shared delegated handler: cards, map list rows, and Google Maps info windows
    // all open the exact same existing tow-history dialog.
    document.addEventListener('click',e=>{
      const b=e.target.closest('[data-history]');
      if(b) showHistory(b.dataset.history);
    });
    $('closeDetail').addEventListener('click',closeHistory);
    $('detailModal').addEventListener('click',e=>{if(e.target.dataset.close)closeHistory();});
    window.addEventListener('keydown',e=>{if(e.key==='Escape')closeHistory();});
  }
  function updateMapHelp(){
    const mode=$('mapMode').value;
    $('mapModeHelp').textContent=mode==='density'?'Relative heat-style concentration of mapped reports at this zoom. Red = higher relative count; yellow = lower. Not a theft or crime rate.':mode==='pins'?'Monthly colors show dates; multiple records at exactly the same point are grouped so none is hidden.':'Clusters combine nearby pins at the current zoom. Click a cluster to see all its records; zoom in to separate nearby locations.';
    $('mapMonthLegend').hidden=state.tab!=='stolenMap'||mode==='density';
  }
  function lockMap(message='Sign in with your authorized recovery-map account.') {
    state.authEpoch++;state.mapReady=false;state.mapUser=null;state.manual=[];state.overrides=[];state.bridge={sync:null,alerts:[],error:''};clearTeamGeoMemory();
    state.mapGeneration++;if(state.mapCleanup){state.mapCleanup();state.mapCleanup=null;}
    for(const id of ['map','mapUnmapped','mapFallback','mapProgress','csvStatus']) $(id).innerHTML='';
    $('detailContent').innerHTML='';closeHistory();
    $('mapAuthStatus').textContent=message;$('manualMapStatus').textContent='';$('bridgeMapStatus').textContent='';
    populateMapYears();render();
  }
  function mapDB(){
    if(!state.manualDB){
      state.manualDB=recovery.client(window.TOW_TRACKER_CONFIG||{},true);
      // Clear private DOM and in-memory records after sign-out in this or another tab.
      state.manualDB.auth.onAuthStateChange?.((event)=>{if(event==='SIGNED_OUT')lockMap('Signed out.');});
    }
    return state.manualDB;
  }
  async function ensureMapAccess(force=false){
    const epoch=++state.authEpoch;
    if(!state.mapReady)$('mapAuthStatus').textContent='Checking team access…';
    try{
      const db=mapDB(),user=await recovery.authorized(db);
      if(epoch!==state.authEpoch)return;
      if(!user){lockMap('Sign in with your authorized PDXSC recovery-map account.');return;}
      if(state.mapReady&&!force&&state.mapUser===user.id){
        // Revalidate team authorization on every view; refresh map data only on map views.
        if(!isMapTab())return;
        const bridge=await recovery.readSourceBridge(db).catch(e=>({sync:null,alerts:[],error:e.message}));
        if(epoch!==state.authEpoch)return;
        // A failed refresh must not erase a previously received bridge snapshot.
        if(bridge.error){$('bridgeMapStatus').textContent='⚠ Source refresh failed. '+recovery.bridgeSummary(state.bridge);return;}
        const changed=JSON.stringify(bridge.alerts)!==JSON.stringify(state.bridge.alerts);
        state.bridge=bridge;$('bridgeMapStatus').textContent=recovery.bridgeSummary(bridge);
        if(changed){populateMapYears();render();}
        return;
      }
      const [manual,overrides,bridge]=await Promise.all([
        recovery.rowsFrom(db,recovery.TABLE,recovery.PUBLIC_COLUMNS,'id',q=>q.eq('published',true)),
        recovery.rowsFrom(db,recovery.OVERRIDES,'tow_id,location,city,latitude,longitude,classification,reviewed_source','tow_id'),
        recovery.readSourceBridge(db).catch(e=>({sync:null,alerts:[],error:e.message}))
      ]);
      if(epoch!==state.authEpoch)return;
      if(state.mapUser!==user.id)clearTeamGeoMemory();
      // An explicit refresh may retry unresolved addresses while keeping valid cached pins.
      if(force)recentLookupAttempts.clear();
      state.manual=manual.filter(r=>r.published===true).map(recovery.toRecord);
      if(!bridge.error||state.mapUser!==user.id)state.bridge=bridge;
      $('bridgeMapStatus').textContent=recovery.bridgeSummary(state.bridge);
      state.overrides=overrides;state.mapReady=true;state.mapUser=user.id;
      $('mapIdentity').textContent='PDXSC team · '+(user.email||'authorized user');
      $('manualMapStatus').textContent=state.manual.length+' team-published manual report(s) · '+state.overrides.length+' saved tow correction(s) / review(s).';
      populateMapYears();render();
    }catch(e){if(epoch===state.authEpoch)lockMap('Team access unavailable: '+e.message);}
  }
  async function signInMap(e){
    e.preventDefault();$('mapSignIn').disabled=true;
    try{
      const {error}=await mapDB().auth.signInWithPassword({email:$('mapEmail').value.trim(),password:$('mapPassword').value});
      $('mapPassword').value='';if(error)throw error;
      await ensureMapAccess(true);
    }catch(e){lockMap(e.message);}
    finally{$('mapSignIn').disabled=false;}
  }
  async function signOutMap(){
    lockMap('Signed out.');
    try{await state.manualDB?.auth.signOut({scope:'local'});}catch(e){$('mapAuthStatus').textContent='Signed out locally. '+e.message;}
  }
  async function initialize() {
    setCurrentMapPeriod();
    bind();
    try {
      const res=await fetch('data/records.json',{cache:'no-store'});
      if(!res.ok)throw new Error(`Data HTTP ${res.status}`);
      const data=await res.json();
      state.records=Array.isArray(data.records) ? data.records.filter(r=>r.geo_scope==='include').map(r=>({ ...r, reason_category: displayedCategory(r) })) : [];
      if(!state.records.length){
        const sample=await fetch('data/demo.json').then(r=>r.json());
        state.records=sample.records;state.demo=true;
        $('notice').classList.add('demo');
        $('notice').textContent='DEMONSTRATION ONLY — AutoReturn sample tow records are fictional and excluded from the recovery map. Published manual reports, if available, are separate.';
      } else {
        $('notice').textContent='Archive records only. “Possible stolen” means the tow agency suspected theft; it is NOT a confirmed stolen recovery. Neither category independently verifies theft or ownership.';
      }
      $('updated').textContent = data.generated_at ? 'Archive built ' + new Date(data.generated_at).toLocaleDateString('en-US') + '.' : '';
    } catch(error) {
      state.records=[];
      $('notice').textContent='Could not load the archive: ' + error.message + '. Run the site from a local HTTP server or GitHub Pages.';
    }
    populateMapYears();monthLegend();updateMapHelp();render();
    // Remove V3's mixed public/private browser geocode cache on upgrade.
    try{localStorage.removeItem('pdx-stolen-recovery-geocodes-v1');}catch(_){}
    loadGeoCache(); // Purge expired coordinates even when the user only visits the record list.
    window.setInterval?.(loadGeoCache,60*60*1000);
    window.addEventListener('focus',()=>{if(state.mapReady)void ensureMapAccess();});
    window.setInterval?.(()=>{if(state.mapReady)void ensureMapAccess();},60000);
    void ensureMapAccess();
  }
  initialize();
})();
