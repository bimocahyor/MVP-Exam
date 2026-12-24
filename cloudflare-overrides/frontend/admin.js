(() => {
'use strict';
const API=String(window.EXAMGUARD_CONFIG?.API_BASE_URL||'').replace(/\/$/,'');
const TOKEN_KEY='examguard_admin_token_v3';
const $=id=>document.getElementById(id);
const state={token:localStorage.getItem(TOKEN_KEY)||'',user:null,exams:[],rooms:[],participants:[],results:[],questionSeq:0,fieldSeq:0,review:null};
$('year').textContent=new Date().getFullYear();
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dateLabel=v=>v?new Date(v).toLocaleString('id-ID',{dateStyle:'medium',timeStyle:'short'}):'—';
function toast(m){$('toast').textContent=m;$('toast').classList.add('show');setTimeout(()=>$('toast').classList.remove('show'),3200);}
function feedback(id,m,error=true){$(id).textContent=m||'';$(id).style.color=error?'#bf4d58':'#168568';}
async function api(path,options={}){
 if(!API)throw new Error('Backend belum terhubung. Periksa konfigurasi API.');
 const headers={'Content-Type':'application/json',...(state.token?{Authorization:'Bearer '+state.token}:{}),...(options.headers||{})};
 const response=await fetch(API+path,{...options,headers});
 const body=await response.json().catch(()=>({}));
 if(!response.ok){if(response.status===401&&state.token)logout(false);throw new Error(body.error||'Permintaan gagal ('+response.status+')');}
 return body;
}
function nav(name){
 document.querySelectorAll('.tab').forEach(x=>x.classList.toggle('active',x.dataset.section===name));
 document.querySelectorAll('.section').forEach(x=>x.classList.toggle('hidden',x.id!=='section-'+name));
 if(name==='results')loadResults().catch(e=>toast(e.message));
 if(name==='participants')loadParticipants().catch(e=>toast(e.message));
}
document.querySelectorAll('.tab').forEach(b=>b.addEventListener('click',()=>nav(b.dataset.section)));
document.querySelectorAll('[data-goto]').forEach(b=>b.addEventListener('click',()=>nav(b.dataset.goto)));
function showApp(){
 $('adminLogin').classList.add('hidden');$('adminApp').classList.remove('hidden');$('adminLogout').classList.remove('hidden');
 $('adminName').textContent=state.user?.name||'Administrator';
}
async function login(username,password){
 const d=await api('/api/auth/login',{method:'POST',headers:{},body:JSON.stringify({role:'admin',username,password})});
 state.token=d.token;state.user=d.user;localStorage.setItem(TOKEN_KEY,state.token);showApp();await loadAll();
}
async function restore(){
 if(!state.token)return;
 try{const d=await api('/api/auth/me');if(d.role!=='admin')throw new Error('Akun bukan Admin.');state.user=d.user;showApp();await loadAll();}
 catch{state.token='';localStorage.removeItem(TOKEN_KEY);}
}
async function logout(call=true){
 if(call&&state.token){try{await api('/api/auth/logout',{method:'POST',body:'{}'});}catch{}}
 state.token='';state.user=null;localStorage.removeItem(TOKEN_KEY);
 $('adminApp').classList.add('hidden');$('adminLogin').classList.remove('hidden');$('adminLogout').classList.add('hidden');
}
$('adminLoginForm').addEventListener('submit',async e=>{
 e.preventDefault();$('adminLoginButton').disabled=true;feedback('adminLoginFeedback','');
 try{await login($('adminUsername').value.trim(),$('adminPassword').value);}
 catch(err){feedback('adminLoginFeedback',err.message);}
 finally{$('adminLoginButton').disabled=false;}
});
$('adminLogout').addEventListener('click',()=>logout(true));
async function checkServer(){
 if(!API){$('serverState').textContent='API belum dikonfigurasi';$('adminLoginButton').disabled=true;feedback('adminLoginFeedback','Backend belum terhubung.');return;}
 try{await api('/api/health',{headers:{}});$('serverState').textContent='● Server terhubung';$('serverState').style.color='#8ad7b9';$('adminLoginButton').disabled=false;}
 catch{$('serverState').textContent='Server tidak tersedia';$('adminLoginButton').disabled=true;}
}
async function loadAll(){
 const [overview,exams,participants,rooms]=await Promise.all([api('/api/admin/overview'),api('/api/admin/exams'),api('/api/admin/participants'),api('/api/admin/rooms')]);
 state.exams=exams.exams||[];state.participants=participants.participants||[];state.rooms=rooms.rooms||[];
 $('statParticipants').textContent=overview.participants??0;$('statExams').textContent=overview.exams??0;$('statRooms').textContent=overview.rooms??0;$('statPending').textContent=overview.pendingGrading??0;
 renderExams();renderRoomSelect();renderRooms();renderParticipants();renderResultRoomFilter();await loadResults();
}
$('refreshAll').addEventListener('click',()=>loadAll().then(()=>toast('Data diperbarui.')).catch(e=>toast(e.message)));

// Question builder: auto MCQ, lecturer-marked MCQ, short essay, long essay.
const typeLabels={mcq_auto:'Pilihan ganda · nilai otomatis',mcq_manual:'Pilihan ganda · dinilai dosen',essay_short:'Esai pendek',essay_long:'Esai panjang'};
function readQuestion(wrap){
 const type=wrap.querySelector('.q-type').value,opts=[...wrap.querySelectorAll('.q-option')].map(x=>x.value);
 const correct=wrap.querySelector('.q-correct')?.value??'';
 return {id:wrap.dataset.qid,text:wrap.querySelector('.q-text').value,type,options:opts,correctIndex:correct===''?null:Number(correct),points:Number(wrap.querySelector('.q-points')?.value||0),maxPoints:Number(wrap.querySelector('.q-maxpoints')?.value||wrap.querySelector('.q-points')?.value||10)};
}
function setActiveQuestion(active){
 [...$('questionBuilder').children].forEach(card=>{
  const collapsed=card!==active;card.classList.toggle('is-collapsed',collapsed);
  const toggle=card.querySelector('.collapse-question');if(toggle)toggle.textContent=collapsed?'Buka':'Ringkas';
 });
}
function updateQuestionPreview(wrap){
 const preview=wrap.querySelector('.question-preview'),input=wrap.querySelector('.q-text');
 if(preview&&input)preview.textContent=input.value.trim().replace(/\s+/g,' ').slice(0,150)||'Pertanyaan belum diisi';
}
function createQuestionNode(data={}){
 const wrap=document.createElement('article');wrap.className='question-block';wrap.dataset.qid=data.id||('q-'+crypto.randomUUID());
 const type=data.type==='mcq'?'mcq_auto':(data.type||'mcq_auto');
 const options=Array.isArray(data.options)&&data.options.length?data.options.slice():['','','',''];
 drawQuestion(wrap,{...data,type,options});
 return wrap;
}
function addQuestion(data={},settings={}){
 const wrap=createQuestionNode(data);$('questionBuilder').append(wrap);refreshQuestionOrder();setActiveQuestion(wrap);
 if(!settings.skipDistribute&&$('autoDistributePoints')?.checked)distributePoints();
 else updatePointsSummary();
 return wrap;
}
function refreshQuestionOrder(){[...$('questionBuilder').children].forEach((el,i)=>{const x=el.querySelector('.question-number');if(x)x.textContent='PERTANYAAN '+(i+1);});}
function duplicateQuestion(wrap){
 const data=readQuestion(wrap);data.id='q-'+crypto.randomUUID();
 const clone=createQuestionNode(data);wrap.insertAdjacentElement('afterend',clone);refreshQuestionOrder();setActiveQuestion(clone);
 $('autoDistributePoints').checked=false;updatePointsSummary();
 toast('Pertanyaan diduplikat dengan pilihan, kunci, jenis, dan bobot yang sama. Pembagian poin otomatis dimatikan agar bobot duplikat tetap sama.');
}
function drawQuestion(wrap,data){
 const type=data.type||'mcq_auto',options=(data.options||[]).slice(),isMcq=type==='mcq_auto'||type==='mcq_manual',isAuto=type==='mcq_auto';
 const currentPoint=Number(data.points??data.maxPoints??10);
 wrap.innerHTML='<div class="question-head"><strong class="question-number"></strong><select class="q-type" aria-label="Jenis pertanyaan">'+Object.entries(typeLabels).map(([k,v])=>'<option value="'+k+'" '+(type===k?'selected':'')+'>'+v+'</option>').join('')+'</select><span class="question-preview"></span><button type="button" class="button light collapse-question">Ringkas</button><button type="button" class="button light duplicate-question">Duplikat</button><button type="button" class="remove-question">Hapus ×</button></div>'+
 '<textarea class="q-text" maxlength="3000" placeholder="Tulis pertanyaan di sini…">'+esc(data.text||'')+'</textarea>'+
 '<div class="q-options-area"></div><div class="q-settings-area"></div><p class="q-hint">'+(isAuto?'Pilih kunci jawaban. Jika benar peserta memperoleh poin yang ditentukan; jika salah atau kosong memperoleh 0.':type==='mcq_manual'?'Tidak ada kunci otomatis. Dosen memeriksa pilihan peserta dan menentukan nilainya.':type==='essay_short'?'Peserta menjawab dengan teks singkat. Dosen memeriksa dan memberi nilai.':'Peserta menjawab dengan uraian panjang. Dosen memeriksa dan memberi nilai.')+'</p>';
 updateQuestionPreview(wrap);
 const optionsArea=wrap.querySelector('.q-options-area'),settings=wrap.querySelector('.q-settings-area');
 if(isMcq){
  optionsArea.innerHTML='<div class="q-option-list">'+options.map((o,i)=>'<div class="option-row"><b>'+String.fromCharCode(65+i)+'</b><input class="q-option" maxlength="600" placeholder="Pilihan '+String.fromCharCode(65+i)+'" value="'+esc(o)+'"><button type="button" class="remove-option" data-index="'+i+'" title="Hapus opsi">×</button></div>').join('')+'</div><div class="option-actions"><button type="button" class="button light add-option" '+(options.length>=8?'disabled':'')+'>＋ Tambah opsi</button></div>';
  if(isAuto){
   const selected=data.correctIndex===null||data.correctIndex===undefined?'':String(data.correctIndex);
   settings.innerHTML='<div class="q-settings"><label>Kunci jawaban<select class="q-correct"><option value="">Pilih kunci jawaban</option>'+options.map((o,i)=>'<option value="'+i+'" '+(selected===String(i)?'selected':'')+'>Pilihan '+String.fromCharCode(65+i)+'</option>').join('')+'</select></label><label>Poin jika benar<input class="q-points" type="number" min="1" max="1000" step="1" value="'+esc(data.points??currentPoint)+'"></label></div>';
  }else{
   settings.innerHTML='<div class="q-settings"><label>Bobot maksimal untuk dosen<input class="q-maxpoints" type="number" min="0.01" max="1000" step="0.01" value="'+esc(data.maxPoints??currentPoint)+'"></label><p class="q-hint">Poin ini menjadi batas tertinggi saat dosen memberi nilai manual.</p></div>';
  }
  wrap.querySelector('.add-option').addEventListener('click',()=>{const current=readQuestion(wrap),vals=current.options;if(vals.length<8){vals.push('');drawQuestion(wrap,{...current,options:vals});}});
  wrap.querySelectorAll('.remove-option').forEach(b=>b.addEventListener('click',()=>{const current=readQuestion(wrap),vals=current.options,removeIndex=Number(b.dataset.index);if(vals.length<=2){toast('Pilihan ganda membutuhkan minimal dua opsi.');return;}vals.splice(removeIndex,1);if(current.correctIndex===removeIndex)current.correctIndex=null;else if(current.correctIndex>removeIndex)current.correctIndex-=1;drawQuestion(wrap,{...current,options:vals});}));
 }else{
  settings.innerHTML='<div class="q-settings"><label>Bobot maksimal untuk dosen<input class="q-maxpoints" type="number" min="0.01" max="1000" step="0.01" value="'+esc(data.maxPoints??currentPoint)+'"></label><p class="q-hint">Dosen akan menentukan nilai sampai bobot maksimal ini.</p></div>';
 }
 wrap.querySelector('.q-type').addEventListener('change',e=>{
  const current=readQuestion(wrap),wasCollapsed=wrap.classList.contains('is-collapsed');drawQuestion(wrap,{...current,type:e.target.value});
  const toggle=wrap.querySelector('.collapse-question');if(toggle)toggle.textContent=wasCollapsed?'Buka':'Ringkas';
  if(!wasCollapsed)setActiveQuestion(wrap);
  if($('autoDistributePoints').checked)distributePoints();
 });
 wrap.querySelector('.q-text').addEventListener('input',()=>updateQuestionPreview(wrap));
 wrap.querySelector('.collapse-question').addEventListener('click',e=>{e.stopPropagation();setActiveQuestion(wrap.classList.contains('is-collapsed')?wrap:null);});
 wrap.querySelector('.duplicate-question').addEventListener('click',()=>duplicateQuestion(wrap));
 wrap.querySelectorAll('.q-points,.q-maxpoints').forEach(field=>field.addEventListener('input',()=>{if($('autoDistributePoints').checked)$('autoDistributePoints').checked=false;updatePointsSummary();}));
 wrap.querySelector('.remove-question').addEventListener('click',()=>{const wasActive=!wrap.classList.contains('is-collapsed');wrap.remove();refreshQuestionOrder();if(wasActive){const remaining=[...$('questionBuilder').children];setActiveQuestion(remaining[remaining.length-1]||null);}if($('autoDistributePoints').checked)distributePoints();else updatePointsSummary();});
}
$('questionBuilder').addEventListener('click',e=>{
 const card=e.target.closest('.question-block');if(!card||!card.classList.contains('is-collapsed'))return;
 if(e.target.closest('.question-head button,.question-head select'))return;
 setActiveQuestion(card);
});
function updatePointsSummary(){
 if(!$('pointsSummary'))return;
 const total=[...$('questionBuilder').children].reduce((sum,w)=>{const q=readQuestion(w);return sum+(q.type==='mcq_auto'?q.points:q.maxPoints);},0);
 const target=Number($('examTotalPoints').value)||0;
 $('pointsSummary').textContent='Total bobot soal: '+Number(total.toFixed(2))+' / '+target+' poin'+(Math.abs(total-target)>0.001?' · belum sama dengan target':' · sesuai target');
}
function distributePoints(){
 const rows=[...$('questionBuilder').children],total=Math.max(1,Math.round(Number($('examTotalPoints').value)||100));
 if(!rows.length){updatePointsSummary();return;}
 const base=Math.floor(total/rows.length),remainder=total%rows.length;
 rows.forEach((wrap,i)=>{
  const value=base+(i<remainder?1:0),type=wrap.querySelector('.q-type').value;
  const field=type==='mcq_auto'?wrap.querySelector('.q-points'):wrap.querySelector('.q-maxpoints');
  if(field)field.value=String(value);
 });
 updatePointsSummary();
}
$('addQuestion').addEventListener('click',()=>addQuestion());
$('distributePoints').addEventListener('click',()=>{distributePoints();toast('Total poin dibagikan ke semua pertanyaan.');});
$('examTotalPoints').addEventListener('input',()=>{if($('autoDistributePoints').checked)distributePoints();else updatePointsSummary();});
$('autoDistributePoints').addEventListener('change',()=>{if($('autoDistributePoints').checked)distributePoints();else updatePointsSummary();});
function clearExamForm(){
 $('examForm').reset();$('editExamId').value='';$('examDuration').value=60;$('examPenalty').value='block';$('examPenaltyPoints').value=5;$('examMaxViolations').value=3;$('examBlockMinutes').value=60;$('examTotalPoints').value=100;$('autoDistributePoints').checked=true;$('randomizeQuestions').checked=false;
 $('questionBuilder').innerHTML='';$('examFormTitle').textContent='Buat paket ujian baru';$('saveExamButton').textContent='Simpan paket ujian';feedback('examFeedback','');addQuestion();
}
function getExamPayload(){
 const questions=[...$('questionBuilder').children].map(w=>{
  const q=readQuestion(w),base={id:q.id,text:q.text.trim(),type:q.type};
  if(q.type==='mcq_auto'||q.type==='mcq_manual'){
   base.options=q.options.map(x=>x.trim());
   if(q.type==='mcq_auto'){base.correctIndex=q.correctIndex;base.points=q.points;}
   else base.maxPoints=q.maxPoints;
  }else base.maxPoints=q.maxPoints;
  return base;
 });
 return {title:$('examTitle').value.trim(),durationMinutes:Number($('examDuration').value),penaltyMode:$('examPenalty').value,penaltyPoints:Number($('examPenaltyPoints').value),maxViolations:Number($('examMaxViolations').value),blockMinutes:Number($('examBlockMinutes').value),randomizeQuestions:$('randomizeQuestions').checked,totalPoints:Number($('examTotalPoints').value),questions};
}
async function loadScript(src,globalName){
 if(window[globalName])return window[globalName];
 await new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=src;s.onload=resolve;s.onerror=()=>reject(new Error('Library pembaca dokumen tidak dapat dimuat. Periksa koneksi internet.'));document.head.appendChild(s);});
 if(!window[globalName])throw new Error('Library pembaca dokumen tidak tersedia.');return window[globalName];
}
function parseImportedText(source){
 const lines=String(source||'').replace(/\r/g,'\n').replace(/\u00a0/g,' ').split('\n').map(x=>x.trim()).filter(Boolean);
 const items=[];let current=null,lastOption=-1,keySection=false;
 const startQuestion=(text)=>{if(current&&(current.text.trim()||current.options.length))items.push(current);current={text:text||'',options:[],correctIndex:null};lastOption=-1;keySection=false;};
 for(const line of lines){
  if(/^(?:halaman\s+\d+|page\s+\d+)$/i.test(line))continue;
  if(/^(?:kunci\s+jawaban|daftar\s+kunci(?:\s+jawaban)?|answer\s+key)\s*:?\s*$/i.test(line)){keySection=true;lastOption=-1;continue;}
  if(keySection){
   const keyRow=line.match(/^(\d{1,3})[.)\s\-:]+([A-H])\s*$/i);
   if(keyRow){const index=Number(keyRow[1])-1;if(items[index])items[index].correctIndex=keyRow[2].toUpperCase().charCodeAt(0)-65;else if(current&&index===items.length)current.correctIndex=keyRow[2].toUpperCase().charCodeAt(0)-65;continue;}
   if(/^(?:keterangan|catatan|pembahasan)\b/i.test(line))continue;
  }
  const inlineKey=line.match(/^(?:kunci(?:\s+jawaban)?|jawaban(?:\s+benar)?|answer(?:\s+key)?)\s*[:=\-]\s*([a-h])\b/i);
  if(inlineKey&&current){current.correctIndex=inlineKey[1].toUpperCase().charCodeAt(0)-65;lastOption=-1;continue;}
  const numbered=line.match(/^(?:soal\s*)?(\d{1,3})[.)]\s*(.*)$/i);
  if(numbered){
   if(keySection){const index=Number(numbered[1])-1,letter=numbered[2].match(/^([A-H])\s*$/i);if(letter){if(items[index])items[index].correctIndex=letter[1].toUpperCase().charCodeAt(0)-65;else if(current&&index===items.length)current.correctIndex=letter[1].toUpperCase().charCodeAt(0)-65;continue;}}
   startQuestion(numbered[2]);continue;
  }
  const option=line.match(/^([A-H])[.)\:]\s*(.*)$/i);
  if(option&&!keySection){
   if(!current)startQuestion('');
   const index=option[1].toUpperCase().charCodeAt(0)-65;
   current.options[index]=option[2].trim();lastOption=index;continue;
  }
  if(!current)startQuestion(line);
  else if(keySection){continue;}
  else if(lastOption>=0)current.options[lastOption]=(current.options[lastOption]+' '+line).trim();
  else current.text=(current.text+' '+line).trim();
 }
 if(current&&(current.text.trim()||current.options.length))items.push(current);
 return items.filter(q=>q.text.trim()||q.options.filter(Boolean).length).map(q=>{
  const options=q.options.map(x=>String(x||'').trim()).filter(Boolean);
  const validKey=Number.isInteger(q.correctIndex)&&q.correctIndex>=0&&q.correctIndex<options.length;
  return {id:'q-'+crypto.randomUUID(),text:q.text.trim(),type:options.length>=2?'mcq_auto':'essay_long',options,correctIndex:validKey?q.correctIndex:null,points:10,maxPoints:10};
 });
}
async function extractQuestionFile(file){
 const ext=file.name.split('.').pop().toLowerCase();
 if(['txt','md'].includes(ext))return await file.text();
 if(ext==='docx'){
  const mammoth=await loadScript('https://cdn.jsdelivr.net/npm/mammoth@1.9.0/mammoth.browser.min.js','mammoth');
  const result=await mammoth.extractRawText({arrayBuffer:await file.arrayBuffer()});return result.value||'';
 }
 if(ext==='pdf'){
  const pdfjs=await loadScript('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js','pdfjsLib');
  pdfjs.GlobalWorkerOptions.workerSrc='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  const pdf=await pdfjs.getDocument({data:await file.arrayBuffer()}).promise,all=[];
  for(let p=1;p<=pdf.numPages;p++){const page=await pdf.getPage(p),content=await page.getTextContent(),rows=new Map();for(const item of content.items){const y=Math.round(item.transform?.[5]||0);rows.set(y,(rows.get(y)||'')+item.str+' ');}all.push([...rows.entries()].sort((a,b)=>b[0]-a[0]).map(x=>x[1].trim()).join('\n'));}
  return all.join('\n');
 }
 throw new Error('Format belum didukung. Gunakan Word .docx, PDF, atau TXT/Markdown. File .doc lama belum didukung.');
}
$('importQuestions').addEventListener('click',async()=>{
 const file=$('questionFile').files[0];feedback('importFeedback','');
 if(!file){feedback('importFeedback','Pilih file soal terlebih dahulu.');return;}
 $('importQuestions').disabled=true;$('importQuestions').textContent='Membaca dokumen…';
 try{
  const text=await extractQuestionFile(file),questions=parseImportedText(text);
  if(!questions.length)throw new Error('Soal tidak terdeteksi. Gunakan format nomor soal (1.), pilihan A. sampai H., dan pisahkan pertanyaan dengan nomor.');
  questions.forEach(q=>addQuestion(q,{skipDistribute:true}));
  if($('autoDistributePoints').checked)distributePoints();else updatePointsSummary();
  const missing=questions.filter(q=>q.type==='mcq_auto'&&q.correctIndex===null).length;
  feedback('importFeedback',questions.length+' soal berhasil dimasukkan ke paket. '+(missing?missing+' soal pilihan ganda belum memiliki kunci yang terdeteksi; pilih kunci jawaban secara manual.':'Periksa kembali teks dan kunci sebelum menyimpan.'),false);
  $('questionFile').value='';
  $('questionBuilder').scrollIntoView({behavior:'smooth',block:'start'});
 }catch(e){feedback('importFeedback',e.message);}
 finally{$('importQuestions').disabled=false;$('importQuestions').textContent='Baca & masukkan soal';}
});

