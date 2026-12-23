(() => {
  'use strict';
  const API = String(window.EXAMGUARD_CONFIG?.API_BASE_URL || '').replace(/\/$/, '');
  const TOKEN_KEY = 'examguard_student_token_v2';
  const $ = id => document.getElementById(id);
  const state = { token: localStorage.getItem(TOKEN_KEY) || '', user: null, rooms: [], results: [], exam: null, session: null, answers: {}, index: 0, timer: null, heartbeat: null, violationLock: false, lastViolation: 0, ending: false };
  $('year').textContent = new Date().getFullYear();
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function toast(message) { $('toast').textContent = message; $('toast').classList.add('show'); setTimeout(() => $('toast').classList.remove('show'), 3200); }
  function statusText(s) { return ({scheduled:'Terjadwal',open:'Dibuka',closed:'Ditutup',active:'Sedang dikerjakan',completed:'Selesai',suspended:'Ditangguhkan',terminated:'Dihentikan',reset:'Dibuka ulang'})[s] || s || 'Belum dimulai'; }
  async function api(path, options = {}) {
    if (!API) throw new Error('Server backend belum dikonfigurasi. Admin perlu mengisi API_BASE_URL di config.js.');
    const headers = { 'Content-Type':'application/json', ...(state.token ? {Authorization:`Bearer ${state.token}`} : {}), ...(options.headers || {}) };
    const response = await fetch(`${API}${path}`, { ...options, headers });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) { if (response.status === 401 && state.token) logout(false); throw new Error(body.error || `Permintaan gagal (${response.status})`); }
    return body;
  }
  function setConnection(label, mode='') { $('connectionState').innerHTML = `<i></i> ${escapeHtml(label)}`; $('connectionState').className = `connection ${mode}`; }
  function showView(id) { ['loginView','dashboardView','examView','resultView'].forEach(v => $(v).classList.toggle('hidden', v !== id)); }
  function showLoginError(message) { $('loginFeedback').textContent = message || ''; }
  async function checkHealth() {
    if (!API) { setConnection('Backend belum dikonfigurasi'); $('loginFeedback').textContent = 'Portal peserta belum terhubung ke backend. Deploy API lalu isi API_BASE_URL di frontend/config.js.'; $('loginButton').disabled = true; return false; }
    try { await api('/api/health', {headers:{}}); setConnection('Server terhubung','online'); $('loginButton').disabled = false; return true; }
    catch { setConnection('Server tidak tersedia'); $('loginButton').disabled = true; showLoginError('Server backend belum dapat dihubungi.'); return false; }
  }
  async function login(code, password) {
    const data = await api('/api/auth/login', {method:'POST',headers:{},body:JSON.stringify({role:'participant',username:code,password})});
    state.token = data.token; state.user = data.user; localStorage.setItem(TOKEN_KEY, state.token);
    await loadDashboard();
  }
  async function restore() {
    if (!state.token) return showView('loginView');
    try { const data = await api('/api/auth/me'); if (data.role !== 'participant') throw new Error('Akun ini bukan akun peserta.'); state.user = data.user; await loadDashboard(); }
    catch { state.token=''; localStorage.removeItem(TOKEN_KEY); showView('loginView'); }
  }
  async function loadDashboard() {
    const [rooms, results] = await Promise.all([api('/api/student/rooms'),api('/api/student/results')]);
    state.rooms = rooms.rooms || []; state.results = results.results || [];
    $('studentName').textContent = state.user.name; $('studentIdentity').textContent = state.user.studentCode; $('studentInitial').textContent = (state.user.name || 'M').slice(0,1).toUpperCase();
    renderRooms(); renderResults(); showView('dashboardView');
  }
  function renderRooms() {
    const host = $('roomList'); host.innerHTML = '';
    $('roomEmpty').classList.toggle('hidden', state.rooms.length > 0);
    state.rooms.forEach(room => {
      const card = document.createElement('article'); card.className = 'room-card';
      const status = room.myStatus || room.status;
      const terminal = ['completed','terminated','suspended'].includes(status);
      const active = status === 'active';
      const startTime = new Date(room.startsAt).toLocaleString('id-ID',{dateStyle:'medium',timeStyle:'short'});
      card.innerHTML = `<div class="room-card-top"><span class="room-icon">▤</span><span class="status-pill ${room.status==='open'?'open':''}">${escapeHtml(statusText(status))}</span></div><h3>${escapeHtml(room.title)}</h3><p>${escapeHtml(room.examTitle)} · Kode room: <b>${escapeHtml(room.roomCode)}</b></p><div class="room-meta"><span>◷ ${escapeHtml(startTime)}</span><span>⌛ ${room.durationMinutes} menit</span></div><button class="btn ${terminal?'secondary':'primary'}" ${terminal?'disabled':''} data-room="${escapeHtml(room.roomCode)}">${active?'Lanjutkan ujian':terminal?'Sudah diproses':'Mulai ujian →'}</button>`;
      host.append(card);
    });
    host.querySelectorAll('[data-room]').forEach(btn => btn.addEventListener('click', () => startRoom(btn.dataset.room, btn)));
  }
  function renderResults() {
    const body = $('myResults'); body.innerHTML = ''; $('resultsEmpty').classList.toggle('hidden', state.results.length > 0);
    state.results.forEach(r => {
      const tr = document.createElement('tr');
      const score = r.finalScore == null ? 'Menunggu' : Number(r.finalScore).toFixed(0);
      tr.innerHTML = `<td><strong>${escapeHtml(r.examTitle)}</strong><small>Room ${escapeHtml(r.roomCode || '—')}</small></td><td>${escapeHtml(statusText(r.status))}</td><td>${r.objectiveScore == null ? '—' : Number(r.objectiveScore).toFixed(0)}</td><td><span class="score-value">${escapeHtml(score)}</span></td><td>${r.violations}</td><td>${escapeHtml(r.feedback || '—')}</td>`;
      body.append(tr);
    });
  }
  async function startRoom(code, button) {
    button.disabled = true;
    let fullScreenPromise = Promise.resolve(false);
    try { if (!document.fullscreenElement && document.documentElement.requestFullscreen) fullScreenPromise = document.documentElement.requestFullscreen({navigationUI:'hide'}).then(()=>true).catch(()=>false); } catch {}
    try {
      const data = await api(`/api/rooms/${encodeURIComponent(code)}/start`, {method:'POST',body:JSON.stringify({})});
      state.exam = data.exam; state.session = data.session; state.answers = data.answers || {}; state.index = 0; state.ending = false;
      renderExam(); startTimer(); startHeartbeat();
      const fullscreen = await fullScreenPromise;
      if (!fullscreen) toast('Fullscreen tidak tersedia pada browser ini. Sistem tetap mencatat indikator pelanggaran yang didukung.');
    } catch (error) { try { if (document.fullscreenElement) await document.exitFullscreen(); } catch {} toast(error.message); button.disabled = false; }
  }
  function renderExam() {
    $('examTitle').textContent = state.exam.title; $('examSub').textContent = `${state.user.name} · ${state.user.studentCode} · Room ${state.session.roomCode}`;
    updateStrike(); renderQuestion(); showView('examView');
  }
  function renderQuestion() {
    const q = state.exam.questions[state.index]; if (!q) return;
    $('questionCount').textContent = `SOAL ${state.index+1} / ${state.exam.questions.length}`;
    $('questionText').textContent = q.text; $('progressBar').style.width = `${((state.index+1)/state.exam.questions.length)*100}%`;
    const opts = $('optionsList'); opts.innerHTML = '';
    q.options.forEach((o,i) => {
      const b = document.createElement('button'); b.type='button'; b.className=`option ${Number(state.answers[q.id])===i?'selected':''}`;
      b.innerHTML = `<span class="letter">${String.fromCharCode(65+i)}</span><span>${escapeHtml(o)}</span>`;
      b.addEventListener('click',()=>chooseAnswer(q,i)); opts.append(b);
    });
    $('prevQuestion').disabled = state.index===0; $('nextQuestion').textContent = state.index===state.exam.questions.length-1?'Selesai →':'Berikutnya →';
    $('savedStatus').textContent = 'Jawaban tersimpan otomatis';
    $('answeredCount').textContent = `${Object.keys(state.answers).length} terjawab`;
    $('questionIndex').innerHTML = state.exam.questions.map((item,i)=>`<button class="qindex ${i===state.index?'current':''} ${state.answers[item.id]!==undefined?'answered':''}" data-index="${i}">${i+1}</button>`).join('');
    $('questionIndex').querySelectorAll('button').forEach(b=>b.addEventListener('click',()=>{state.index=Number(b.dataset.index);renderQuestion();}));
  }
  async function chooseAnswer(q, index) {
    state.answers[q.id]=index; renderQuestion(); $('savedStatus').textContent='Menyimpan…';
    try { await api(`/api/sessions/${state.session.id}/answers`,{method:'POST',body:JSON.stringify({questionId:q.id,answer:index})}); $('savedStatus').textContent='Tersimpan'; }
    catch(e) { $('savedStatus').textContent='Gagal menyimpan'; toast(e.message); }
  }
  function updateStrike() {
    const max=state.session.maxViolations||3, n=state.session.violations||0; $('strikes').textContent=`${n} / ${max}`;
    $('strikeBars').querySelectorAll('i').forEach((el,i)=>el.classList.toggle('filled',i<n));
  }
  function startTimer() {
    clearInterval(state.timer);
    const tick=()=>{const left=Math.max(0,Number(state.session.endsAt)-Date.now());const s=Math.floor(left/1000);$('timer').textContent=`${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;if(left<=0){clearInterval(state.timer);finishSession(true);}};
    tick(); state.timer=setInterval(tick,1000);
  }
  function startHeartbeat() {
    clearInterval(state.heartbeat); state.heartbeat=setInterval(async()=>{
      if(!state.session||state.ending)return;
      try {const d=await api(`/api/sessions/${state.session.id}/heartbeat`,{method:'POST',body:JSON.stringify({visible:document.visibilityState==='visible'})});state.session=d.session;updateStrike();if(['suspended','terminated','completed'].includes(state.session.status))handleStopped();}
      catch(e){toast('Koneksi ke server bermasalah. Jawaban terakhir mungkin belum tersinkron.');}
    },15000);
  }
  async function recordViolation(type,detail) {
    if(!state.session||state.ending||state.violationLock||Date.now()-state.lastViolation<1400)return;
    state.violationLock=true;state.lastViolation=Date.now();
    try {const d=await api(`/api/sessions/${state.session.id}/violations`,{method:'POST',body:JSON.stringify({type,detail})});state.session=d.session;updateStrike();toast(`Pelanggaran tercatat: ${state.session.violations}/${state.session.maxViolations}`);if(d.sanctionApplied)handleStopped();}
    catch(e){toast(e.message);}finally{setTimeout(()=>state.violationLock=false,900);}
  }
  function handleStopped() {
    if(!state.session)return;state.ending=true;clearInterval(state.timer);clearInterval(state.heartbeat);
    const suspended=state.session.status==='suspended';$('finalTitle').textContent=suspended?'Akses ditangguhkan':'Sesi ujian dihentikan';
    $('finalMessage').textContent=suspended?'Batas pelanggaran tercapai. Hubungi admin/pengawas apabila Anda menilai penangguhan terjadi karena kendala teknis.':'Batas pelanggaran tercapai dan sesi ujian telah dihentikan.';
    $('finalScore').textContent='—';showView('resultView');
  }
  async function finishSession(auto=false) {
    if(!state.session||state.ending)return;state.ending=true;clearInterval(state.timer);clearInterval(state.heartbeat);
    try {const d=await api(`/api/sessions/${state.session.id}/finish`,{method:'POST',body:JSON.stringify({auto})});$('finalTitle').textContent=auto?'Waktu ujian habis':'Jawaban berhasil dikumpulkan';$('finalMessage').textContent='Jawaban Anda sudah disimpan. Nilai akhir dapat diperbarui oleh admin setelah pemeriksaan.';$('finalScore').textContent=d.result.score==null?'Menunggu':Number(d.result.score).toFixed(0);showView('resultView');if(document.fullscreenElement){try{await document.exitFullscreen();}catch{}}}
    catch(e){state.ending=false;toast(e.message);}
  }
  async function logout(callApi=true) {
    if(callApi&&state.token){try{await api('/api/auth/logout',{method:'POST',body:'{}'});}catch{}}
    state.token='';state.user=null;localStorage.removeItem(TOKEN_KEY);showView('loginView');showLoginError('');
  }
  $('loginForm').addEventListener('submit',async e=>{e.preventDefault();showLoginError('');$('loginButton').disabled=true;$('loginButton').textContent='Memverifikasi…';try{await login($('studentCode').value.trim(),$('password').value);setConnection('Server terhubung','online');}catch(err){showLoginError(err.message);}finally{$('loginButton').disabled=false;$('loginButton').innerHTML='Masuk ke portal <span>→</span>';}});
  $('logoutButton').addEventListener('click',()=>logout(true)); $('refreshButton').addEventListener('click',()=>loadDashboard().catch(e=>toast(e.message)));
  document.querySelectorAll('.tab').forEach(tab=>tab.addEventListener('click',()=>{document.querySelectorAll('.tab').forEach(t=>t.classList.toggle('active',t===tab));$('roomsTab').classList.toggle('hidden',tab.dataset.tab!=='rooms');$('resultsTab').classList.toggle('hidden',tab.dataset.tab!=='results');}));
  $('prevQuestion').addEventListener('click',()=>{if(state.index>0){state.index--;renderQuestion();}});$('nextQuestion').addEventListener('click',()=>{if(state.index<state.exam.questions.length-1){state.index++;renderQuestion();}else $('confirmFinish').classList.remove('hidden');});
  $('finishExam').addEventListener('click',()=>$('confirmFinish').classList.remove('hidden'));$('cancelFinish').addEventListener('click',()=>$('confirmFinish').classList.add('hidden'));$('confirmFinishButton').addEventListener('click',()=>{$('confirmFinish').classList.add('hidden');finishSession(false);});
  $('backDashboard').addEventListener('click',()=>{state.session=null;loadDashboard().catch(e=>toast(e.message));});
  document.addEventListener('fullscreenchange',()=>{if(state.session&&!state.ending&&!document.fullscreenElement)recordViolation('fullscreen_exit','Peserta keluar dari mode layar penuh.');});
  document.addEventListener('visibilitychange',()=>{if(state.session&&!state.ending&&document.visibilityState==='hidden')recordViolation('visibility_hidden','Halaman ujian tidak lagi terlihat.');});
  window.addEventListener('pagehide',()=>{if(state.session&&!state.ending&&state.token){fetch(`${API}/api/sessions/${state.session.id}/leave`,{method:'POST',headers:{'Content-Type':'application/json','Authorization':`Bearer ${state.token}`},body:JSON.stringify({type:'page_exit',detail:'Peserta meninggalkan halaman ujian.'}),keepalive:true}).catch(()=>{});}});
  checkHealth().then(()=>restore());
})();