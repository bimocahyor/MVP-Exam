'use strict';

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const crypto = require('node:crypto');

function createApplication(db, env = {}) {
 const app = express();
 const TOKEN_TTL_MS = 8 * 60 * 60 * 1000;
 const MAX_VIOLATIONS = Math.max(1, Number(env.MAX_VIOLATIONS || 3));
 const PENALTY_MODE = env.PENALTY_MODE === 'deduct' ? 'deduct' : 'block';
 const PENALTY_POINTS = Math.max(0, Number(env.PENALTY_POINTS || 5));
 const BLOCK_MINUTES = Math.max(1, Number(env.BLOCK_MINUTES || 60));
 const HEARTBEAT_TIMEOUT_SECONDS = Math.max(30, Number(env.HEARTBEAT_TIMEOUT_SECONDS || 120));

const now = () => Date.now();
const cleanText = (v, max = 160) => String(v ?? '').trim().slice(0, max);
const safeJson = (v, fallback) => { try { return JSON.parse(v); } catch { return fallback; } };
const makeSlug = (s) => cleanText(s, 90).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `exam-${crypto.randomBytes(3).toString('hex')}`;
const hashPassword = (password, salt = crypto.randomBytes(16).toString('hex')) => `${salt}:${crypto.scryptSync(String(password), salt, 64).toString('hex')}`;
const verifyPassword = (password, stored) => {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const actual = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
};
const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');
const validUserPassword = (value) => String(value || '').length >= 8;

// Base schema (compatible with the initial ExamGuard MVP database).
db.exec(`
CREATE TABLE IF NOT EXISTS exams (
 id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
 access_code TEXT NOT NULL DEFAULT '', duration_minutes INTEGER NOT NULL DEFAULT 30,
 penalty_mode TEXT NOT NULL DEFAULT 'block', penalty_points INTEGER NOT NULL DEFAULT 5,
 max_violations INTEGER NOT NULL DEFAULT 3, block_minutes INTEGER NOT NULL DEFAULT 60,
 questions_json TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS participants (
 id INTEGER PRIMARY KEY AUTOINCREMENT, student_code TEXT NOT NULL UNIQUE, student_name TEXT NOT NULL,
 password_hash TEXT NOT NULL DEFAULT '', tags_json TEXT NOT NULL DEFAULT '[]', active INTEGER NOT NULL DEFAULT 1,
 blocked_until INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
 id TEXT PRIMARY KEY, exam_id INTEGER NOT NULL REFERENCES exams(id), participant_id INTEGER NOT NULL REFERENCES participants(id),
 status TEXT NOT NULL, started_at INTEGER NOT NULL, ends_at INTEGER NOT NULL, last_heartbeat INTEGER NOT NULL,
 violations INTEGER NOT NULL DEFAULT 0, points_deducted INTEGER NOT NULL DEFAULT 0, score INTEGER,
 completed_at INTEGER, block_until INTEGER NOT NULL DEFAULT 0, leave_recorded INTEGER NOT NULL DEFAULT 0, hidden_at INTEGER NOT NULL DEFAULT 0,
 room_id INTEGER REFERENCES rooms(id), questions_snapshot TEXT NOT NULL DEFAULT '',
 penalty_mode_snapshot TEXT, penalty_points_snapshot INTEGER, max_violations_snapshot INTEGER, block_minutes_snapshot INTEGER,
 manual_score REAL, feedback TEXT NOT NULL DEFAULT '', graded_at INTEGER, graded_by INTEGER
);
CREATE TABLE IF NOT EXISTS answers (
 session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, question_id TEXT NOT NULL,
 answer_index INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (session_id, question_id)
);
CREATE TABLE IF NOT EXISTS violations (
 id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
 type TEXT NOT NULL, detail TEXT, created_at INTEGER NOT NULL, strike_number INTEGER NOT NULL
);
`);
db.exec(`
CREATE TABLE IF NOT EXISTS admins (
 id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL,
 password_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS auth_tokens (
 token_hash TEXT PRIMARY KEY, role TEXT NOT NULL, principal_id INTEGER NOT NULL,
 expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS rooms (
 id INTEGER PRIMARY KEY AUTOINCREMENT, room_code TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
 exam_id INTEGER NOT NULL REFERENCES exams(id), starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL,
 duration_minutes INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'scheduled', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS room_participants (
 room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
 participant_id INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
 assigned_at INTEGER NOT NULL, PRIMARY KEY (room_id, participant_id)
);
CREATE INDEX IF NOT EXISTS idx_sessions_room ON sessions(room_id);
CREATE INDEX IF NOT EXISTS idx_sessions_participant ON sessions(participant_id);
CREATE INDEX IF NOT EXISTS idx_rooms_exam ON rooms(exam_id);
`);

// Additive migrations for guest registration and mixed question types.
function ensureColumn(table, column, definition) {
 const exists = db.prepare(`PRAGMA table_info(${table})`).all().some(row => row.name === column);
 if (!exists) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}
ensureColumn('rooms','form_fields_json',"TEXT NOT NULL DEFAULT '[]'");
ensureColumn('rooms','description',"TEXT NOT NULL DEFAULT ''");
ensureColumn('rooms','close_reason',"TEXT NOT NULL DEFAULT ''");
ensureColumn('exams','deleted_at','INTEGER');
ensureColumn('sessions','room_code_snapshot',"TEXT NOT NULL DEFAULT ''");
ensureColumn('sessions','room_title_snapshot',"TEXT NOT NULL DEFAULT ''");
ensureColumn('participants','identity_json',"TEXT NOT NULL DEFAULT '{}'");
ensureColumn('answers','answer_text','TEXT');
ensureColumn('sessions','manual_grades_json',"TEXT NOT NULL DEFAULT '[]'");
ensureColumn('sessions','identity_snapshot',"TEXT NOT NULL DEFAULT ''");
ensureColumn('exams','randomize_questions','INTEGER NOT NULL DEFAULT 0');
ensureColumn('sessions','question_order_json',"TEXT NOT NULL DEFAULT '[]'");
db.prepare("UPDATE rooms SET close_reason=CASE WHEN ends_at<=? THEN 'expired' ELSE 'manual' END WHERE status='closed' AND close_reason=''").run(now());
db.exec(`CREATE TABLE IF NOT EXISTS question_flags (
 session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
 question_id TEXT NOT NULL, marked INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL,
 PRIMARY KEY(session_id,question_id)
);`);

// Initial sample exam is retained for administrators to edit; correct answers are never sent to participants.
const seedQuestions = [
 { id: 'q1', type: 'mcq', text: 'Dalam sosiologi, sosialisasi merupakan proses yang membantu individu untuk…', options: ['Menghindari seluruh hubungan sosial', 'Mempelajari nilai, norma, dan pola perilaku masyarakat', 'Menghapus perbedaan antarkelompok', 'Membentuk hukum negara secara langsung'], correctIndex: 1, points: 20 },
 { id: 'q2', type: 'mcq', text: 'Konsep fakta sosial yang memiliki daya memaksa terhadap individu dikembangkan oleh…', options: ['Max Weber', 'Karl Marx', 'Émile Durkheim', 'George Herbert Mead'], correctIndex: 2, points: 20 },
 { id: 'q3', type: 'mcq', text: 'Contoh interaksi sosial asosiatif adalah…', options: ['Konflik antarkelompok', 'Persaingan antarpedagang', 'Kerja sama warga membersihkan lingkungan', 'Pertentangan antarindividu'], correctIndex: 2, points: 20 },
 { id: 'q4', type: 'mcq', text: 'Status sosial yang diperoleh seseorang melalui usaha dan pencapaian disebut…', options: ['Ascribed status', 'Achieved status', 'Assigned status', 'Status bawaan'], correctIndex: 1, points: 20 },
 { id: 'q5', type: 'mcq', text: 'Penelitian yang mengutamakan pemahaman makna dari sudut pandang informan umumnya menggunakan pendekatan…', options: ['Kualitatif', 'Eksperimental murni', 'Sensus administratif', 'Uji laboratorium'], correctIndex: 0, points: 20 }
];
let sampleExam = db.prepare('SELECT id FROM exams WHERE slug = ?').get('ujian-sosiologi-demo');
if (!sampleExam) {
 const result = db.prepare(`INSERT INTO exams (slug,title,access_code,duration_minutes,penalty_mode,penalty_points,max_violations,block_minutes,questions_json,created_at)
 VALUES (?,?,?,?,?,?,?,?,?,?)`).run('ujian-sosiologi-demo','Ujian Pengetahuan Umum Sosiologi','DEMO',30,PENALTY_MODE,PENALTY_POINTS,MAX_VIOLATIONS,BLOCK_MINUTES,JSON.stringify(seedQuestions),now());
 sampleExam = { id: result.lastInsertRowid };
}

// Seed one administrator only when deployment variables are present.
const adminUsername = cleanText(env.ADMIN_USERNAME || 'admin', 60).toLowerCase();
const adminPassword = String(env.ADMIN_PASSWORD || '');
if (adminPassword.length >= 10) {
 const existingAdmin = db.prepare('SELECT id FROM admins WHERE username = ?').get(adminUsername);
 if (!existingAdmin) db.prepare('INSERT INTO admins (username,display_name,password_hash,active,created_at) VALUES (?,?,?,1,?)')
   .run(adminUsername, cleanText(env.ADMIN_DISPLAY_NAME || 'Administrator', 90), hashPassword(adminPassword), now());
} else {
 console.warn('ADMIN_PASSWORD belum diatur atau kurang dari 10 karakter; akun admin belum dibuat. Atur melalui environment hosting.');
}

const origins = String(env.FRONTEND_ORIGIN || 'http://127.0.0.1:5500,http://localhost:5500,https://bimocahyor.github.io')
 .split(',').map(s => s.trim()).filter(Boolean);
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({
 origin(origin, cb) {
  const isExamGuardWorker = /^https:\/\/examguard-platform\.[a-z0-9-]+\.workers\.dev$/i.test(String(origin || ''));
  if (!origin || origins.includes('*') || origins.includes(origin) || isExamGuardWorker) return cb(null, true);
  return cb(new Error('Origin tidak diizinkan oleh konfigurasi CORS.'));
 },
 methods: ['GET','POST','PUT','PATCH','DELETE','OPTIONS'],
 allowedHeaders: ['Content-Type','Authorization']
}));
app.use(express.json({ limit: '1mb' }));
app.use('/api/', rateLimit({ windowMs: 60_000, limit: 180, standardHeaders: 'draft-7', legacyHeaders: false }));