$('examForm').addEventListener('submit',async e=>{
 e.preventDefault();feedback('examFeedback','');const payload=getExamPayload();
 if(!payload.questions.length){feedback('examFeedback','Tambahkan minimal satu pertanyaan.');return;}
 for(let i=0;i<payload.questions.length;i++){const q=payload.questions[i];if(!q.text){feedback('examFeedback','Pertanyaan nomor '+(i+1)+' belum diisi.');return;}if(q.type.startsWith('mcq')&&(q.options.length<2||q.options.some(o=>!o))){feedback('examFeedback','Lengkapi semua pilihan pada soal nomor '+(i+1)+'.');return;}if(q.type==='mcq_auto'&&(q.correctIndex===null||q.correctIndex===undefined||!q.points||q.points<1)){feedback('examFeedback','Pilih kunci jawaban dan isi poin untuk soal otomatis.');return;}if(q.type!=='mcq_auto'&&(!q.maxPoints||q.maxPoints<=0)){feedback('examFeedback','Isi bobot maksimal pada soal manual/esai nomor '+(i+1)+'.');return;}}
 const actualTotal=payload.questions.reduce((sum,q)=>sum+(q.type==='mcq_auto'?q.points:q.maxPoints),0),targetTotal=Number($('examTotalPoints').value)||100;
 if(Math.abs(actualTotal-targetTotal)>0.001){feedback('examFeedback','Total bobot saat ini '+actualTotal+' poin, sedangkan target '+targetTotal+' poin. Klik “Bagi poin ke semua soal” atau sesuaikan bobot secara manual.');return;}
 $('saveExamButton').disabled=true;$('saveExamButtonTop').disabled=true;
 try{const id=$('editExamId').value;await api(id?'/api/admin/exams/'+id:'/api/admin/exams',{method:id?'PUT':'POST',body:JSON.stringify(payload)});toast(id?'Paket soal diperbarui.':'Paket ujian berhasil dibuat.');clearExamForm();await loadAll();}
 catch(err){feedback('examFeedback',err.message);}
 finally{$('saveExamButton').disabled=false;$('saveExamButtonTop').disabled=false;}
});
$('cancelExamEdit').addEventListener('click',clearExamForm);
function renderExams(){
 $('examCount').textContent=state.exams.length+' paket';
 $('examList').innerHTML=state.exams.map(x=>'<article class="list-item"><div><h4>'+esc(x.title)+'</h4><p>'+x.questions.length+' pertanyaan · '+x.durationMinutes+' menit<br>'+x.questions.map(q=>typeLabels[q.type||'mcq_auto']||'Pilihan ganda').filter((v,i,a)=>a.indexOf(v)===i).map(esc).join(' · ')+'</p></div><div class="list-actions"><button class="primary-mini" data-edit-exam="'+x.id+'">Edit</button><button data-delete-exam="'+x.id+'">Hapus</button></div></article>').join('')||'<div class="empty">Belum ada paket ujian. Buat paket pertama Anda.</div>';
 $('examList').querySelectorAll('[data-edit-exam]').forEach(b=>b.addEventListener('click',()=>{const x=state.exams.find(z=>z.id===Number(b.dataset.editExam));if(!x)return;$('editExamId').value=x.id;$('examTitle').value=x.title;$('examDuration').value=x.durationMinutes;$('examPenalty').value=x.penaltyMode;$('examPenaltyPoints').value=x.penaltyPoints;$('examMaxViolations').value=x.maxViolations;$('examBlockMinutes').value=x.blockMinutes;$('randomizeQuestions').checked=Boolean(x.randomizeQuestions);$('examTotalPoints').value=x.questions.reduce((sum,q)=>sum+Number(q.type==='mcq_auto'?q.points:(q.maxPoints||q.points||10)),0)||100;$('autoDistributePoints').checked=false;$('questionBuilder').innerHTML='';x.questions.forEach(q=>addQuestion(q,{skipDistribute:true}));updatePointsSummary();$('examFormTitle').textContent='Edit paket ujian';$('saveExamButton').textContent='Simpan perubahan';nav('exams');window.scrollTo({top:0,behavior:'smooth'});}));
 $('examList').querySelectorAll('[data-delete-exam]').forEach(b=>b.addEventListener('click',async()=>{
  const exam=state.exams.find(x=>x.id===Number(b.dataset.deleteExam));if(!exam)return;
  if(!confirm('Apakah Anda yakin akan menghapus paket ujian “'+exam.title+'” dari Library? Jika paket sudah memiliki riwayat room atau sesi peserta, sistem akan mengarsipkannya dari Library agar nilai dan jawaban lama tetap aman. Paket yang masih dipakai room aktif/terjadwal harus ditutup terlebih dahulu.'))return;
  try{
   const result=await api('/api/admin/exams/'+exam.id,{method:'DELETE'});await loadAll();
   toast(result.archived?'Paket dihapus dari Library. Arsip dan riwayat ujian lama tetap tersimpan.':'Paket ujian berhasil dihapus permanen.');
  }catch(e){toast(e.message);}
 }));
}
clearExamForm();

