(() => {
'use strict';
const API=String(window.EXAMGUARD_CONFIG?.API_BASE_URL||'').replace(/\/$/,'');
const TOKEN_KEY='examguard_guest_token_v1',ROOM_KEY='examguard_guest_room_v1';
const $=id=>document.getElementById(id);
const state={token:sessionStorage.getItem(TOKEN_KEY)||'',roomCode:sessionStorage.getItem(ROOM_KEY)||'',room:null,fields:[],user:null,exam:null,session:null,answers:{},flags:new Set(),index:0,timer:null,heartbeat:null,saveTimers:{},pendingSaves:[],violationBusy:false,lastViolation:0,violationOverlayOpen:false,attentionPending:false,warningMessage:'',ending:false,finishPending:false,result:null};
$('year').textContent=new Date().getFullYear();
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function toast(m){$('toast').textContent=m;$('toast').classList.add('show');setTimeout(()=>$('toast').classList.remove('show'),3300);}
async function api(path,options={}){
 if(!API)throw new Error('Server belum terhubung. Silakan hubungi dosen/pengelola.');
 const headers={'Content-Type':'application/json',...(state.token?{Authorization:'Bearer '+state.token}:{}),...(options.headers||{})};
 const response=await fetch(API+path,{...options,headers});
 const data=await response.json().catch(()=>({}));
 if(!response.ok){if(response.status===401&&state.token){state.token='';sessionStorage.removeItem(TOKEN_KEY);}throw new Error(data.error||'Permintaan gagal ('+response.status+')');}
 return data;
}
function showView(id){['loginView','readyView','resumeView','examView','resultView'].forEach(x=>$(x).classList.toggle('hidden',x!==id));}
function setConnection(t,ok=false){$('connectionState').textContent=t;$('connectionState').style.color=ok?'#8ad7b9':'#b9c8d9';}
async function checkHealth(){
 try{await api('/api/health',{headers:{}});setConnection('● Server terhubung',true);}
 catch{setConnection('Server tidak tersedia');}
}
function resetRoomView(){state.room=null;state.fields=[];$('roomDetails').classList.add('hidden');$('roomDescription').textContent='';$('roomDescription').classList.add('hidden');$('roomFeedback').textContent='';$('identityFeedback').textContent='';$('identityFields').innerHTML='';}
function renderIdentityFields(){
 $('identityFields').innerHTML=state.fields.map((f,i)=>{
  const id='identity_'+f.key,wide=f.type==='textarea';
  const field=f.type==='textarea'?'<textarea id="'+esc(id)+'" name="'+esc(f.key)+'" rows="3" '+(f.required?'required':'')+' placeholder="Isi '+esc(f.label.toLowerCase())+'"></textarea>':'<input id="'+esc(id)+'" name="'+esc(f.key)+'" type="'+(f.type==='email'?'email':f.type==='number'?'number':f.type==='tel'?'tel':'text')+'" '+(f.required?'required':'')+' maxlength="500" placeholder="Isi '+esc(f.label.toLowerCase())+'">';
  return '<label class="'+(wide?'wide':'')+'">'+esc(f.label)+(f.required?' <small>(wajib)</small>':' <small>(opsional)</small>')+field+'</label>';
 }).join('');
}
async function lookupRoom(code){
 resetRoomView();
 if(!code)throw new Error('Masukkan kode room terlebih dahulu.');
 const d=await api('/api/public/rooms/'+encodeURIComponent(code),{headers:{}});
 state.room=d.room;state.roomCode=d.room.roomCode;state.fields=d.formFields||[];
 sessionStorage.setItem(ROOM_KEY,state.roomCode);
 $('roomTitle').textContent=d.room.title;
 $('roomMeta').textContent=d.room.examTitle+' · '+d.room.durationMinutes+' menit · '+new Date(d.room.startsAt).toLocaleString('id-ID');
 $('roomDescription').textContent=d.room.description||'';$('roomDescription').classList.toggle('hidden',!d.room.description);
 $('roomAccessMessage').textContent=d.accessMessage||'Room tersedia. Silakan isi identitas.';
 $('roomAccessMessage').style.color=d.accessMessage?'#bf4d58':'#168568';
 $('roomDetails').classList.remove('hidden');renderIdentityFields();
 $('continueButton').disabled=!!d.accessMessage;
}
$('roomForm').addEventListener('submit',async e=>{
 e.preventDefault();$('lookupButton').disabled=true;$('lookupButton').textContent='Memeriksa…';$('roomFeedback').textContent='';
 try{await lookupRoom($('roomCode').value.trim().toUpperCase());}
 catch(err){$('roomFeedback').textContent=err.message;resetRoomView();}
 finally{$('lookupButton').disabled=false;$('lookupButton').textContent='Periksa kode room →';}
});
function requestFullscreen(){
 try{if(!document.fullscreenElement&&document.documentElement.requestFullscreen)return document.documentElement.requestFullscreen({navigationUI:'hide'}).then(()=>true).catch(()=>false);}catch{}
 return Promise.resolve(!!document.fullscreenElement);
}
$('identityForm').addEventListener('submit',async e=>{
 e.preventDefault();if(!state.room)return;
 $('continueButton').disabled=true;$('continueButton').textContent='Menyimpan identitas…';$('identityFeedback').textContent='';
 const identity={};
 state.fields.forEach(f=>{const el=$('identity_'+f.key);identity[f.key]=el?el.value.trim():'';});
 try{
  const registered=await api('/api/public/rooms/'+encodeURIComponent(state.roomCode)+'/register',{method:'POST',headers:{},body:JSON.stringify({identity})});
  state.token=registered.token;state.user=registered.user;sessionStorage.setItem(TOKEN_KEY,state.token);
  showReadyScreen();
 }catch(err){$('identityFeedback').textContent=err.message;try{if(document.fullscreenElement)await document.exitFullscreen();}catch{}}
 finally{$('continueButton').disabled=false;$('continueButton').textContent='Simpan identitas & mulai ujian →';}
});
function showReadyScreen(){
 if(!state.room)return;
 $('readyExamTitle').textContent=state.room.title;
 $('readyExamSubject').textContent=state.room.examTitle+' · Room '+state.room.roomCode;
 $('readyQuestionCount').textContent=state.room.questionCount||'—';
 $('readyDuration').textContent=(state.room.durationMinutes||0)+' menit';
 $('readyViolations').textContent=(state.room.maxViolations||3)+' kali';
 $('readyRandomization').textContent=state.room.randomizeQuestions?'Diacak untuk setiap peserta':'Sesuai urutan dosen';
 $('readySanctionText').textContent=state.room.penaltyMode==='deduct'
  ?'Jika batas pelanggaran habis, sesi ujian dihentikan dan '+(state.room.penaltyPoints||0)+' poin akan dikurangi dari nilai.'
  :'Jika batas pelanggaran habis, sesi akan dihentikan atau ditangguhkan selama '+(state.room.blockMinutes||60)+' menit sesuai aturan ujian.';
 $('readyAcknowledgement').checked=false;$('startExamButton').disabled=true;$('readyFeedback').textContent='';
 showView('readyView');
}
$('readyAcknowledgement').addEventListener('change',()=>{$('startExamButton').disabled=!$('readyAcknowledgement').checked;});
$('startExamButton').addEventListener('click',async()=>{
 if(!$('readyAcknowledgement').checked)return;
 $('startExamButton').disabled=true;$('startExamButton').textContent='Menyiapkan ujian…';
 try{
  const ok=await requestFullscreen();
  if(!ok&&document.fullscreenEnabled){$('readyFeedback').textContent='Browser belum mengizinkan fullscreen. Izinkan mode layar penuh, lalu tekan mulai kembali.';return;}
  await startRoom(state.roomCode);
 }catch(e){$('readyFeedback').textContent=e.message;}
 finally{$('startExamButton').disabled=!$('readyAcknowledgement').checked;$('startExamButton').textContent='Mulai mengerjakan →';}
});
async function startRoom(code){
 const d=await api('/api/rooms/'+encodeURIComponent(code)+'/start',{method:'POST',body:JSON.stringify({acknowledged:true})});
 state.exam=d.exam;state.session=d.session;state.answers=d.answers||{};state.flags=new Set(d.flags||[]);state.index=0;state.ending=false;state.violationOverlayOpen=false;
 const adminLink=$('studentAdminLink');if(adminLink)adminLink.classList.add('hidden');
 $('examTitle').textContent=state.exam.title;$('examSub').textContent=state.user.name+' · '+(state.user.studentCode||'Peserta')+' · Room '+state.session.roomCode;
 $('participantShortName').textContent=state.user.name;
 updateStrike();renderQuestion();startTimer();startHeartbeat();
 if(d.resumed){state.violationOverlayOpen=true;$('resumeMessage').textContent='Sesi sebelumnya masih aktif. Silakan aktifkan fullscreen kembali untuk melanjutkan. Waktu ujian tetap berjalan.';showView('resumeView');}
 else showView('examView');
}
$('resumeExamButton').addEventListener('click',async()=>{
 $('resumeExamButton').disabled=true;$('resumeFeedback').textContent='';
 try{
  const ok=await requestFullscreen();
  if(!ok&&document.fullscreenEnabled){$('resumeFeedback').textContent='Fullscreen belum aktif. Izinkan mode layar penuh, lalu tekan tombol lanjut kembali.';return;}
  state.violationOverlayOpen=false;state.attentionPending=false;showView('examView');renderQuestion();
 }catch(e){$('resumeFeedback').textContent=e.message;}
 finally{$('resumeExamButton').disabled=false;}
});

function isEssay(q){return q.type==='essay_short'||q.type==='essay_long';}
function isAnswered(q){const value=state.answers[q.id];return isEssay(q)?String(value||'').trim().length>0:value!==undefined&&value!==null;}
function countAnswered(){return state.exam.questions.filter(isAnswered).length;}
function renderQuestion(){
 const q=state.exam.questions[state.index];if(!q)return;
 $('markDoubt').textContent=state.flags.has(q.id)?'⚑ Hapus ragu-ragu':'⚑ Ragu-ragu';$('markDoubt').classList.toggle('is-marked',state.flags.has(q.id));
 $('questionCount').textContent='SOAL '+(state.index+1)+' / '+state.exam.questions.length;
 $('questionType').textContent=({mcq_auto:'PILIHAN GANDA · OTOMATIS',mcq_manual:'PILIHAN GANDA · DINILAI DOSEN',mcq:'PILIHAN GANDA',essay_short:'ESAI PENDEK',essay_long:'ESAI PANJANG'})[q.type]||'PERTANYAAN';
 $('questionText').textContent=q.text;$('progressBar').style.width=((state.index+1)/state.exam.questions.length*100)+'%';
 const area=$('answerArea');area.innerHTML='';
 if(isEssay(q)){
  const ta=document.createElement('textarea');ta.className='essay-answer';ta.placeholder=q.type==='essay_long'?'Tuliskan jawaban secara lengkap dan sistematis…':'Tuliskan jawaban singkat…';ta.maxLength=q.maxLength|| (q.type==='essay_long'?10000:3000);ta.value=String(state.answers[q.id]??'');
  ta.addEventListener('input',()=>{state.answers[q.id]=ta.value;updateAnswered();$('savedStatus').textContent='Menyimpan…';clearTimeout(state.saveTimers[q.id]);state.saveTimers[q.id]=setTimeout(()=>saveAnswer(q,ta.value),650);});
  const hint=document.createElement('p');hint.className='essay-hint';hint.textContent='Jawaban esai diperiksa dan dinilai oleh dosen.';
  area.append(ta,hint);
 }else{
  (q.options||[]).forEach((option,i)=>{
   const b=document.createElement('button');b.type='button';b.className='option'+(Number(state.answers[q.id])===i?' selected':'');
   b.innerHTML='<span class="letter">'+String.fromCharCode(65+i)+'</span><span>'+esc(option)+'</span>';
   b.addEventListener('click',()=>{state.answers[q.id]=i;renderQuestion();saveAnswer(q,i);});
   area.append(b);
  });
 }
 $('prevQuestion').disabled=state.index===0;
 $('nextQuestion').textContent=state.index===state.exam.questions.length-1?'Selesai →':'Berikutnya →';
 $('savedStatus').textContent=isAnswered(q)?'Jawaban tersimpan / sedang disinkronkan':'Belum dijawab';
 updateAnswered();renderQuestionIndex();
}
function updateAnswered(){
 const count=countAnswered();$('answeredCount').textContent=count+' terjawab';$('answeredCounter').textContent=count+' terjawab';
 const buttons=$('questionIndex').querySelectorAll('.qindex');
 buttons.forEach((b,i)=>{const q=state.exam.questions[i];b.classList.toggle('answered',isAnswered(q));b.classList.toggle('flagged',state.flags.has(q.id));b.classList.toggle('current',i===state.index);});
}
function renderQuestionIndex(){
 $('questionIndex').innerHTML=state.exam.questions.map((q,i)=>'<button class="qindex '+(i===state.index?'current ':'')+(isAnswered(q)?'answered ':'')+(state.flags.has(q.id)?'flagged':'')+'" type="button" data-index="'+i+'">'+(i+1)+'</button>').join('');
 $('questionIndex').querySelectorAll('[data-index]').forEach(b=>b.addEventListener('click',()=>{state.index=Number(b.dataset.index);renderQuestion();}));
}
async function toggleDoubt(){
 const q=state.exam?.questions[state.index];if(!q||!state.session)return;
 const marked=!state.flags.has(q.id);
 if(marked)state.flags.add(q.id);else state.flags.delete(q.id);
 updateAnswered();$('markDoubt').textContent=marked?'⚑ Hapus ragu-ragu':'⚑ Ragu-ragu';$('markDoubt').classList.toggle('is-marked',marked);
 try{await api('/api/sessions/'+state.session.id+'/flags',{method:'POST',body:JSON.stringify({questionId:q.id,marked})});}
 catch(e){if(marked)state.flags.delete(q.id);else state.flags.add(q.id);updateAnswered();toast('Penanda ragu-ragu gagal disimpan: '+e.message);}
}
$('markDoubt').addEventListener('click',toggleDoubt);
async function saveAnswer(q,value){
 if(!state.session||state.ending)return;
 $('savedStatus').textContent='Menyimpan…';
 const payload={questionId:q.id};if(isEssay(q))payload.answerText=value;else payload.answer=value;
 const promise=api('/api/sessions/'+state.session.id+'/answers',{method:'POST',body:JSON.stringify(payload)});
 state.pendingSaves.push(promise);
 try{await promise;$('savedStatus').textContent='Tersimpan';}
 catch(e){$('savedStatus').textContent='Gagal menyimpan';toast(e.message);}
 finally{state.pendingSaves=state.pendingSaves.filter(p=>p!==promise);}
}
function updateStrike(){
 if(!state.session)return;const max=state.session.maxViolations||3,n=state.session.violations||0;
 $('strikes').textContent=n+' / '+max;$('strikeBars').querySelectorAll('i').forEach((el,i)=>el.classList.toggle('filled',i<n));
}
function startTimer(){
 clearInterval(state.timer);
 const tick=()=>{const left=Math.max(0,Number(state.session.endsAt)-Date.now()),s=Math.floor(left/1000);$('timer').textContent=String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0');if(left<=0){clearInterval(state.timer);finishSession(true);}};
 tick();state.timer=setInterval(tick,1000);
}
function startHeartbeat(){
 clearInterval(state.heartbeat);
 state.heartbeat=setInterval(async()=>{
  if(!state.session||state.ending)return;
  try{const d=await api('/api/sessions/'+state.session.id+'/heartbeat',{method:'POST',body:JSON.stringify({visible:document.visibilityState==='visible'})});state.session=d.session;updateStrike();if(['suspended','terminated','completed'].includes(state.session.status))handleStopped();}
  catch{toast('Koneksi terganggu. Periksa internet Anda agar jawaban tetap tersinkron.');}
 },30000);
}
function showViolationPrompt(){
 if(!state.violationOverlayOpen||document.visibilityState==='hidden')return;
 const max=state.session?.maxViolations||3,n=state.session?.violations||0;
 $('violationMessage').textContent=state.warningMessage||'Sistem mendeteksi aktivitas di luar halaman ujian.';
 $('violationCount').textContent=n+' / '+max;
 $('violationModal').classList.remove('hidden');
}
$('ackViolation').addEventListener('click',()=>{
 $('violationModal').classList.add('hidden');
 if(!state.violationOverlayOpen||state.ending)return;
 $('resumeMessage').textContent='Pelanggaran '+(state.session?.violations||0)+' dari '+(state.session?.maxViolations||3)+' telah dicatat. Anda harus menekan tombol lanjut dan mengaktifkan fullscreen kembali. Pelanggaran berikutnya dapat menyebabkan sanksi sesuai aturan ujian.';
 $('resumeFeedback').textContent='';showView('resumeView');
});
async function recordViolation(type,detail){
 if(!state.session||state.ending||state.violationBusy||state.violationOverlayOpen||Date.now()-state.lastViolation<1800)return;
 state.violationBusy=true;state.violationOverlayOpen=true;state.warningMessage=detail;state.lastViolation=Date.now();
 showViolationPrompt();
 try{
  const d=await api('/api/sessions/'+state.session.id+'/violations',{method:'POST',body:JSON.stringify({type,detail})});
  state.session=d.session;updateStrike();
  if(d.sanctionApplied){handleStopped();return;}
  showViolationPrompt();
 }catch(e){
  state.warningMessage=detail+' Peringatan belum berhasil dicatat ke server karena koneksi terganggu. Hubungi pengawas jika masalah berlanjut.';
  showViolationPrompt();toast('Peringatan belum tersinkron: '+e.message);
 }finally{setTimeout(()=>state.violationBusy=false,900);}
}
function handleStopped(){
 if(!state.session)return;state.ending=true;state.violationOverlayOpen=false;clearInterval(state.timer);clearInterval(state.heartbeat);
 $('violationModal').classList.add('hidden');
 $('finalTitle').textContent=state.session.status==='suspended'?'Sesi ditangguhkan':'Sesi ujian dihentikan';
 $('finalMessage').textContent='Sesi dihentikan berdasarkan aturan pengawasan room. Hubungi dosen/pengawas jika ada gangguan teknis.';
 $('finalScore').textContent='—';$('resultNote').textContent='Hasil akan ditinjau oleh dosen.';
 state.result={status:state.session.status,completedAt:Date.now(),objectiveEarnedPoints:0,objectiveMaxPoints:0,finalScore:null};
 showView('resultView');
}
async function finishSession(auto=false){
 if(!state.session||state.ending||state.finishPending)return;
 state.finishPending=true;$('finishExam').disabled=true;$('confirmFinishButton').disabled=true;
 Object.values(state.saveTimers).forEach(clearTimeout);
 try{
  for(const q of state.exam.questions){if(isEssay(q)&&state.answers[q.id]!==undefined)await saveAnswer(q,state.answers[q.id]);}
  state.ending=true;clearInterval(state.timer);clearInterval(state.heartbeat);$('violationModal').classList.add('hidden');
  await Promise.allSettled(state.pendingSaves);
  const d=await api('/api/sessions/'+state.session.id+'/finish',{method:'POST',body:JSON.stringify({auto})});
  const manual=state.exam.questions.some(q=>q.type==='mcq_manual'||q.type==='essay_short'||q.type==='essay_long');
  state.result={...d.result,completedAt:Date.now(),autoScorePending:manual};
  $('finalTitle').textContent=auto?'Waktu ujian habis':'Jawaban berhasil dikumpulkan';
  $('finalMessage').textContent='Jawaban Anda sudah tersimpan. '+(manual?'Jawaban yang memerlukan penilaian manual akan diperiksa oleh dosen.':'Skor pilihan ganda dihitung otomatis.');
  $('finalScore').textContent=d.result.objectiveMaxPoints?Number(d.result.objectiveEarnedPoints||0)+' / '+Number(d.result.objectiveMaxPoints)+' poin':(d.result.score==null?'Menunggu penilaian':'0 poin');
  $('resultNote').textContent=manual?'Skor yang tampil adalah poin otomatis. Nilai akhir akan diinformasikan setelah dosen menyelesaikan penilaian.':'Ini merupakan bukti pengumpulan dan skor otomatis ujian Anda.';
  showView('resultView');sessionStorage.removeItem(TOKEN_KEY);sessionStorage.removeItem(ROOM_KEY);
  if(document.fullscreenElement){try{await document.exitFullscreen();}catch{}}
 }catch(e){state.ending=false;state.finishPending=false;$('finishExam').disabled=false;$('confirmFinishButton').disabled=false;toast(e.message);}
}
function downloadResultProof(){
 if(!state.result||!state.user||!state.exam){toast('Bukti hasil belum tersedia.');return;}
 const canvas=document.createElement('canvas');canvas.width=1200;canvas.height=1500;
 const ctx=canvas.getContext('2d');if(!ctx){toast('Browser tidak mendukung pembuatan gambar. Gunakan tangkap layar halaman ini.');return;}
 const navy='#142846',gold='#b88a42',muted='#64748b',line='#dbe3ed';
 ctx.fillStyle='#f4f7fb';ctx.fillRect(0,0,1200,1500);
 ctx.fillStyle=navy;ctx.fillRect(0,0,1200,260);
 ctx.fillStyle=gold;ctx.fillRect(90,82,70,70);
 ctx.fillStyle=navy;ctx.font='800 48px Manrope, Arial';ctx.textAlign='center';ctx.fillText('E',125,134);
 ctx.textAlign='left';ctx.fillStyle='#ffffff';ctx.font='800 42px Manrope, Arial';ctx.fillText('EXAMGUARD',190,130);
 ctx.fillStyle='#d8c18f';ctx.font='600 20px Arial';ctx.fillText('BUKTI PENGUMPULAN UJIAN',92,195);
 ctx.fillStyle=navy;ctx.font='800 46px Manrope, Arial';ctx.fillText('Hasil pengerjaan ujian',92,350);
 ctx.fillStyle=muted;ctx.font='24px Arial';ctx.fillText('Dokumen bukti yang dibuat dari portal ExamGuard',92,400);
 ctx.strokeStyle=line;ctx.lineWidth=2;ctx.strokeRect(80,465,1040,380);
 ctx.fillStyle=muted;ctx.font='700 19px Arial';ctx.fillText('NAMA PESERTA',120,525);
 ctx.fillStyle=navy;ctx.font='700 31px Arial';ctx.fillText(String(state.user.name||'Peserta').slice(0,45),120,570);
 ctx.fillStyle=muted;ctx.font='700 19px Arial';ctx.fillText('NIM / IDENTITAS',120,635);
 ctx.fillStyle=navy;ctx.font='26px Arial';ctx.fillText(String(state.user.studentCode||'—').slice(0,50),120,675);
 ctx.fillStyle=muted;ctx.font='700 19px Arial';ctx.fillText('UJIAN / ROOM',120,740);
 ctx.fillStyle=navy;ctx.font='26px Arial';ctx.fillText(String(state.exam.title||'—').slice(0,55),120,780);
 ctx.fillStyle=muted;ctx.font='700 19px Arial';ctx.fillText('KODE ROOM',740,525);
 ctx.fillStyle=navy;ctx.font='26px Arial';ctx.fillText(String(state.session?.roomCode||state.roomCode||'—'),740,570);
 ctx.fillStyle=muted;ctx.font='700 19px Arial';ctx.fillText('WAKTU PENGUMPULAN',740,635);
 ctx.fillStyle=navy;ctx.font='23px Arial';ctx.fillText(new Date(state.result.completedAt||Date.now()).toLocaleString('id-ID'),740,675);
 ctx.fillStyle=gold;ctx.fillRect(80,895,1040,260);
 ctx.fillStyle=navy;ctx.font='700 21px Arial';ctx.fillText('POIN OTOMATIS DIPEROLEH',120,955);
 const points=state.result.objectiveMaxPoints?Number(state.result.objectiveEarnedPoints||0)+' / '+Number(state.result.objectiveMaxPoints)+' poin':'Menunggu penilaian dosen';
 ctx.font='800 54px Manrope, Arial';ctx.fillText(points,120,1040);
 ctx.fillStyle=navy;ctx.font='22px Arial';
 const status=state.result.autoScorePending?'Nilai manual atau esai masih menunggu pemeriksaan dosen.':'Jawaban telah dikumpulkan dan skor otomatis telah dihitung.';
 ctx.fillText(status,120,1100);
 ctx.fillStyle=muted;ctx.font='20px Arial';ctx.fillText('Status sesi: '+(state.result.status||'Selesai')+'  •  Pelanggaran: '+(state.session?.violations||0),92,1245);
 ctx.fillText('ID sesi: '+(state.session?.id||'—'),92,1290);
 ctx.fillText('Simpan gambar ini sebagai bukti pengumpulan. Nilai manual dapat berubah setelah diperiksa dosen.',92,1370);
 canvas.toBlob(blob=>{
  if(!blob){toast('Gambar tidak dapat dibuat. Gunakan tangkap layar halaman ini.');return;}
  const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download='ExamGuard-Bukti-Hasil-'+String(state.user.studentCode||'peserta').replace(/[^a-z0-9_-]/gi,'')+'.png';link.click();setTimeout(()=>URL.revokeObjectURL(url),1500);
 },'image/png');
}
$('downloadResultProof').addEventListener('click',downloadResultProof);
$('prevQuestion').addEventListener('click',()=>{if(state.index>0){state.index--;renderQuestion();}});
$('nextQuestion').addEventListener('click',()=>{if(state.index<state.exam.questions.length-1){state.index++;renderQuestion();}else $('confirmFinish').classList.remove('hidden');});
$('finishExam').addEventListener('click',()=>$('confirmFinish').classList.remove('hidden'));
$('cancelFinish').addEventListener('click',()=>$('confirmFinish').classList.add('hidden'));
$('confirmFinishButton').addEventListener('click',()=>{$('confirmFinish').classList.add('hidden');finishSession(false);});
document.addEventListener('fullscreenchange',()=>{if(state.session&&!state.ending&&!state.violationOverlayOpen&&!document.fullscreenElement)recordViolation('fullscreen_exit','Anda keluar dari mode fullscreen. Baca peringatan lalu pilih lanjut mengerjakan.');});
document.addEventListener('visibilitychange',()=>{
 if(!state.session||state.ending)return;
 if(document.visibilityState==='hidden')recordViolation('visibility_hidden','Halaman ujian tidak lagi terlihat atau peserta berpindah aplikasi.');
 else if(state.violationOverlayOpen)showViolationPrompt();
});
window.addEventListener('blur',()=>{if(state.session&&!state.ending&&!state.violationOverlayOpen&&document.visibilityState==='visible')recordViolation('window_blur','Jendela ujian kehilangan fokus.');});
['copy','cut','paste','contextmenu'].forEach(type=>document.addEventListener(type,e=>{if(state.session&&!state.ending){e.preventDefault();e.stopImmediatePropagation();recordViolation('clipboard_'+type,'Aktivitas '+type+' pada halaman ujian.');}},true));
document.addEventListener('selectstart',e=>{if(!state.session||state.ending)return;if(e.target?.closest?.('input,textarea,[contenteditable="true"]'))return;e.preventDefault();recordViolation('text_selection','Peserta mencoba menyeleksi teks soal.');},true);
document.addEventListener('dragstart',e=>{if(!state.session||state.ending)return;e.preventDefault();recordViolation('drag_attempt','Peserta mencoba menarik atau menyalin elemen halaman ujian.');},true);
document.addEventListener('keydown',e=>{
 if(!state.session||state.ending)return;
 const key=String(e.key||'').toLowerCase(),modifier=e.ctrlKey||e.metaKey;
 const blockedShortcut=(modifier&&['a','c','v','x','p','s','u'].includes(key))||(modifier&&e.shiftKey&&['i','j','c'].includes(key))||(modifier&&key==='insert')||(e.shiftKey&&key==='insert')||key==='f12';
 if(blockedShortcut){e.preventDefault();e.stopImmediatePropagation();recordViolation('keyboard_shortcut','Kombinasi keyboard yang dibatasi terdeteksi pada halaman ujian.');}
},true);
window.addEventListener('pagehide',()=>{if(state.session&&!state.ending&&state.token){fetch(API+'/api/sessions/'+state.session.id+'/leave',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+state.token},body:JSON.stringify({type:'page_exit',detail:'Peserta meninggalkan halaman ujian.'}),keepalive:true}).catch(()=>{});}});
async function restoreSession(){
 if(!state.token||!state.roomCode)return;
 try{
  const d=await api('/api/auth/me');if(d.role!=='participant')throw new Error('Sesi peserta tidak valid.');
  state.user=d.user;const room=await api('/api/public/rooms/'+encodeURIComponent(state.roomCode),{headers:{}});
  state.room=room.room;
  const rooms=await api('/api/student/rooms'),mine=(rooms.rooms||[]).find(x=>x.roomCode===state.roomCode);
  if(mine&&mine.myStatus==='active')await startRoom(state.roomCode);
  else showReadyScreen();
 }catch(e){state.token='';sessionStorage.removeItem(TOKEN_KEY);sessionStorage.removeItem(ROOM_KEY);toast('Sesi sebelumnya tidak dapat dilanjutkan. '+e.message);}
}
checkHealth().then(restoreSession);
})();