function getExamById(id) { return db.prepare('SELECT * FROM exams WHERE id = ?').get(id); }
function getExamBySlug(slug) { return db.prepare('SELECT * FROM exams WHERE slug = ?').get(slug); }
function getSession(id) {
 return db.prepare(`SELECT s.*, p.student_code,p.student_name,COALESCE(NULLIF(s.identity_snapshot,''),p.identity_json) AS identity_json,p.blocked_until AS participant_blocked_until,
 e.slug AS exam_slug,e.title AS exam_title,e.duration_minutes,
 COALESCE(NULLIF(s.room_code_snapshot,''),r.room_code) AS room_code,
 COALESCE(NULLIF(s.room_title_snapshot,''),r.title) AS room_title,
 COALESCE(NULLIF(s.questions_snapshot,''),e.questions_json) AS questions_json,
 COALESCE(s.penalty_mode_snapshot,e.penalty_mode) AS penalty_mode,
 COALESCE(s.penalty_points_snapshot,e.penalty_points) AS penalty_points,
 COALESCE(s.max_violations_snapshot,e.max_violations) AS max_violations,
 COALESCE(s.block_minutes_snapshot,e.block_minutes) AS block_minutes
 FROM sessions s JOIN participants p ON p.id=s.participant_id JOIN exams e ON e.id=s.exam_id LEFT JOIN rooms r ON r.id=s.room_id WHERE s.id=?`).get(id);
}
function sessionView(row) {
 const identity=safeJson(row.identity_json,'{}');
 return { id:row.id,studentName:identity.name||identity.nama||row.student_name,studentCode:identity.nim||identity.studentCode||row.student_code,status:row.status,violations:row.violations,
 points:Math.max(0,100-row.points_deducted),penaltyMode:row.penalty_mode,penaltyPoints:row.penalty_points,
 maxViolations:row.max_violations,blockMinutes:row.block_minutes,startedAt:row.started_at,endsAt:row.ends_at,
 blockedUntil:row.block_until||row.participant_blocked_until||0,roomCode:row.room_code||null,roomTitle:row.room_title||null };
}
function sendQuestions(questions) { return (questions||[]).map(q => ({id:q.id,type:q.type||'mcq_auto',text:q.text,options:q.options||[],points:Number(q.points||0),maxPoints:Number(q.maxPoints||q.points||0),maxLength:q.type==='essay_long'?10000:3000})); }
function shuffledQuestionOrder(questions,enabled){const ids=(questions||[]).map(q=>q.id);if(!enabled)return ids;for(let i=ids.length-1;i>0;i--){const j=crypto.randomInt(i+1);[ids[i],ids[j]]=[ids[j],ids[i]];}return ids;}
function orderQuestions(questions,order){const byId=new Map((questions||[]).map(q=>[q.id,q]));const ordered=(order||[]).map(id=>byId.get(id)).filter(Boolean);for(const q of questions||[])if(!ordered.some(x=>x.id===q.id))ordered.push(q);return ordered;}
function objectivePoints(row) {
 const qs=safeJson(row.questions_json,[]).filter(q => ['mcq_auto','mcq'].includes(q.type||'mcq') && Number.isInteger(Number(q.correctIndex)) && Number(q.points)>0);
 const rows=db.prepare('SELECT question_id,answer_index FROM answers WHERE session_id=?').all(row.id);
 const amap=new Map(rows.map(a=>[a.question_id,a.answer_index])); let total=0,earned=0;
 for (const q of qs) { const pts=Number(q.points); total+=pts; if (amap.get(q.id)===Number(q.correctIndex)) earned+=pts; }
 return {total,earned};
}
function objectiveScore(row) {
 const {total,earned}=objectivePoints(row);
 if (!total) return null;
 const raw=Math.round(earned/total*100); return Math.max(0,raw-Number(row.points_deducted||0));
}
function getResultRow(sessionId) {
 const row=getSession(sessionId); if (!row) return null;
 const obj=row.score===null?objectiveScore(row):row.score,auto=objectivePoints(row),identity=safeJson(row.identity_json,'{}');
 return { id:row.id,examId:row.exam_id,examTitle:row.exam_title,roomId:row.room_id,roomCode:row.room_code,roomTitle:row.room_title,
 studentId:row.participant_id,studentName:identity.name||identity.nama||row.student_name,studentCode:identity.nim||identity.studentCode||row.student_code,identity,status:row.status,
 startedAt:row.started_at,completedAt:row.completed_at,violations:row.violations,pointsDeducted:row.points_deducted,
 objectiveScore:obj,objectiveEarnedPoints:auto.earned,objectiveMaxPoints:auto.total,manualScore:row.manual_score,finalScore:row.manual_score===null?obj:row.manual_score,
 manualGrades:safeJson(row.manual_grades_json,[]),feedback:row.feedback||'',gradedAt:row.graded_at||null,blockUntil:row.block_until||0 };
}
function issueToken(role, id) {
 const token=crypto.randomBytes(36).toString('base64url');
 db.prepare('INSERT INTO auth_tokens (token_hash,role,principal_id,expires_at,created_at) VALUES (?,?,?,?,?)').run(hashToken(token),role,id,now()+TOKEN_TTL_MS,now());
 return token;
}
function authRequired(roles=[]) {
 return (req,res,next) => {
  const raw=String(req.get('Authorization')||'').replace(/^Bearer\s+/i,'').trim();
  if (!raw) return res.status(401).json({error:'Silakan masuk terlebih dahulu.'});
  const auth=db.prepare('SELECT * FROM auth_tokens WHERE token_hash=? AND expires_at>?').get(hashToken(raw),now());
  if (!auth || (roles.length&&!roles.includes(auth.role))) return res.status(401).json({error:'Sesi login tidak valid atau tidak memiliki akses.'});
  req.auth={role:auth.role,principalId:auth.principal_id,tokenHash:auth.token_hash};
  if (auth.role==='participant') {
   const p=db.prepare('SELECT * FROM participants WHERE id=? AND active=1').get(auth.principal_id);
   if (!p) return res.status(403).json({error:'Akun peserta tidak aktif.'}); req.participant=p;
  } else {
   const a=db.prepare('SELECT * FROM admins WHERE id=? AND active=1').get(auth.principal_id);
   if (!a) return res.status(403).json({error:'Akun admin tidak aktif.'}); req.admin=a;
  }
  next();
 };
}
const adminOnly=authRequired(['admin']);
const participantOnly=authRequired(['participant']);
function sessionOwner(req,res,next) {
 const row=getSession(req.params.id);
 if (!row) return res.status(404).json({error:'Sesi ujian tidak ditemukan.'});
 if (req.auth.role!=='participant'||row.participant_id!==req.auth.principalId) return res.status(403).json({error:'Sesi ini bukan milik akun peserta.'});
 req.examSession=row; next();
}