// Room registration form builder.
const defaultFields=[{key:'name',label:'Nama lengkap',type:'text',required:true},{key:'nim',label:'NIM',type:'text',required:true},{key:'phone',label:'Nomor WhatsApp',type:'tel',required:true},{key:'email',label:'Alamat email',type:'email',required:true}];
function addIdentityField(f={}){
 const id=++state.fieldSeq,row=document.createElement('div');row.className='identity-row';row.dataset.field=id;
 row.innerHTML='<input class="field-key" placeholder="Kunci (contoh: alamat)" value="'+esc(f.key||('field_'+id))+'" aria-label="Kunci kolom"><input class="field-label" placeholder="Label kolom" value="'+esc(f.label||'')+'" aria-label="Nama kolom"><select class="field-type"><option value="text">Teks singkat</option><option value="email">Email</option><option value="tel">Nomor telepon</option><option value="number">Angka</option><option value="textarea">Teks panjang</option></select><label class="required-check"><input class="field-required" type="checkbox" '+(f.required!==false?'checked':'')+'> Wajib</label><button type="button" class="remove-field">Hapus</button>';
 row.querySelector('.field-type').value=f.type||'text';
 row.querySelector('.remove-field').addEventListener('click',()=>{row.remove();if(!$('identityFieldsBuilder').children.length)addIdentityField({key:'name',label:'Nama lengkap',type:'text',required:true});});
 $('identityFieldsBuilder').append(row);
}
function resetFields(){ $('identityFieldsBuilder').innerHTML='';defaultFields.forEach(addIdentityField);}
$('addIdentityField').addEventListener('click',()=>addIdentityField({key:'field_'+(state.fieldSeq+1),label:'Kolom tambahan',type:'text',required:false}));
function getFields(){
 return [...$('identityFieldsBuilder').children].map(row=>({key:row.querySelector('.field-key').value.trim(),label:row.querySelector('.field-label').value.trim(),type:row.querySelector('.field-type').value,required:row.querySelector('.field-required').checked}));
}
function renderRoomSelect(){
 $('roomExam').innerHTML=state.exams.map(x=>'<option value="'+x.id+'">'+esc(x.title)+'</option>').join('')||'<option value="">Buat paket ujian terlebih dahulu</option>';
 $('resultRoomFilter').innerHTML='<option value="">Semua room</option>'+state.rooms.map(r=>'<option value="'+r.id+'">'+esc(r.roomCode)+' · '+esc(r.title)+'</option>').join('');
}
function dateInput(d){const x=new Date(d.getTime()-d.getTimezoneOffset()*60000);return x.toISOString().slice(0,16);}
function initRoomForm(){const start=new Date(Date.now()+10*60000);$('roomStarts').value=dateInput(start);$('roomEnds').value=dateInput(new Date(start.getTime()+2*3600000));resetFields();}
$('roomForm').addEventListener('submit',async e=>{
 e.preventDefault();feedback('roomFeedback','');
 const fields=getFields();if(!fields.some(f=>['name','nama','studentName'].includes(f.key))){feedback('roomFeedback','Kolom Nama lengkap wajib ada. Pertahankan kunci kolom name.');return;}
 const start=new Date($('roomStarts').value),end=new Date($('roomEnds').value);
 try{
  const d=await api('/api/admin/rooms',{method:'POST',body:JSON.stringify({title:$('roomTitle').value.trim(),description:$('roomDescription').value.trim(),examId:Number($('roomExam').value),roomCode:$('roomCode').value.trim(),startsAt:start.toISOString(),endsAt:end.toISOString(),durationMinutes:Number($('roomDuration').value),formFields:fields})});
  toast('Room '+d.room.roomCode+' berhasil dibuat.');$('roomTitle').value='';$('roomDescription').value='';$('roomCode').value='';$('roomForm').reset();initRoomForm();await loadAll();
  feedback('roomFeedback','Kode room '+d.room.roomCode+' siap dibagikan setelah room dibuka.',false);
 }catch(err){feedback('roomFeedback',err.message);}
});
function renderRooms(){
 $('roomCount').textContent=state.rooms.length+' room';
 $('roomList').innerHTML=state.rooms.map(r=>{
  const expired=Number(r.endsAt)<=Date.now()||r.closeReason==='expired',statusLabel=expired?'Kedaluwarsa · ditutup':r.status==='closed'?'Ditutup manual':({scheduled:'Terjadwal',open:'Dibuka'})[r.status]||r.status;
  const description=r.description?'<br>'+esc(r.description):'';
  return '<article class="list-item"><div><h4>'+esc(r.title)+'</h4><p>'+esc(r.examTitle)+'<br>Kode room: <b>'+esc(r.roomCode)+'</b><br>'+dateLabel(r.startsAt)+' · '+r.durationMinutes+' menit<br>'+r.participantCount+' peserta · '+r.sessionCount+' sesi'+description+'</p><span class="state '+esc(r.status)+'">'+esc(statusLabel)+'</span></div><div class="list-actions"><button class="primary-mini" data-open-room="'+r.id+'" '+(r.status==='open'||expired?'disabled':'')+'>Buka room</button><button data-close-room="'+r.id+'" '+(r.status==='closed'?'disabled':'')+'>Tutup</button>'+ (r.status==='closed'?'<button class="danger" data-delete-room="'+r.id+'">Hapus permanen</button>':'') +'<button data-copy-room="'+esc(r.roomCode)+'">Salin kode</button></div></article>';
 }).join('')||'<div class="empty">Belum ada room. Buat room dan bagikan kodenya.</div>';
 $('roomList').querySelectorAll('[data-open-room]').forEach(b=>b.addEventListener('click',()=>setRoomStatus(b.dataset.openRoom,'open')));
 $('roomList').querySelectorAll('[data-close-room]').forEach(b=>b.addEventListener('click',()=>setRoomStatus(b.dataset.closeRoom,'closed')));
 $('roomList').querySelectorAll('[data-copy-room]').forEach(b=>b.addEventListener('click',()=>navigator.clipboard?.writeText(b.dataset.copyRoom).then(()=>toast('Kode room disalin.'))));
 $('roomList').querySelectorAll('[data-delete-room]').forEach(b=>b.addEventListener('click',async()=>{
  const room=state.rooms.find(r=>r.id===Number(b.dataset.deleteRoom));if(!room)return;
  const ok=confirm('Apakah Anda yakin akan menghapus room '+room.roomCode+' ('+room.title+') secara permanen? Penghapusan dapat dilakukan setelah room ditutup manual atau kedaluwarsa. Kode room tidak dapat digunakan kembali, daftar peserta room akan dilepas, dan riwayat sesi/hasil ujian tetap dipertahankan. Tindakan ini tidak dapat dibatalkan.');
  if(!ok)return;
  try{const d=await api('/api/admin/rooms/'+room.id,{method:'DELETE'});await loadAll();toast('Room dihapus. '+d.preservedSessions+' riwayat sesi tetap tersimpan.');}
  catch(e){toast(e.message);}
 }));
}
async function setRoomStatus(id,status){try{await api('/api/admin/rooms/'+id,{method:'PATCH',body:JSON.stringify({status})});await loadAll();toast(status==='open'?'Room dibuka.':'Room ditutup.');}catch(e){toast(e.message);}}
function renderParticipants(){
 const q=($('participantSearch').value||'').toLowerCase();
 const list=state.participants.filter(p=>(p.studentName+' '+p.studentCode+' '+JSON.stringify(p.identity||{})).toLowerCase().includes(q));
 $('participantEmpty').classList.toggle('hidden',list.length>0);
 $('participantTable').innerHTML=list.map(p=>{
  const id=p.identity||{},phone=id.phone||id.whatsapp||id.no_hp||id.telepon||'—',email=id.email||'';
  return '<tr><td><strong>'+esc(p.studentName)+'</strong><small>'+esc(email)+'</small></td><td>'+esc(id.nim||p.studentCode)+'</td><td>'+esc(phone)+'</td><td>'+p.roomCount+' room / '+p.sessionCount+' sesi</td><td><span class="state '+(p.active?'completed':'closed')+'">'+(p.active?'Aktif':'Nonaktif')+'</span></td><td><button class="row-action" data-toggle-participant="'+p.id+'">'+(p.active?'Nonaktifkan':'Aktifkan')+'</button> '+(!p.active?'<button class="row-action danger" data-delete-participant="'+p.id+'">Hapus permanen</button>':'')+'</td></tr>';
 }).join('');
 $('participantTable').querySelectorAll('[data-toggle-participant]').forEach(b=>b.addEventListener('click',async()=>{const p=state.participants.find(x=>x.id===Number(b.dataset.toggleParticipant));try{await api('/api/admin/participants/'+p.id,{method:'PATCH',body:JSON.stringify({active:!p.active})});await loadAll();}catch(e){toast(e.message);}}));
 $('participantTable').querySelectorAll('[data-delete-participant]').forEach(b=>b.addEventListener('click',async()=>{
  const p=state.participants.find(x=>x.id===Number(b.dataset.deleteParticipant));if(!p)return;
  const ok=confirm('Apakah Anda yakin akan menghapus data peserta ini? Jika iya, data peserta, riwayat sesi, jawaban, penanda soal, dan hasil ujian terkait juga akan ikut terhapus dari database dan tidak dapat dikembalikan.');
  if(!ok)return;
  try{const d=await api('/api/admin/participants/'+p.id,{method:'DELETE'});await loadAll();toast('Data peserta dan '+d.deletedSessions+' sesi terkait berhasil dihapus permanen.');}
  catch(e){toast(e.message);}
 }));
}
async function loadParticipants(){const d=await api('/api/admin/participants');state.participants=d.participants||[];renderParticipants();}
$('participantSearch').addEventListener('input',renderParticipants);