app.get('/api/health',(_req,res)=>res.json({ok:true,service:'ExamGuard API',timestamp:now()}));
app.post('/api/auth/login',(req,res)=>{
 const role=cleanText(req.body.role,20),username=cleanText(req.body.username,80),password=String(req.body.password||'');
 if(role!=='admin')return res.status(403).json({error:'Peserta tidak menggunakan akun. Masuk menggunakan kode room dan identitas.'});
 if(!username||!password)return res.status(400).json({error:'Username dan kata sandi admin wajib diisi.'});
 const account=db.prepare('SELECT * FROM admins WHERE username=? AND active=1').get(username.toLowerCase());
 if(!account||!verifyPassword(password,account.password_hash))return res.status(401).json({error:'Username atau kata sandi admin tidak sesuai.'});
 const token=issueToken('admin',account.id);
 return res.json({token,role:'admin',user:{id:account.id,name:account.display_name,username:account.username},expiresAt:now()+TOKEN_TTL_MS});
});
app.get('/api/auth/me',authRequired(),(req,res)=>res.json({role:req.auth.role,user:req.auth.role==='admin'?{id:req.admin.id,name:req.admin.display_name,username:req.admin.username}:{id:req.participant.id,name:req.participant.student_name,studentCode:req.participant.student_code}}));
app.post('/api/auth/logout',authRequired(),(req,res)=>{db.prepare('DELETE FROM auth_tokens WHERE token_hash=?').run(req.auth.tokenHash);res.json({loggedOut:true});});
app.post('/api/admin/account/password',adminOnly,(req,res)=>{const current=String(req.body.currentPassword||''),next=String(req.body.newPassword||'');if(!verifyPassword(current,req.admin.password_hash))return res.status(403).json({error:'Kata sandi saat ini tidak sesuai.'});if(next.length<10)return res.status(400).json({error:'Kata sandi admin baru minimal 10 karakter.'});db.prepare('UPDATE admins SET password_hash=? WHERE id=?').run(hashPassword(next),req.admin.id);db.prepare("DELETE FROM auth_tokens WHERE role='admin' AND principal_id=? AND token_hash<>?").run(req.admin.id,req.auth.tokenHash);res.json({updated:true});});