// Results and lecturer marking.
function renderResultRoomFilter(){ $('resultRoomFilter').innerHTML='<option value="">Semua room</option>'+state.rooms.map(r=>'<option value="'+r.id+'">'+esc(r.roomCode)+' · '+esc(r.title)+'</option>').join('');}
async function loadResults(){
 const qs=new URLSearchParams();if($('resultRoomFilter').value)qs.set('roomId',$('resultRoomFilter').value);if($('resultStatusFilter').value)qs.set('status',$('resultStatusFilter').value);
 const d=await api('/api/admin/results'+(qs.toString()?'?'+qs.toString():''));state.results=d.results||[];renderResults();
}
function getContact(r){
 const x=r.identity||{};return {phone:x.phone||x.whatsapp||x.no_hp||x.telepon||'',email:x.email||''};
}
function resultMessage(r){
 return 'Hasil ujian '+r.examTitle+'\nNama: '+r.studentName+'\nNIM: '+(r.identity?.nim||r.studentCode)+'\nRoom: '+(r.roomCode||'—')+'\nNilai akhir: '+(r.finalScore==null?'Menunggu penilaian':Number(r.finalScore).toFixed(2))+'\nCatatan: '+(r.feedback||'Tidak ada catatan.')+'\n\nExamGuard';
}
function normalizePhone(phone){let digits=String(phone||'').replace(/\D/g,'');if(digits.startsWith('0'))digits='62'+digits.slice(1);else if(digits.startsWith('8'))digits='62'+digits;return digits;}
function sendLinks(r){
 if(r.finalScore==null)return '';
 const c=getContact(r),msg=resultMessage(r),phone=normalizePhone(c.phone);
 const wa=phone?'<a class="row-action" target="_blank" rel="noopener" href="https://wa.me/'+encodeURIComponent(phone)+'?text='+encodeURIComponent(msg)+'">WhatsApp</a>':'';
 const mail=c.email?'<a class="row-action" href="mailto:'+encodeURIComponent(c.email)+'?subject='+encodeURIComponent('Hasil ujian '+r.examTitle)+'&body='+encodeURIComponent(msg)+'">Email</a>':'';
 return wa+mail;
}
function renderResults(){
 $('resultsEmpty').classList.toggle('hidden',state.results.length>0);
 $('resultsTable').innerHTML=state.results.map(r=>{
  const score=r.finalScore==null?'Menunggu dosen':Number(r.finalScore).toFixed(2);
  const autoPoints=r.objectiveMaxPoints?Number(r.objectiveEarnedPoints||0)+' / '+Number(r.objectiveMaxPoints)+' poin ('+Number(r.objectiveScore||0).toFixed(1)+'%)':'—';
  return '<tr><td><strong>'+esc(r.studentName)+'</strong><small>'+esc(r.identity?.nim||r.studentCode)+'</small></td><td><strong>'+esc(r.examTitle)+'</strong><small>'+esc(r.roomCode||'—')+'</small></td><td><span class="state '+esc(r.status)+'">'+esc(({completed:'Selesai',terminated:'Dihentikan',suspended:'Ditangguhkan',active:'Aktif'})[r.status]||r.status)+'</span></td><td>'+esc(autoPoints)+'</td><td><b>'+esc(score)+'</b></td><td><button class="row-action" data-review="'+esc(r.id)+'">Periksa / nilai</button> '+sendLinks(r)+'</td></tr>';
 }).join('');
 $('resultsTable').querySelectorAll('[data-review]').forEach(b=>b.addEventListener('click',()=>openReview(b.dataset.review)));
}
$('applyResultFilter').addEventListener('click',()=>loadResults().catch(e=>toast(e.message)));
$('resultRoomFilter').addEventListener('change',()=>loadResults().catch(e=>toast(e.message)));
$('resultStatusFilter').addEventListener('change',()=>loadResults().catch(e=>toast(e.message)));
$('closeReview').addEventListener('click',()=>$('reviewPanel').classList.add('hidden'));
async function openReview(id){
 try{
  const d=await api('/api/admin/results/'+encodeURIComponent(id)+'/details');state.review=d;
  $('reviewTitle').textContent=d.result.studentName+' · '+(d.result.identity?.nim||d.result.studentCode);
  $('reviewSummary').textContent=d.result.examTitle+' · Room '+(d.result.roomCode||'—')+' · Skor otomatis '+(d.result.objectiveMaxPoints?Number(d.result.objectiveEarnedPoints||0)+' / '+Number(d.result.objectiveMaxPoints)+' poin':'—');
  $('reviewFeedback').value=d.result.feedback||'';
  $('reviewQuestions').innerHTML=d.questions.map(q=>{
   const type=typeLabels[q.type]||q.type;
   const answer=q.answerDisplay||'Tidak dijawab';
   if(!q.needsManual){
    return '<article class="review-question"><h4>'+q.number+'. '+esc(q.text)+'</h4><div class="answer-preview '+(q.hasAnswer?(q.isCorrect?'correct':'wrong'):'')+'">Jawaban peserta: '+esc(answer)+'</div><div class="answer-preview" style="margin-top:7px">Kunci jawaban: '+esc(q.correctAnswer||'—')+' · '+(q.isCorrect?'Benar':'Belum benar')+' · '+q.points+' poin</div></article>';
   }
   const stored=(d.result.manualGrades||[]).find(g=>g.questionId===q.id)||{};
   return '<article class="review-question"><h4>'+q.number+'. '+esc(q.text)+'</h4><p class="muted small">'+esc(type)+' · Perlu dinilai dosen</p><div class="answer-preview">'+esc(answer)+'</div><div class="review-grade"><label>Skor diperoleh<input class="grade-score" data-qid="'+esc(q.id)+'" type="number" min="0" step="0.01" value="'+esc(stored.score??0)+'"></label><label>Skor maksimal<input class="grade-max" data-qid="'+esc(q.id)+'" type="number" min="0.01" step="0.01" value="'+esc(stored.maxPoints??q.maxPoints??10)+'"></label><label>Catatan soal<textarea class="grade-note" data-qid="'+esc(q.id)+'" rows="2" maxlength="800" placeholder="Komentar dosen…">'+esc(stored.feedback||'')+'</textarea></label></div></article>';
  }).join('');
  $('reviewPanel').dataset.sessionId=d.result.id;$('reviewPanel').classList.remove('hidden');$('reviewPanel').scrollIntoView({behavior:'smooth',block:'start'});
 }catch(e){toast(e.message);}
}
$('reviewPanel').addEventListener('submit',async e=>{
 e.preventDefault();if(!state.review)return;feedback('reviewStatus','');
 const manual=state.review.questions.filter(q=>q.needsManual);
 const questionGrades=manual.map(q=>({questionId:q.id,score:Number(document.querySelector('.grade-score[data-qid="'+q.id+'"]')?.value||0),maxPoints:Number(document.querySelector('.grade-max[data-qid="'+q.id+'"]')?.value||10),feedback:document.querySelector('.grade-note[data-qid="'+q.id+'"]')?.value||''}));
 const payload={feedback:$('reviewFeedback').value};
 if(manual.length)payload.questionGrades=questionGrades;
 else payload.score=Number(state.review.result.objectiveScore??0);
 $('saveReview').disabled=true;
 try{
  await api('/api/admin/results/'+encodeURIComponent($('reviewPanel').dataset.sessionId)+'/grade',{method:'POST',body:JSON.stringify(payload)});
  toast('Penilaian berhasil disimpan.');$('reviewPanel').classList.add('hidden');await loadAll();
 }catch(err){feedback('reviewStatus',err.message);}
 finally{$('saveReview').disabled=false;}
});
$('exportResults').addEventListener('click',async()=>{
 try{const response=await fetch(API+'/api/admin/results.csv',{headers:{Authorization:'Bearer '+state.token}});if(!response.ok)throw new Error('Ekspor gagal.');const blob=await response.blob(),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='examguard-hasil-ujian.csv';a.click();URL.revokeObjectURL(url);}
 catch(e){toast(e.message);}
});
initRoomForm();checkServer().then(restore);
})();