// Public participant access: room code + dynamic identity form. Participants never create/login to accounts.
const defaultIdentityFields = [
 {key:'name',label:'Nama lengkap',type:'text',required:true},
 {key:'nim',label:'NIM',type:'text',required:true},
 {key:'phone',label:'Nomor WhatsApp',type:'tel',required:true},
 {key:'email',label:'Alamat email',type:'email',required:true}
];
function closeExpiredRooms(){
 const result=db.prepare("UPDATE rooms SET status='closed',close_reason='expired' WHERE status!='closed' AND ends_at<=?").run(now());
 return Number(result.changes||0);
}
function roomByCode(code) {
 closeExpiredRooms();
 return db.prepare(`SELECT r.*,e.title AS exam_title,e.deleted_at AS exam_deleted_at,e.questions_json,e.penalty_mode,e.penalty_points,e.max_violations,e.block_minutes,e.randomize_questions
 FROM rooms r JOIN exams e ON e.id=r.exam_id WHERE r.room_code=?`).get(cleanText(code,40).toUpperCase());
}
function validRoomTime(room) {
 if(room.exam_deleted_at)return 'Paket ujian ini sudah diarsipkan dan room tidak lagi menerima peserta.';
 if(room.ends_at<=now()||room.close_reason==='expired')return 'Masa berlaku room telah berakhir. Room ditutup otomatis dan kode ini tidak dapat digunakan kembali.';
 if(room.status==='closed')return 'Room sedang ditutup oleh admin. Hubungi dosen/pengelola untuk informasi lebih lanjut.';
 if(now()<room.starts_at)return 'Room ujian belum memasuki waktu mulai.';
 if(room.status!=='open')return 'Room ujian belum dibuka oleh admin.';
 return '';
}
app.get('/api/public/rooms/:roomCode',(req,res)=>{
 const room=roomByCode(req.params.roomCode);
 if(!room)return res.status(404).json({error:'Kode room tidak ditemukan.'});
 const storedFields=safeJson(room.form_fields_json,defaultIdentityFields),fields=storedFields.length?storedFields:defaultIdentityFields;
 res.json({room:{roomCode:room.room_code,title:room.title,description:room.description||'',examTitle:room.exam_title,status:room.status,startsAt:room.starts_at,endsAt:room.ends_at,durationMinutes:room.duration_minutes,questionCount:safeJson(room.questions_json,[]).length,maxViolations:room.max_violations,penaltyMode:room.penalty_mode,penaltyPoints:room.penalty_points,blockMinutes:room.block_minutes,randomizeQuestions:Boolean(room.randomize_questions)},formFields:fields,accessMessage:validRoomTime(room)});
});
app.post('/api/public/rooms/:roomCode/register',(req,res)=>{
 try {
  const room=roomByCode(req.params.roomCode);
  if(!room)return res.status(404).json({error:'Kode room tidak ditemukan.'});
  const gate=validRoomTime(room); if(gate)return res.status(403).json({error:gate});
  const savedFields=safeJson(room.form_fields_json,defaultIdentityFields),fields=savedFields.length?savedFields:defaultIdentityFields,input=req.body.identity&&typeof req.body.identity==='object'?req.body.identity:{},identity={};
  for(const field of fields){
   const value=cleanText(input[field.key],field.type==='textarea'?3000:500);
   if(field.required&&!value)throw new Error(`${field.label} wajib diisi.`);
   if(field.type==='email'&&value&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))throw new Error(`Format ${field.label} tidak valid.`);
   identity[field.key]=value;
  }
  const name=cleanText(identity.name||identity.nama||identity.studentName,100);
  if(!name)throw new Error('Kolom nama wajib tersedia dan diisi.');
  const nim=cleanText(identity.nim||identity.studentCode||identity.nrp,40).toUpperCase();
  const code=nim||`GUEST-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
  let participant=db.prepare('SELECT * FROM participants WHERE student_code=?').get(code);
  if(participant&&!participant.active)return res.status(403).json({error:'Akses peserta ini dinonaktifkan oleh admin.'});
  if(participant&&participant.blocked_until>now())return res.status(423).json({error:'Akses peserta sedang ditangguhkan.'});
  if(participant){
   const previous=db.prepare('SELECT * FROM sessions WHERE room_id=? AND participant_id=? ORDER BY started_at DESC LIMIT 1').get(room.id,participant.id);
   if(previous&&['completed','terminated','suspended'].includes(previous.status))return res.status(409).json({error:'Identitas ini sudah digunakan untuk menyelesaikan ujian pada room tersebut.'});
   db.prepare('UPDATE participants SET student_name=?,identity_json=?,updated_at=? WHERE id=?').run(name,JSON.stringify(identity),now(),participant.id);
  } else {
   const result=db.prepare('INSERT INTO participants(student_code,student_name,password_hash,tags_json,active,blocked_until,created_at,updated_at,identity_json) VALUES(?,?,\'\',\'[]\',1,0,?,?,?)').run(code,name,now(),now(),JSON.stringify(identity));
   participant=db.prepare('SELECT * FROM participants WHERE id=?').get(result.lastInsertRowid);
  }
  db.prepare('INSERT OR IGNORE INTO room_participants(room_id,participant_id,assigned_at) VALUES(?,?,?)').run(room.id,participant.id,now());
  const token=issueToken('participant',participant.id);
  return res.status(201).json({token,role:'participant',user:{id:participant.id,name,studentCode:nim||code,identity},roomCode:room.room_code});
 } catch(error){return res.status(400).json({error:error.message||'Identitas peserta tidak dapat disimpan.'});}
});

// Participant-facing endpoints.
app.get('/api/student/rooms',participantOnly,(req,res)=>{
 const rows=db.prepare(`SELECT r.id,r.room_code AS roomCode,r.title,e.title AS examTitle,r.starts_at AS startsAt,r.ends_at AS endsAt,
 r.duration_minutes AS durationMinutes,r.status,
 (SELECT s.status FROM sessions s WHERE s.room_id=r.id AND s.participant_id=? ORDER BY s.started_at DESC LIMIT 1) AS myStatus,
 (SELECT s.id FROM sessions s WHERE s.room_id=r.id AND s.participant_id=? ORDER BY s.started_at DESC LIMIT 1) AS sessionId
 FROM rooms r JOIN exams e ON e.id=r.exam_id JOIN room_participants rp ON rp.room_id=r.id WHERE rp.participant_id=? ORDER BY r.starts_at DESC`).all(req.participant.id,req.participant.id,req.participant.id);
 res.json({rooms:rows});
});
app.get('/api/student/results',participantOnly,(req,res)=>{
 const sessions=db.prepare('SELECT id FROM sessions WHERE participant_id=? ORDER BY started_at DESC').all(req.participant.id);
 res.json({results:sessions.map(s=>getResultRow(s.id))});
});
app.post('/api/rooms/:roomCode/start',participantOnly,(req,res)=>{
 closeExpiredRooms();
 if(req.body.acknowledged!==true)return res.status(400).json({error:'Anda harus membaca dan menyetujui peraturan ujian sebelum mulai.'});
 const room=db.prepare(`SELECT r.*,e.title AS exam_title,e.deleted_at AS exam_deleted_at,e.questions_json,e.penalty_mode,e.penalty_points,e.max_violations,e.block_minutes,e.randomize_questions
 FROM rooms r JOIN exams e ON e.id=r.exam_id JOIN room_participants rp ON rp.room_id=r.id
 WHERE r.room_code=? AND rp.participant_id=?`).get(cleanText(req.params.roomCode,40).toUpperCase(),req.participant.id);
 if (!room) return res.status(404).json({error:'Room tidak ditemukan atau akun Anda belum dimasukkan ke daftar peserta.'});
 if (room.exam_deleted_at) return res.status(403).json({error:'Paket ujian telah diarsipkan dan room tidak dapat digunakan.'});
 if (room.status!=='open') return res.status(403).json({error:'Room ujian belum dibuka oleh admin.'});
 if (now()<room.starts_at) return res.status(403).json({error:`Ujian baru dapat dimulai pada ${new Date(room.starts_at).toLocaleString('id-ID')}.`});
 if (now()>room.ends_at) return res.status(403).json({error:'Waktu akses room ujian telah berakhir.'});
 if (req.participant.blocked_until>now()) return res.status(423).json({error:`Akun ditangguhkan sampai ${new Date(req.participant.blocked_until).toLocaleString('id-ID')}.`});
 const previous=db.prepare('SELECT * FROM sessions WHERE room_id=? AND participant_id=? ORDER BY started_at DESC LIMIT 1').get(room.id,req.participant.id);
 if (previous) {
  if (previous.status==='active') {
   if (now()-previous.last_heartbeat>HEARTBEAT_TIMEOUT_SECONDS*1000) {
    applyViolation(previous.id,'heartbeat_timeout','Tidak ada heartbeat dalam batas waktu. Dapat disebabkan koneksi terputus atau browser ditutup.');
   }
  }
  const refreshed=getSession(previous.id);
  if (refreshed.status==='active') {
   db.prepare('UPDATE sessions SET last_heartbeat=?,leave_recorded=0,hidden_at=0 WHERE id=?').run(now(),previous.id);
   const saved=db.prepare('SELECT question_id,answer_index,answer_text FROM answers WHERE session_id=?').all(previous.id);
   const order=safeJson(refreshed.question_order_json,[]),ordered=orderQuestions(safeJson(refreshed.questions_json,[]),order);
   const flags=db.prepare('SELECT question_id FROM question_flags WHERE session_id=? AND marked=1').all(previous.id).map(x=>x.question_id);
   return res.json({session:sessionView(getSession(previous.id)),exam:{id:room.exam_id,title:room.exam_title,durationMinutes:room.duration_minutes,questions:sendQuestions(ordered),randomized:Boolean(room.randomize_questions)},answers:Object.fromEntries(saved.map(a=>[a.question_id,a.answer_index===-1?(a.answer_text||''):a.answer_index])),flags,resumed:true});
  }
  if (['completed','terminated','suspended'].includes(refreshed.status)) return res.status(409).json({error:'Anda sudah memulai atau menyelesaikan ujian pada room ini. Hubungi admin untuk pembukaan ulang.'});
 }
 const startedAt=now(); const endsAt=Math.min(startedAt+room.duration_minutes*60*1000,room.ends_at);
 const id=crypto.randomUUID(),baseQuestions=safeJson(room.questions_json,[]),questionOrder=shuffledQuestionOrder(baseQuestions,Boolean(room.randomize_questions));
 db.prepare(`INSERT INTO sessions (id,exam_id,participant_id,room_id,status,started_at,ends_at,last_heartbeat,violations,points_deducted,questions_snapshot,penalty_mode_snapshot,penalty_points_snapshot,max_violations_snapshot,block_minutes_snapshot,identity_snapshot,question_order_json)
 VALUES (?,?,?,?, 'active',?,?,?,?,0,?,?,?,?,?,?,?)`).run(id,room.exam_id,req.participant.id,room.id,startedAt,endsAt,startedAt,0,room.questions_json,room.penalty_mode,room.penalty_points,room.max_violations,room.block_minutes,req.participant.identity_json||'{}',JSON.stringify(questionOrder));
 const row=getSession(id),ordered=orderQuestions(baseQuestions,questionOrder);
 res.status(201).json({session:sessionView(row),exam:{id:room.exam_id,title:room.exam_title,durationMinutes:room.duration_minutes,questions:sendQuestions(ordered),randomized:Boolean(room.randomize_questions)},answers:{},flags:[]});
});
app.get('/api/exams/:slug',(req,res)=>{
 const row=getExamBySlug(cleanText(req.params.slug,100)); if(!row)return res.status(404).json({error:'Ujian tidak ditemukan.'});
 res.json({exam:{slug:row.slug,title:row.title,durationMinutes:row.duration_minutes,questions:sendQuestions(safeJson(row.questions_json,[]))}});
});
app.post('/api/sessions/:id/heartbeat',participantOnly,sessionOwner,(req,res)=>{
 const row=req.examSession;
 if(row.status==='active') { db.prepare('UPDATE sessions SET last_heartbeat=?,hidden_at=?,leave_recorded=? WHERE id=?').run(now(),req.body.visible===true?0:row.hidden_at,req.body.visible===true?0:row.leave_recorded,row.id); }
 res.json({session:sessionView(getSession(row.id))});
});
app.post('/api/sessions/:id/flags',participantOnly,sessionOwner,(req,res)=>{
 const row=req.examSession;if(row.status!=='active')return res.status(409).json({error:'Sesi ujian tidak lagi aktif.'});
 const questionId=cleanText(req.body.questionId,80),marked=req.body.marked===true;
 const questions=safeJson(row.questions_json,[]);
 if(!questions.some(q=>q.id===questionId))return res.status(400).json({error:'Soal tidak ditemukan pada sesi ini.'});
 db.prepare(`INSERT INTO question_flags(session_id,question_id,marked,updated_at) VALUES(?,?,?,?)
 ON CONFLICT(session_id,question_id) DO UPDATE SET marked=excluded.marked,updated_at=excluded.updated_at`).run(row.id,questionId,marked?1:0,now());
 res.json({saved:true,marked});
});
app.post('/api/sessions/:id/answers',participantOnly,sessionOwner,(req,res)=>{
 const row=req.examSession; if(row.status!=='active')return res.status(409).json({error:'Sesi ujian tidak lagi aktif.'});
 if(row.ends_at<=now()){const result=completeSession(row.id);return res.status(409).json({error:'Waktu ujian telah habis.',result});}
 const questionId=cleanText(req.body.questionId,80),questions=safeJson(row.questions_json,[]),q=questions.find(x=>x.id===questionId);
 if(!q)return res.status(400).json({error:'Soal tidak valid.'});
 const type=q.type||'mcq_auto',stamp=now();
 if(type==='essay_short'||type==='essay_long'){
  const answerText=cleanText(req.body.answerText,type==='essay_short'?3000:10000);
  db.prepare(`INSERT INTO answers(session_id,question_id,answer_index,answer_text,updated_at) VALUES(?,?, -1,?,?)
  ON CONFLICT(session_id,question_id) DO UPDATE SET answer_index=-1,answer_text=excluded.answer_text,updated_at=excluded.updated_at`).run(row.id,questionId,answerText,stamp);
 } else {
  const answerIndex=Number(req.body.answer);
  if(!Number.isInteger(answerIndex)||answerIndex<0||answerIndex>=(q.options||[]).length)return res.status(400).json({error:'Jawaban pilihan ganda tidak valid.'});
  db.prepare(`INSERT INTO answers(session_id,question_id,answer_index,answer_text,updated_at) VALUES(?,?,?,NULL,?)
  ON CONFLICT(session_id,question_id) DO UPDATE SET answer_index=excluded.answer_index,answer_text=NULL,updated_at=excluded.updated_at`).run(row.id,questionId,answerIndex,stamp);
 }
 db.prepare('UPDATE sessions SET last_heartbeat=? WHERE id=?').run(stamp,row.id); res.json({saved:true});
});
function applyViolation(sessionId,type,detail){
 const row=getSession(sessionId);if(!row)throw new Error('Sesi tidak ditemukan.');if(row.status!=='active')return {session:sessionView(row),sanctionApplied:false};
 const strike=row.violations+1, final=strike>=row.max_violations, deduction=row.penalty_mode==='deduct'?row.penalty_points:0;
 let status='active',blockUntil=0; if(final&&row.penalty_mode==='block'){status='suspended';blockUntil=now()+row.block_minutes*60000;} else if(final){status='terminated';}
 const stamp=now(); db.transaction(()=>{
  db.prepare('UPDATE sessions SET violations=?,points_deducted=points_deducted+?,status=?,block_until=?,completed_at=?,last_heartbeat=?,hidden_at=? WHERE id=?')
   .run(strike,deduction,status,blockUntil,status==='active'?null:stamp,stamp,type==='visibility_hidden'?stamp:row.hidden_at,sessionId);
  db.prepare('INSERT INTO violations(session_id,type,detail,created_at,strike_number) VALUES(?,?,?,?,?)').run(sessionId,cleanText(type,60)||'unknown',cleanText(detail,500),stamp,strike);
  if(status==='suspended')db.prepare('UPDATE participants SET blocked_until=?,updated_at=? WHERE id=?').run(blockUntil,stamp,row.participant_id);
  if(status==='terminated')db.prepare('UPDATE sessions SET score=? WHERE id=?').run(objectiveScore(getSession(sessionId)),sessionId);
 })();
 return {session:sessionView(getSession(sessionId)),sanctionApplied:status!=='active'};
}
function completeSession(id){let row=getSession(id);if(!row)throw new Error('Sesi tidak ditemukan.');if(['completed','terminated'].includes(row.status)){const p=objectivePoints(row);return {score:row.score,objectiveEarnedPoints:p.earned,objectiveMaxPoints:p.total,status:row.status,violations:row.violations};}if(row.status==='suspended')return {score:null,objectiveEarnedPoints:0,objectiveMaxPoints:0,status:row.status,violations:row.violations};const score=objectiveScore(row),p=objectivePoints(row);db.prepare('UPDATE sessions SET status=?,score=?,completed_at=? WHERE id=?').run('completed',score,now(),id);return {score,objectiveEarnedPoints:p.earned,objectiveMaxPoints:p.total,status:'completed',violations:row.violations};}
app.post('/api/sessions/:id/violations',participantOnly,sessionOwner,(req,res)=>{try{const r=applyViolation(req.params.id,req.body.type,req.body.detail);res.json(r);}catch(e){res.status(400).json({error:e.message});}});
app.post('/api/sessions/:id/leave',participantOnly,sessionOwner,(req,res)=>{try{const row=req.examSession;if(row.status!=='active'||row.leave_recorded)return res.status(204).end();db.prepare('UPDATE sessions SET leave_recorded=1 WHERE id=?').run(row.id);applyViolation(row.id,req.body.type||'page_exit',req.body.detail||'Peserta meninggalkan halaman ujian.');res.status(204).end();}catch(e){res.status(400).end();}});
app.post('/api/sessions/:id/finish',participantOnly,sessionOwner,(req,res)=>{try{res.json({result:completeSession(req.params.id)});}catch(e){res.status(400).json({error:e.message});}});

// ADMIN: overview, exam bank, roster, rooms, grading, exports.
app.get('/api/admin/overview',adminOnly,(_req,res)=>{
 closeExpiredRooms();
 const count=(sql)=>db.prepare(sql).get().n;
 res.json({participants:count('SELECT COUNT(*) n FROM participants'),activeParticipants:count('SELECT COUNT(*) n FROM participants WHERE active=1'),exams:count('SELECT COUNT(*) n FROM exams'),rooms:count("SELECT COUNT(*) n FROM rooms WHERE status!='closed'"),sessions:count('SELECT COUNT(*) n FROM sessions'),pendingGrading:count("SELECT COUNT(*) n FROM sessions WHERE status IN ('completed','terminated') AND manual_score IS NULL")});
});
app.get('/api/admin/exams',adminOnly,(_req,res)=>{
 const rows=db.prepare('SELECT * FROM exams WHERE deleted_at IS NULL ORDER BY created_at DESC').all();res.json({exams:rows.map(x=>({id:x.id,slug:x.slug,title:x.title,durationMinutes:x.duration_minutes,penaltyMode:x.penalty_mode,penaltyPoints:x.penalty_points,maxViolations:x.max_violations,blockMinutes:x.block_minutes,randomizeQuestions:Boolean(x.randomize_questions),questions:safeJson(x.questions_json,[]),createdAt:x.created_at}))});
});
function validateQuestions(items){
 if(!Array.isArray(items)||items.length<1||items.length>200)throw new Error('Ujian harus memiliki 1 sampai 200 soal.');
 return items.map((q,i)=>{
  const text=cleanText(q.text,3000),typeRaw=cleanText(q.type||'mcq_auto',30),type=typeRaw==='mcq'?'mcq_auto':typeRaw;
  const id=cleanText(q.id,80)||`q-${crypto.randomUUID()}`;
  if(!text)throw new Error(`Pertanyaan nomor ${i+1} belum diisi.`);
  if(!['mcq_auto','mcq_manual','essay_short','essay_long'].includes(type))throw new Error(`Tipe soal nomor ${i+1} tidak dikenal.`);
  if(type==='mcq_auto'||type==='mcq_manual'){
   const options=Array.isArray(q.options)?q.options.map(x=>cleanText(x,600)).filter(Boolean):[];
   if(options.length<2||options.length>8)throw new Error(`Soal pilihan ganda nomor ${i+1} harus memiliki 2 sampai 8 opsi.`);
   if(type==='mcq_auto'){
    const correctIndex=Number(q.correctIndex),points=Number(q.points);
    if(q.correctIndex===null||q.correctIndex===undefined||q.correctIndex===''||!Number.isInteger(correctIndex)||correctIndex<0||correctIndex>=options.length)throw new Error(`Pilih kunci jawaban untuk soal nomor ${i+1}.`);
    if(!Number.isFinite(points)||points<=0||points>1000)throw new Error(`Poin soal nomor ${i+1} harus lebih dari 0 dan maksimal 1000.`);
    return {id,type,text,options,correctIndex,points};
   }
   const maxPoints=Number(q.maxPoints||q.points||10);
   if(!Number.isFinite(maxPoints)||maxPoints<=0||maxPoints>1000)throw new Error(`Bobot maksimal soal nomor ${i+1} tidak valid.`);
   return {id,type,text,options,correctIndex:null,points:0,maxPoints};
  }
  const maxPoints=Number(q.maxPoints||q.points||10);
  if(!Number.isFinite(maxPoints)||maxPoints<=0||maxPoints>1000)throw new Error(`Bobot maksimal soal nomor ${i+1} tidak valid.`);
  return {id,type,text,options:[],correctIndex:null,points:0,maxPoints};
 });
}
app.post('/api/admin/exams',adminOnly,(req,res)=>{
 try{const title=cleanText(req.body.title,140);if(!title)throw new Error('Judul ujian wajib diisi.');const questions=validateQuestions(req.body.questions);const base=makeSlug(req.body.slug||title);let slug=base;let suffix=2;while(getExamBySlug(slug))slug=`${base}-${suffix++}`;
 const result=db.prepare(`INSERT INTO exams(slug,title,access_code,duration_minutes,penalty_mode,penalty_points,max_violations,block_minutes,questions_json,created_at,randomize_questions) VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
 .run(slug,title,'',Math.max(1,Number(req.body.durationMinutes)||30),req.body.penaltyMode==='deduct'?'deduct':'block',Math.max(0,Number(req.body.penaltyPoints)||5),Math.max(1,Number(req.body.maxViolations)||3),Math.max(1,Number(req.body.blockMinutes)||60),JSON.stringify(questions),now(),req.body.randomizeQuestions?1:0);res.status(201).json({exam:{id:result.lastInsertRowid,slug,title,questions}});
 }catch(e){res.status(400).json({error:e.message});}
});
app.put('/api/admin/exams/:id',adminOnly,(req,res)=>{
 try{const old=getExamById(Number(req.params.id));if(!old||old.deleted_at)return res.status(404).json({error:'Paket ujian tidak ditemukan atau sudah diarsipkan.'});const title=cleanText(req.body.title,140)||old.title;const questions=validateQuestions(req.body.questions);db.prepare('UPDATE exams SET title=?,duration_minutes=?,penalty_mode=?,penalty_points=?,max_violations=?,block_minutes=?,questions_json=?,randomize_questions=? WHERE id=?').run(title,Math.max(1,Number(req.body.durationMinutes)||old.duration_minutes),req.body.penaltyMode==='deduct'?'deduct':'block',Math.max(0,Number(req.body.penaltyPoints)||0),Math.max(1,Number(req.body.maxViolations)||3),Math.max(1,Number(req.body.blockMinutes)||60),JSON.stringify(questions),req.body.randomizeQuestions?1:0,old.id);res.json({updated:true});}catch(e){res.status(400).json({error:e.message});}
});
app.delete('/api/admin/exams/:id',adminOnly,(req,res)=>{
 closeExpiredRooms();
 const id=Number(req.params.id),exam=getExamById(id);
 if(!exam||exam.deleted_at)return res.status(404).json({error:'Paket ujian tidak ditemukan atau sudah dihapus dari Library.'});
 const activeRooms=db.prepare("SELECT COUNT(*) n FROM rooms WHERE exam_id=? AND status!='closed'").get(id).n;
 if(activeRooms)return res.status(409).json({error:'Paket ujian masih digunakan oleh room yang aktif atau terjadwal. Tutup room tersebut terlebih dahulu.'});
 const roomRefs=db.prepare('SELECT COUNT(*) n FROM rooms WHERE exam_id=?').get(id).n;
 const sessionRefs=db.prepare('SELECT COUNT(*) n FROM sessions WHERE exam_id=?').get(id).n;
 try{
  if(roomRefs||sessionRefs){
   db.prepare('UPDATE exams SET deleted_at=? WHERE id=?').run(now(),id);
   return res.json({deleted:true,archived:true,preservedRooms:roomRefs,preservedSessions:sessionRefs});
  }
  db.prepare('DELETE FROM exams WHERE id=?').run(id);
  return res.json({deleted:true,archived:false,preservedRooms:0,preservedSessions:0});
 }catch(error){
  console.error('Exam package deletion failed:',error);
  return res.status(409).json({error:'Paket ujian masih terhubung dengan data lain sehingga tidak dapat dihapus. Riwayat ujian tetap aman; hubungi pengelola jika masalah berlanjut.'});
 }
});

app.get('/api/admin/participants',adminOnly,(_req,res)=>{
 const rows=db.prepare(`SELECT p.*, (SELECT COUNT(*) FROM room_participants rp WHERE rp.participant_id=p.id) AS room_count,
 (SELECT COUNT(*) FROM sessions s WHERE s.participant_id=p.id) AS session_count,
 (SELECT MAX(s.score) FROM sessions s WHERE s.participant_id=p.id) AS last_score FROM participants p ORDER BY p.student_name COLLATE NOCASE`).all();
 res.json({participants:rows.map(p=>({id:p.id,studentCode:p.student_code,studentName:p.student_name,identity:safeJson(p.identity_json,'{}'),tags:safeJson(p.tags_json,[]),active:Boolean(p.active),blockedUntil:p.blocked_until,roomCount:p.room_count,sessionCount:p.session_count,lastScore:p.last_score}))});
});
app.post('/api/admin/participants',adminOnly,(req,res)=>{
 try{const code=cleanText(req.body.studentCode,40).toUpperCase(),name=cleanText(req.body.studentName,100);if(!code||!name)throw new Error('NIM/kode mahasiswa dan nama wajib diisi.');
 let row=db.prepare('SELECT * FROM participants WHERE student_code=?').get(code);const password=String(req.body.password||crypto.randomBytes(9).toString('base64url'));if(!validUserPassword(password))throw new Error('Kata sandi mahasiswa minimal 8 karakter.');const tags=Array.isArray(req.body.tags)?req.body.tags.map(t=>cleanText(t,32)).filter(Boolean).slice(0,12):[];
 if(row){db.prepare('UPDATE participants SET student_name=?,password_hash=?,tags_json=?,active=1,updated_at=? WHERE id=?').run(name,hashPassword(password),JSON.stringify(tags),now(),row.id);}else{const r=db.prepare('INSERT INTO participants(student_code,student_name,password_hash,tags_json,active,blocked_until,created_at,updated_at) VALUES(?,?,?,?,1,0,?,?)').run(code,name,hashPassword(password),JSON.stringify(tags),now(),now());row=db.prepare('SELECT * FROM participants WHERE id=?').get(r.lastInsertRowid);}
 res.status(201).json({participant:{id:row?.id||db.prepare('SELECT id FROM participants WHERE student_code=?').get(code).id,studentCode:code,studentName:name,tags},initialPassword:password});
 }catch(e){res.status(400).json({error:e.message});}
});
app.post('/api/admin/participants/bulk',adminOnly,(req,res)=>{
 const items=Array.isArray(req.body.participants)?req.body.participants:[];if(!items.length||items.length>500)return res.status(400).json({error:'Kirim 1 sampai 500 data mahasiswa.'});const created=[],errors=[];
 const tx=db.transaction(()=>{items.forEach((item,i)=>{const code=cleanText(item.studentCode,40).toUpperCase(),name=cleanText(item.studentName,100);if(!code||!name){errors.push({row:i+1,error:'NIM dan nama wajib diisi.'});return;}const pass=String(item.password||crypto.randomBytes(9).toString('base64url'));if(!validUserPassword(pass)){errors.push({row:i+1,error:'Kata sandi minimal 8 karakter.'});return;}const tags=Array.isArray(item.tags)?item.tags.map(t=>cleanText(t,32)).filter(Boolean):[];const old=db.prepare('SELECT id FROM participants WHERE student_code=?').get(code);if(old){db.prepare('UPDATE participants SET student_name=?,password_hash=?,tags_json=?,active=1,updated_at=? WHERE id=?').run(name,hashPassword(pass),JSON.stringify(tags),now(),old.id);created.push({studentCode:code,studentName:name,initialPassword:pass,updated:true});}else{db.prepare('INSERT INTO participants(student_code,student_name,password_hash,tags_json,active,created_at,updated_at) VALUES(?,?,?,?,1,?,?)').run(code,name,hashPassword(pass),JSON.stringify(tags),now(),now());created.push({studentCode:code,studentName:name,initialPassword:pass,updated:false});}});});tx();res.json({processed:created.length,participants:created,errors});
});
app.patch('/api/admin/participants/:id',adminOnly,(req,res)=>{
 const id=Number(req.params.id),old=db.prepare('SELECT * FROM participants WHERE id=?').get(id);if(!old)return res.status(404).json({error:'Mahasiswa tidak ditemukan.'});
 const name=req.body.studentName===undefined?old.student_name:cleanText(req.body.studentName,100);const tags=req.body.tags===undefined?safeJson(old.tags_json,[]):Array.isArray(req.body.tags)?req.body.tags.map(t=>cleanText(t,32)).filter(Boolean).slice(0,12):safeJson(old.tags_json,[]);
 const active=req.body.active===undefined?old.active:(req.body.active?1:0);if(req.body.password!==undefined&&!validUserPassword(req.body.password))return res.status(400).json({error:'Kata sandi mahasiswa minimal 8 karakter.'});const password=req.body.password===undefined?old.password_hash:hashPassword(String(req.body.password));
 db.prepare('UPDATE participants SET student_name=?,tags_json=?,active=?,password_hash=?,updated_at=? WHERE id=?').run(name,JSON.stringify(tags),active,password,now(),id);res.json({updated:true});
});
app.delete('/api/admin/participants/:id',adminOnly,(req,res)=>{
 const id=Number(req.params.id),participant=db.prepare('SELECT id,active FROM participants WHERE id=?').get(id);
 if(!participant)return res.status(404).json({error:'Data peserta tidak ditemukan.'});
 if(participant.active)return res.status(409).json({error:'Nonaktifkan peserta terlebih dahulu sebelum menghapus data.'});
 const sessionIds=db.prepare('SELECT id FROM sessions WHERE participant_id=?').all(id).map(x=>x.id);
 db.transaction(()=>{
  db.prepare("DELETE FROM auth_tokens WHERE role='participant' AND principal_id=?").run(id);
  db.prepare('DELETE FROM room_participants WHERE participant_id=?').run(id);
  for(const sessionId of sessionIds){
   db.prepare('DELETE FROM answers WHERE session_id=?').run(sessionId);
   db.prepare('DELETE FROM violations WHERE session_id=?').run(sessionId);
   db.prepare('DELETE FROM question_flags WHERE session_id=?').run(sessionId);
   db.prepare('DELETE FROM sessions WHERE id=?').run(sessionId);
  }
  db.prepare('DELETE FROM participants WHERE id=?').run(id);
 })();
 res.json({deleted:true,deletedSessions:sessionIds.length});
});
app.get('/api/admin/rooms',adminOnly,(_req,res)=>{
 closeExpiredRooms();
 const rows=db.prepare(`SELECT r.*,e.title AS exam_title,(SELECT COUNT(*) FROM room_participants rp WHERE rp.room_id=r.id) AS participant_count,(SELECT COUNT(*) FROM sessions s WHERE s.room_id=r.id) AS session_count FROM rooms r JOIN exams e ON e.id=r.exam_id ORDER BY r.created_at DESC`).all();
 res.json({rooms:rows.map(r=>({id:r.id,roomCode:r.room_code,title:r.title,description:r.description||'',examId:r.exam_id,examTitle:r.exam_title,startsAt:r.starts_at,endsAt:r.ends_at,durationMinutes:r.duration_minutes,status:r.status,closeReason:r.close_reason||'',participantCount:r.participant_count,sessionCount:r.session_count,formFields:(safeJson(r.form_fields_json,defaultIdentityFields).length?safeJson(r.form_fields_json,defaultIdentityFields):defaultIdentityFields)}))});
});
function validateFormFields(items){
 if(!Array.isArray(items)||items.length<1||items.length>20)throw new Error('Formulir identitas harus memiliki 1 sampai 20 kolom.');
 const seen=new Set();
 return items.map((f,i)=>{
  const key=cleanText(f.key,40).toLowerCase().replace(/[^a-z0-9_]/g,'_')||`field_${i+1}`,label=cleanText(f.label,80),type=cleanText(f.type||'text',20);
  if(!label)throw new Error(`Nama kolom nomor ${i+1} belum diisi.`);
  if(seen.has(key))throw new Error(`Kunci kolom ${key} duplikat.`);seen.add(key);
  if(!['text','email','tel','number','textarea'].includes(type))throw new Error(`Jenis kolom ${label} tidak didukung.`);
  return {key,label,type,required:Boolean(f.required)};
 });
}
app.post('/api/admin/rooms',adminOnly,(req,res)=>{
 try{
  const title=cleanText(req.body.title,140),description=cleanText(req.body.description,1000),examId=Number(req.body.examId),exam=getExamById(examId);
  if(!title||!exam||exam.deleted_at)throw new Error('Nama room dan paket ujian aktif wajib dipilih.');
  let roomCode=cleanText(req.body.roomCode,24).toUpperCase().replace(/[^A-Z0-9-]/g,'')||crypto.randomBytes(3).toString('hex').toUpperCase();
  if(db.prepare('SELECT id FROM rooms WHERE room_code=?').get(roomCode))throw new Error('Kode room sudah digunakan.');
  const startsAt=req.body.startsAt?new Date(req.body.startsAt).getTime():now(),endsAt=req.body.endsAt?new Date(req.body.endsAt).getTime():startsAt+24*3600000;
  if(!Number.isFinite(startsAt)||!Number.isFinite(endsAt)||endsAt<=startsAt)throw new Error('Waktu mulai dan berakhir room tidak valid.');
  const formFields=validateFormFields(req.body.formFields||defaultIdentityFields);
  const result=db.prepare('INSERT INTO rooms(room_code,title,description,exam_id,starts_at,ends_at,duration_minutes,status,created_at,form_fields_json) VALUES(?,?,?,?,?,?,?,?,?,?)')
   .run(roomCode,title,description,examId,startsAt,endsAt,Math.max(1,Number(req.body.durationMinutes)||exam.duration_minutes),'scheduled',now(),JSON.stringify(formFields));
  res.status(201).json({room:{id:result.lastInsertRowid,roomCode,title,description,participantCount:0,formFields}});
 }catch(e){res.status(400).json({error:e.message});}
});
app.patch('/api/admin/rooms/:id',adminOnly,(req,res)=>{
 closeExpiredRooms();
 const id=Number(req.params.id),room=db.prepare('SELECT r.*,e.deleted_at AS exam_deleted_at FROM rooms r JOIN exams e ON e.id=r.exam_id WHERE r.id=?').get(id);
 if(!room)return res.status(404).json({error:'Room tidak ditemukan.'});
 const requested=String(req.body.status||'');
 if(requested==='open'){
  if(room.ends_at<=now()||room.close_reason==='expired')return res.status(409).json({error:'Masa berlaku room telah berakhir. Room tidak dapat dibuka kembali.'});
  if(room.exam_deleted_at)return res.status(409).json({error:'Paket ujian telah diarsipkan. Buat room baru menggunakan paket ujian aktif.'});
  db.prepare("UPDATE rooms SET status='open',close_reason='' WHERE id=?").run(id);
  return res.json({updated:true,status:'open',closeReason:''});
 }
 if(requested==='closed'){
  db.prepare("UPDATE rooms SET status='closed',close_reason='manual' WHERE id=?").run(id);
  return res.json({updated:true,status:'closed',closeReason:'manual'});
 }
 return res.status(400).json({error:'Status room tidak dikenal.'});
});
app.delete('/api/admin/rooms/:id',adminOnly,(req,res)=>{
 closeExpiredRooms();
 const id=Number(req.params.id),room=db.prepare('SELECT * FROM rooms WHERE id=?').get(id);
 if(!room)return res.status(404).json({error:'Room tidak ditemukan.'});
 if(room.status!=='closed')return res.status(409).json({error:'Room hanya dapat dihapus setelah ditutup oleh admin atau kedaluwarsa.'});
 const stillActive=db.prepare("SELECT id FROM sessions WHERE room_id=? AND status='active' AND ends_at<=?").all(id,now());
 for(const session of stillActive){try{completeSession(session.id);}catch(error){console.error(error.message);}}
 const preservedSessions=db.prepare('SELECT COUNT(*) n FROM sessions WHERE room_id=?').get(id).n;
 db.transaction(()=>{
  db.prepare("UPDATE sessions SET room_code_snapshot=CASE WHEN room_code_snapshot='' THEN ? ELSE room_code_snapshot END,room_title_snapshot=CASE WHEN room_title_snapshot='' THEN ? ELSE room_title_snapshot END,room_id=NULL WHERE room_id=?").run(room.room_code,room.title,id);
  db.prepare('DELETE FROM room_participants WHERE room_id=?').run(id);
  db.prepare('DELETE FROM rooms WHERE id=?').run(id);
 })();
 res.json({deleted:true,preservedSessions});
});
app.put('/api/admin/rooms/:id/participants',adminOnly,(req,res)=>{const id=Number(req.params.id);if(!db.prepare('SELECT id FROM rooms WHERE id=?').get(id))return res.status(404).json({error:'Room tidak ditemukan.'});const ids=Array.isArray(req.body.participantIds)?[...new Set(req.body.participantIds.map(Number).filter(Number.isInteger))]:[];const tx=db.transaction(()=>{db.prepare('DELETE FROM room_participants WHERE room_id=?').run(id);const s=db.prepare('INSERT INTO room_participants(room_id,participant_id,assigned_at) VALUES(?,?,?)');ids.forEach(pid=>{if(db.prepare('SELECT id FROM participants WHERE id=? AND active=1').get(pid))s.run(id,pid,now());});});tx();res.json({assigned:db.prepare('SELECT COUNT(*) n FROM room_participants WHERE room_id=?').get(id).n});});
app.get('/api/admin/results',adminOnly,(req,res)=>{let sql='SELECT id FROM sessions WHERE 1=1',args=[];if(req.query.roomId){sql+=' AND room_id=?';args.push(Number(req.query.roomId));}if(req.query.examId){sql+=' AND exam_id=?';args.push(Number(req.query.examId));}if(req.query.status){sql+=' AND status=?';args.push(cleanText(req.query.status,20));}sql+=' ORDER BY started_at DESC';const rows=db.prepare(sql).all(...args);res.json({results:rows.map(x=>getResultRow(x.id))});});
app.get('/api/admin/results/:id/details',adminOnly,(req,res)=>{
 const row=getSession(req.params.id);if(!row)return res.status(404).json({error:'Hasil ujian tidak ditemukan.'});
 const answers=db.prepare('SELECT question_id,answer_index,answer_text,updated_at FROM answers WHERE session_id=?').all(row.id),map=new Map(answers.map(a=>[a.question_id,a]));
 const questions=safeJson(row.questions_json,[]).map((q,i)=>{
  const a=map.get(q.id),type=q.type||'mcq_auto',isChoice=type==='mcq_auto'||type==='mcq',isAuto=type==='mcq_auto'||type==='mcq';
  return {id:q.id,number:i+1,type,text:q.text,options:q.options||[],correctIndex:isAuto?q.correctIndex:null,correctAnswer:isAuto?(q.options||[])[q.correctIndex]??null:null,
   answerIndex:a&&isChoice?a.answer_index:null,answerText:a?.answer_text||'',answerDisplay:a?(isChoice?(q.options||[])[a.answer_index]??'Jawaban tidak tersedia':a.answer_text||'Tidak dijawab'):'Tidak dijawab',
   isCorrect:isAuto&&!!a&&a.answer_index===q.correctIndex,points:Number(q.points||0),maxPoints:Number(q.maxPoints||q.points||10),needsManual:!isAuto,hasAnswer:!!a};
 });
 res.json({result:getResultRow(row.id),questions});
});
app.post('/api/admin/results/:id/grade',adminOnly,(req,res)=>{
 const row=getSession(req.params.id);if(!row)return res.status(404).json({error:'Hasil ujian tidak ditemukan.'});
 if(row.status==='active')return res.status(409).json({error:'Sesi masih berlangsung. Nilai diberikan setelah peserta menyelesaikan ujian.'});
 const questions=safeJson(row.questions_json,[]),inputGrades=Array.isArray(req.body.questionGrades)?req.body.questionGrades:null,auto=objectivePoints(row);
 let score,gradeJson=safeJson(row.manual_grades_json,[]);
 if(inputGrades){
  const map=new Map(inputGrades.map(g=>[String(g.questionId),g]));let manualEarned=0,manualPossible=0;const newGrades=[];
  for(const q of questions.filter(q=>!['mcq_auto','mcq'].includes(q.type||'mcq'))){
   const entry=map.get(String(q.id));
   if(!entry)return res.status(400).json({error:`Nilai soal nomor ${questions.findIndex(x=>x.id===q.id)+1} belum diberikan.`});
   const maxPoints=Number(entry.maxPoints||q.maxPoints||q.points||10),earned=Number(entry.score);
   if(!Number.isFinite(maxPoints)||maxPoints<=0||!Number.isFinite(earned)||earned<0||earned>maxPoints)return res.status(400).json({error:`Nilai soal nomor ${questions.findIndex(x=>x.id===q.id)+1} tidak valid.`});
   manualPossible+=maxPoints;manualEarned+=earned;newGrades.push({questionId:q.id,score:earned,maxPoints,feedback:cleanText(entry.feedback,800)});
  }
  const totalPossible=auto.total+manualPossible;
  if(!totalPossible)return res.status(400).json({error:'Tidak ada soal yang dapat dinilai.'});
  score=Math.max(0,Math.round((auto.earned+manualEarned)/totalPossible*10000)/100-Number(row.points_deducted||0));
  gradeJson=newGrades;
 } else {
  score=Number(req.body.score);
  if(!Number.isFinite(score)||score<0||score>100)return res.status(400).json({error:'Nilai harus berada pada rentang 0 sampai 100.'});
 }
 const feedback=cleanText(req.body.feedback,1200);
 db.prepare('UPDATE sessions SET manual_score=?,manual_grades_json=?,feedback=?,graded_at=?,graded_by=? WHERE id=?').run(score,JSON.stringify(gradeJson),feedback,now(),req.admin.id,row.id);
 res.json({result:getResultRow(row.id)});
});
app.post('/api/admin/results/:id/reset',adminOnly,(req,res)=>{const row=getSession(req.params.id);if(!row)return res.status(404).json({error:'Hasil tidak ditemukan.'});db.transaction(()=>{db.prepare("UPDATE sessions SET status='reset',completed_at=COALESCE(completed_at,?),block_until=0 WHERE id=?").run(now(),row.id);db.prepare('UPDATE participants SET blocked_until=0,updated_at=? WHERE id=?').run(now(),row.participant_id);})();res.json({reset:true,previousAttemptPreserved:true});});
app.get('/api/admin/results.csv',adminOnly,(req,res)=>{const rows=db.prepare(`SELECT s.id FROM sessions s ORDER BY s.started_at DESC`).all().map(x=>getResultRow(x.id));const headers=['Nama Mahasiswa','NIM','Ujian','Room','Status','Skor Otomatis','Nilai Admin','Nilai Akhir','Pelanggaran','Poin Dikurangi','Waktu Mulai','Waktu Selesai','Catatan Admin'];const escape=v=>`"${String(v??'').replace(/"/g,'""')}"`;const lines=[headers.map(escape).join(','),...rows.map(r=>[r.studentName,r.studentCode,r.examTitle,r.roomCode,r.status,r.objectiveScore,r.manualScore,r.finalScore,r.violations,r.pointsDeducted,new Date(r.startedAt).toISOString(),r.completedAt?new Date(r.completedAt).toISOString():'',r.feedback].map(escape).join(','))];res.setHeader('Content-Type','text/csv; charset=utf-8');res.setHeader('Content-Disposition','attachment; filename="examguard-hasil-ujian.csv"');res.send('\uFEFF'+lines.join('\r\n'));});
app.post('/api/admin/reset-participant',adminOnly,(req,res)=>{const code=cleanText(req.body.studentCode,40).toUpperCase(),slug=cleanText(req.body.examSlug,100),p=db.prepare('SELECT * FROM participants WHERE student_code=?').get(code),e=getExamBySlug(slug);if(!p||!e)return res.status(404).json({error:'Peserta atau ujian tidak ditemukan.'});db.transaction(()=>{db.prepare('DELETE FROM sessions WHERE participant_id=? AND exam_id=?').run(p.id,e.id);db.prepare('UPDATE participants SET blocked_until=0,updated_at=? WHERE id=?').run(now(),p.id);})();res.json({reset:true});});


// Called from Durable Object alarms so timeout processing survives worker sleep.
function runMaintenance() {
 closeExpiredRooms();
 const stale=db.prepare("SELECT id FROM sessions WHERE status='active' AND last_heartbeat<? AND leave_recorded=0").all(now()-HEARTBEAT_TIMEOUT_SECONDS*1000);
 for(const s of stale){try{const r=getSession(s.id);if(r&&r.hidden_at===0)applyViolation(s.id,'heartbeat_timeout',`Heartbeat tidak diterima selama ${HEARTBEAT_TIMEOUT_SECONDS} detik; koneksi atau browser mungkin terputus.`);}catch(e){console.error(e.message);}}
 const expired=db.prepare("SELECT id FROM sessions WHERE status='active' AND ends_at<=?").all(now());for(const s of expired){try{completeSession(s.id);}catch(e){console.error(e.message);}}
 db.prepare('DELETE FROM auth_tokens WHERE expires_at<?').run(now());
}




app.use((error,_req,res,_next)=>{console.error(error);if(res.headersSent)return;const status=error.message?.includes('Origin tidak diizinkan')?403:500;res.status(status).json({error:status===403?error.message:'Terjadi kesalahan pada server.'});});

function hasActiveSessions() {
 return Boolean(db.prepare("SELECT id FROM sessions WHERE status='active' LIMIT 1").get());
}

return { app, runMaintenance, hasActiveSessions };
}

module.exports = { createApplication };
