import { createServer } from 'node:http';
import { createReadStream, mkdirSync, readFileSync, writeFileSync, existsSync, statSync, unlinkSync, copyFileSync, readdirSync } from 'node:fs';
import { join, basename, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID, pbkdf2Sync, timingSafeEqual, createHash } from 'node:crypto';
import * as sqlite from 'node:sqlite';
import readline from 'node:readline';
import { connect as tlsConnect } from 'node:tls';

const root = fileURLToPath(new URL('.', import.meta.url));
const envFile = join(root, '.env');
if (existsSync(envFile)) for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const match=line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
  if(match&&!Object.hasOwn(process.env,match[1]))process.env[match[1]]=match[2].replace(/^(["'])(.*)\1$/,'$2');
}
const production = process.env.NODE_ENV === 'production';
const dataDir = resolve(process.env.SAFA_DATA_DIR || join(root, 'data'));
const mediaDir = join(dataDir, 'uploads');
const dbPath = join(dataDir, 'DATABASE.DB');
const adminPath = join(dataDir, 'admin.json');
const host = process.env.SAFA_HOST || (production ? '0.0.0.0' : '127.0.0.1');
const port = Number(process.env.PORT || process.env.SAFA_PORT || 8000);
const maxUpload = 50 * 1024 * 1024;
const sessionAge = 12 * 60 * 60;
const allowedExtensions = new Set(['.mp3', '.m4a', '.wav', '.ogg', '.oga', '.aac', '.flac', '.opus', '.webm']);
const sessions = new Map();
const loginFailures = new Map();
const passwordResets = new Map();
const resetFailures = new Map();
mkdirSync(mediaDir, { recursive: true });
const seedDir=join(root,'deploy-seed');
if(production&&!existsSync(dbPath)&&existsSync(join(seedDir,'DATABASE.DB'))){
  const seedUploads=join(seedDir,'uploads');
  if(existsSync(seedUploads))for(const entry of readdirSync(seedUploads,{withFileTypes:true})){
    if(entry.isFile())copyFileSync(join(seedUploads,entry.name),join(mediaDir,entry.name));
  }
  copyFileSync(join(seedDir,'DATABASE.DB'),dbPath);
}

const SqliteDatabase = sqlite.Database ?? sqlite.DatabaseSync;
const db = new SqliteDatabase(dbPath);
db.exec(`PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS songs (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, artist TEXT NOT NULL,
  style TEXT NOT NULL, mood TEXT NOT NULL, added INTEGER NOT NULL,
  filename TEXT NOT NULL, original_name TEXT NOT NULL,
  content_type TEXT NOT NULL, size INTEGER NOT NULL,
  duration TEXT NOT NULL DEFAULT '—:—'
);
CREATE TABLE IF NOT EXISTS admin_credentials (
  id INTEGER PRIMARY KEY CHECK(id=1),
  username TEXT NOT NULL,
  password TEXT NOT NULL
);`);

const mimeTypes = {'.css':'text/css','.js':'text/javascript','.html':'text/html','.mp3':'audio/mpeg','.m4a':'audio/mp4','.wav':'audio/wav','.ogg':'audio/ogg','.oga':'audio/ogg','.aac':'audio/aac','.flac':'audio/flac','.opus':'audio/ogg','.webm':'audio/webm'};
const json = (res, status, value, headers={}) => {
  const body = Buffer.from(JSON.stringify(value));
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Content-Length':body.length,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers});
  res.end(body);
};
const error = (res, status, message) => json(res, status, {error:message});
const decodePath = value => { try { return decodeURIComponent(value); } catch { return value; } };

function hiddenInput(promptText) {
  return new Promise(resolve => {
    if (!process.stdin.isTTY || !process.stdin.setRawMode) {
      const rl = readline.createInterface({input:process.stdin,output:process.stdout});
      rl.question(promptText, value => { rl.close(); resolve(value); });
      return;
    }
    process.stdout.write(promptText);
    let value = '';
    const finish = () => { process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.removeListener('data', onData); process.stdout.write('\n'); resolve(value); };
    const onData = chunk => {
      for (const char of chunk.toString('utf8')) {
        if (char === '\u0003') { process.stdout.write('\n'); process.exit(130); }
        else if (char === '\r' || char === '\n') { finish(); return; }
        else if (char === '\u007f' || char === '\b') { value = value.slice(0,-1); }
        else if (char >= ' ') value += char;
      }
    };
    process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.on('data', onData);
  });
}

async function setupAdmin() {
  if (existsSync(adminPath)) {
    try { const config=JSON.parse(readFileSync(adminPath,'utf8')); if(config.username&&config.salt&&config.passwordHash)return; } catch {}
  }
  if(production||process.env.SAFA_ADMIN_PASSWORD){
    const username=String(process.env.SAFA_ADMIN_USERNAME||'').trim();
    const password=String(process.env.SAFA_ADMIN_PASSWORD||'');
    if(!username||password.length<12)throw new Error('Set SAFA_ADMIN_USERNAME and SAFA_ADMIN_PASSWORD (at least 12 characters) to initialize the admin account.');
    const salt=randomBytes(16);const passwordHash=pbkdf2Sync(password,salt,310000,32,'sha256').toString('hex');
    writeFileSync(adminPath,JSON.stringify({username,salt:salt.toString('hex'),passwordHash},null,2),{mode:0o600});
    return;
  }
  const rl = readline.createInterface({input:process.stdin,output:process.stdout});
  let username = '';
  while (!username) username = (await new Promise(resolve=>rl.question('Admin username: ',resolve))).trim();
  rl.close();
  process.stdout.write('Admin password (at least 12 characters): ');
  let password = await hiddenInput('');
  while (password.length < 12) { process.stdout.write('Choose at least 12 characters.\nAdmin password: '); password=await hiddenInput(''); }
  const salt = randomBytes(16);
  const passwordHash = pbkdf2Sync(password,salt,310000,32,'sha256').toString('hex');
  writeFileSync(adminPath,JSON.stringify({username,salt:salt.toString('hex'),passwordHash},null,2),{mode:0o600});
  if(!production)db.prepare('INSERT INTO admin_credentials(id,username,password) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET username=excluded.username,password=excluded.password').run(username,password);
  process.stdout.write('Admin account saved in data/admin.json. Keep that file private.\n\n');
}

function smtpReady() { return Boolean(process.env.SAFA_SMTP_USER&&process.env.SAFA_SMTP_APP_PASSWORD); }
async function sendResetEmail(to,link) {
  const host=process.env.SAFA_SMTP_HOST||'smtp.gmail.com';
  const port=Number(process.env.SAFA_SMTP_PORT||465);
  const from=process.env.SAFA_SMTP_USER;
  const socket=tlsConnect({host,port,servername:host});
  socket.setTimeout(15000,()=>socket.destroy(new Error('Email connection timed out.')));
  let buffer='';const lines=[];const waiters=[];
  socket.on('data',chunk=>{buffer+=chunk.toString('utf8');let end;while((end=buffer.indexOf('\r\n'))>=0){lines.push(buffer.slice(0,end));buffer=buffer.slice(end+2);waiters.shift()?.();}});
  try {
    const reply=async()=>{const collected=[];while(true){if(!lines.length)await new Promise((resolve,reject)=>{waiters.push(resolve);socket.once('error',reject);});const line=lines.shift();if(!line)continue;collected.push(line);if(/^\d{3} /.test(line))return{code:Number(line.slice(0,3)),text:collected.join('\n')};}};
    const command=async(value,expected)=>{socket.write(`${value}\r\n`);const response=await reply();if(response.code!==expected)throw new Error(`SMTP server rejected a command (${response.code}).`);return response;};
    await new Promise((resolve,reject)=>{socket.once('secureConnect',resolve);socket.once('error',reject);});
    if((await reply()).code!==220)throw new Error('SMTP greeting failed.');
    await command('EHLO islamic-inchad.local',250);
    await command('AUTH LOGIN',334);
    await command(Buffer.from(from).toString('base64'),334);
    await command(Buffer.from(process.env.SAFA_SMTP_APP_PASSWORD.replace(/\s/g,'')).toString('base64'),235);
    await command(`MAIL FROM:<${from}>`,250);
    await command(`RCPT TO:<${to}>`,250);
    await command('DATA',354);
    const body=`A password reset was requested for your Islamic Inchad administrator account.\n\nUse this one-time link within 20 minutes:\n${link}\n\nIf you did not request this, you can ignore this email.`;
    const encoded=Buffer.from(body,'utf8').toString('base64').match(/.{1,76}/g).join('\r\n');
    socket.write(`From: Islamic Inchad <${from}>\r\nTo: <${to}>\r\nSubject: Islamic Inchad password reset\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${encoded}\r\n.\r\n`);
    if((await reply()).code!==250)throw new Error('SMTP server did not accept the reset email.');
    await command('QUIT',221);
  } finally { socket.destroy(); }
}

function sessionToken(req) {
  const raw = req.headers.cookie || '';
  const token = raw.split(';').map(piece=>piece.trim()).find(piece=>piece.startsWith('safa_session='))?.slice('safa_session='.length);
  if (!token) return null;
  if ((sessions.get(token)||0) <= Date.now()) { sessions.delete(token); return null; }
  return token;
}
const isAdmin = req => sessionToken(req) !== null;
function localOriginOk(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host.toLowerCase() === String(req.headers.host||'').toLowerCase(); } catch { return false; }
}
async function readBody(req, limit) {
  const chunks=[]; let size=0;
  for await (const chunk of req) { size+=chunk.length; if(size>limit) throw Object.assign(new Error('Request body is too large.'),{status:413}); chunks.push(chunk); }
  return Buffer.concat(chunks,size);
}
function parseMultipart(body, contentType) {
  const match = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if (!match) return null;
  const boundary=Buffer.from(`--${(match[1]||match[2]).trim()}`);
  const parts=new Map(); let cursor=0;
  while (true) {
    const start=body.indexOf(boundary,cursor); if(start<0) break;
    let position=start+boundary.length;
    if(body[position]===45&&body[position+1]===45) break;
    if(body[position]===13&&body[position+1]===10) position+=2;
    const headerEnd=body.indexOf(Buffer.from('\r\n\r\n'),position); if(headerEnd<0) break;
    const headers=body.subarray(position,headerEnd).toString('latin1');
    const dataStart=headerEnd+4;
    const next=body.indexOf(boundary,dataStart); if(next<0) break;
    let dataEnd=next; if(body[dataEnd-2]===13&&body[dataEnd-1]===10)dataEnd-=2;
    const disposition=headers.match(/content-disposition:\s*form-data;([^\r\n]+)/i)?.[1]||'';
    const name=disposition.match(/(?:^|;)\s*name="([^"]*)"/i)?.[1];
    if(name){
      const filename=disposition.match(/(?:^|;)\s*filename="([^"]*)"/i)?.[1];
      const type=headers.match(/content-type:\s*([^\r\n]+)/i)?.[1]?.trim().toLowerCase()||'text/plain';
      parts.set(name,{filename,contentType:type,data:body.subarray(dataStart,dataEnd)});
    }
    cursor=next;
  }
  return parts;
}

function songRow(row) { return {...row,fileName:row.original_name,mediaUrl:`/media/${row.id}`}; }

async function handle(req,res) {
  const pathname=decodePath(new URL(req.url,'http://localhost').pathname);
  if(req.method==='GET'&&pathname==='/api/admin/status') return json(res,200,{admin:isAdmin(req)});
  if(req.method==='GET'&&pathname==='/api/admin/recovery'){
    if(!isAdmin(req))return error(res,401,'Admin login required.');
    let email='';try{email=JSON.parse(readFileSync(adminPath,'utf8')).email||'';}catch{}
    return json(res,200,{email,emailEnabled:smtpReady()});
  }
  if(req.method==='GET'&&pathname==='/api/songs') {
    const rows=db.prepare('SELECT id,title,artist,style,mood,added,original_name,size,duration FROM songs ORDER BY added DESC').all();
    return json(res,200,{songs:rows.map(songRow)});
  }
  if(req.method==='GET'&&pathname.startsWith('/media/')) {
    const id=pathname.slice('/media/'.length);
    if(!/^[a-f0-9]{32}$/.test(id))return error(res,404,'Song not found.');
    const row=db.prepare('SELECT filename,content_type,original_name,size FROM songs WHERE id=?').get(id);
    if(!row)return error(res,404,'Song not found.');
    const filePath=join(mediaDir,row.filename);
    if(!existsSync(filePath))return error(res,404,'Audio file is missing.');
    const size=statSync(filePath).size;
    const range=req.headers.range;
    if(range){
      const match=range.match(/^bytes=(\d*)-(\d*)$/);
      if(!match)return res.writeHead(416,{'Content-Range':`bytes */${size}`}).end();
      let start=match[1]?Number(match[1]):Math.max(0,size-Number(match[2]));
      let end=match[2]&&match[1]?Math.min(Number(match[2]),size-1):size-1;
      if(start>=size||end<start)return res.writeHead(416,{'Content-Range':`bytes */${size}`}).end();
      res.writeHead(206,{'Content-Type':row.content_type,'Content-Length':end-start+1,'Content-Range':`bytes ${start}-${end}/${size}`,'Accept-Ranges':'bytes','Content-Disposition':`inline; filename="${basename(row.original_name).replace(/["\\\r\n]/g,'_')}"`,'X-Content-Type-Options':'nosniff'});
      createReadStream(filePath,{start,end}).pipe(res);return;
    }
    res.writeHead(200,{'Content-Type':row.content_type,'Content-Length':size,'Accept-Ranges':'bytes','Content-Disposition':`inline; filename="${basename(row.original_name).replace(/["\\\r\n]/g,'_')}"`,'X-Content-Type-Options':'nosniff'});
    createReadStream(filePath).pipe(res);return;
  }
  if(req.method==='GET'&&['/','/index.html','/styles.css','/app.js','/admin','/admin.html','/admin.css','/admin.js','/library','/library.html','/library.js','/library-player.css','/about','/about.html','/pages.css'].includes(pathname)){
    const files={'/':'index.html','/admin':'admin.html','/library':'library.html','/about':'about.html'};
    const file=files[pathname]||pathname.slice(1);
    const body=readFileSync(join(root,file));
    const type=mimeTypes[extname(file)]||'application/octet-stream';
    res.writeHead(200,{'Content-Type':`${type}; charset=utf-8`,'Content-Length':body.length,'X-Content-Type-Options':'nosniff'});res.end(body);return;
  }
  if(req.method==='POST'&&['/api/admin/login','/api/admin/logout','/api/admin/recovery-email','/api/admin/forgot-password','/api/admin/reset-password','/api/songs'].includes(pathname)){
    if(!localOriginOk(req))return error(res,403,'Request origin rejected.');
    if(pathname==='/api/admin/login'){
      const ip=req.socket.remoteAddress||'unknown'; const recent=(loginFailures.get(ip)||[]).filter(stamp=>Date.now()-stamp<900000);
      if(recent.length>=8)return error(res,429,'Too many failed attempts. Try again in 15 minutes.');
      let payload;
      try{payload=JSON.parse((await readBody(req,4096)).toString('utf8'));}catch{return error(res,400,'Invalid login request.');}
      let valid=false;let hashValid=false;let config;
      try{config=JSON.parse(readFileSync(adminPath,'utf8'));const candidate=pbkdf2Sync(String(payload.password||''),Buffer.from(config.salt,'hex'),310000,32,'sha256');const expected=Buffer.from(config.passwordHash,'hex');hashValid=timingSafeEqual(candidate,expected)&&String(payload.username||'')===config.username;}catch{}
      if(production){valid=hashValid;}else try{const saved=db.prepare('SELECT username,password FROM admin_credentials WHERE id=1').get();if(saved){const sameUser=String(payload.username||'')===saved.username;const samePassword=String(payload.password||'')===saved.password;valid=(sameUser&&samePassword)||hashValid;if(valid&&!samePassword)db.prepare('INSERT INTO admin_credentials(id,username,password) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET username=excluded.username,password=excluded.password').run(config.username,String(payload.password||''));}else{valid=hashValid;if(valid)db.prepare('INSERT INTO admin_credentials(id,username,password) VALUES(1,?,?)').run(config.username,String(payload.password||''));}}catch{valid=hashValid;}
      if(!valid){recent.push(Date.now());loginFailures.set(ip,recent);return error(res,401,'Username or password is incorrect.');}
      loginFailures.delete(ip);const token=randomBytes(32).toString('base64url');sessions.set(token,Date.now()+sessionAge*1000);
      const secure=process.env.SAFA_HTTPS==='1'?'; Secure':'';
      return json(res,200,{admin:true},{'Set-Cookie':`safa_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${sessionAge}${secure}`});
    }
    if(pathname==='/api/admin/forgot-password'){
      const ip=req.socket.remoteAddress||'unknown';const recent=(resetFailures.get(ip)||[]).filter(stamp=>Date.now()-stamp<900000);
      if(recent.length>=4)return error(res,429,'Too many reset requests. Try again later.');
      recent.push(Date.now());resetFailures.set(ip,recent);
      if(!smtpReady())return error(res,503,'Email recovery is not configured yet. Add your Gmail SMTP settings to the server .env file.');
      let payload;try{payload=JSON.parse((await readBody(req,4096)).toString('utf8'));}catch{return error(res,400,'Invalid recovery request.');}
      const email=String(payload.email||'').trim().toLowerCase();if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return error(res,400,'Enter a valid email address.');
      let config;try{config=JSON.parse(readFileSync(adminPath,'utf8'));}catch{return error(res,500,'Admin settings could not be read.');}
      if(config.email&&email===String(config.email).trim().toLowerCase()){
        let base=process.env.SAFA_PUBLIC_URL;
        if(!base){const requestHost=String(req.headers.host||'');if(!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(requestHost))return error(res,503,'Set SAFA_PUBLIC_URL before enabling email recovery.');base=`http://${requestHost}`;}
        let resetUrl;try{const parsed=new URL(base);if(!['http:','https:'].includes(parsed.protocol))throw new Error();resetUrl=new URL('/admin',parsed);}catch{return error(res,500,'The public website URL is invalid.');}
        for(const [key,value] of passwordResets)if(value.expires<=Date.now())passwordResets.delete(key);
        const token=randomBytes(32).toString('base64url');const digest=createHash('sha256').update(token).digest('hex');passwordResets.set(digest,{expires:Date.now()+20*60*1000});resetUrl.searchParams.set('reset',token);
        try{await sendResetEmail(config.email,resetUrl.toString());}catch(err){passwordResets.delete(digest);console.error('Password reset email delivery failed:',err.message);return error(res,503,'The reset email could not be sent. Check the Gmail app password and SMTP settings.');}
      }
      return json(res,200,{message:'If this is the admin recovery email, a reset link has been sent.'});
    }
    if(pathname==='/api/admin/reset-password'){
      let payload;try{payload=JSON.parse((await readBody(req,4096)).toString('utf8'));}catch{return error(res,400,'Invalid password reset request.');}
      const token=String(payload.token||'');const password=String(payload.password||'');if(password.length<12||password.length>256)return error(res,400,'Use a password between 12 and 256 characters.');
      const digest=createHash('sha256').update(token).digest('hex');const reset=passwordResets.get(digest);if(!reset||reset.expires<=Date.now())return error(res,400,'This reset link is invalid or has expired. Request a new link.');
      try{const config=JSON.parse(readFileSync(adminPath,'utf8'));const salt=randomBytes(16);config.salt=salt.toString('hex');config.passwordHash=pbkdf2Sync(password,salt,310000,32,'sha256').toString('hex');writeFileSync(adminPath,JSON.stringify(config,null,2),{mode:0o600});if(!production)db.prepare('INSERT INTO admin_credentials(id,username,password) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET username=excluded.username,password=excluded.password').run(config.username,password);}catch{return error(res,500,'Could not save the new password.');}
      passwordResets.clear();sessions.clear();return json(res,200,{message:'Password updated. Sign in with your new password.'});
    }
    if(pathname==='/api/admin/logout'){
      const token=sessionToken(req);if(token)sessions.delete(token);
      return json(res,200,{admin:false},{'Set-Cookie':'safa_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0'});
    }
    if(pathname==='/api/admin/recovery-email'){
      if(!isAdmin(req))return error(res,401,'Admin login required.');
      let payload;try{payload=JSON.parse((await readBody(req,4096)).toString('utf8'));}catch{return error(res,400,'Invalid recovery email request.');}
      const email=String(payload.email||'').trim().toLowerCase();if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return error(res,400,'Enter a valid email address.');
      try{const config=JSON.parse(readFileSync(adminPath,'utf8'));config.email=email;writeFileSync(adminPath,JSON.stringify(config,null,2),{mode:0o600});}catch{return error(res,500,'Could not save the recovery email.');}
      return json(res,200,{email,emailEnabled:smtpReady()});
    }
    if(!isAdmin(req))return error(res,401,'Admin login required.');
    let body;try{body=await readBody(req,maxUpload+128*1024);}catch(err){return error(res,err.status||400,err.message);}
    const parts=parseMultipart(body,req.headers['content-type']||'');if(!parts)return error(res,400,'Expected a multipart upload form.');
    const audio=parts.get('audio');
    if(!audio?.filename)return error(res,400,'Choose an audio file.');
    const original=basename(audio.filename.replaceAll('\\','/')).slice(0,180);
    const extension=extname(original).toLowerCase();
    if(!audio.data.length||audio.data.length>maxUpload||!allowedExtensions.has(extension))return error(res,400,'Use an audio file up to 50 MB (MP3, M4A, WAV, OGG, AAC, FLAC, OPUS or WebM).');
    const field=name=>parts.get(name)?.data.toString('utf8').trim()||'';
    const title=field('title').slice(0,90),artist=field('artist').slice(0,70),style=field('style'),mood=field('mood');
    if(!title||!artist||!['Nasheed','Vocal','Instrumental'].includes(style)||!['Peaceful','Uplifting','Reflective','Devotional'].includes(mood))return error(res,400,'Enter a title and artist, then choose a valid style and mood.');
    const id=randomUUID().replaceAll('-','');const filename=id+extension;const filePath=join(mediaDir,filename);
    const contentType=audio.contentType.startsWith('audio/')?audio.contentType:(mimeTypes[extension]||'application/octet-stream');
    try{writeFileSync(filePath,audio.data,{flag:'wx'});db.prepare('INSERT INTO songs(id,title,artist,style,mood,added,filename,original_name,content_type,size) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,title,artist,style,mood,Date.now(),filename,original,contentType,audio.data.length);}catch(err){if(existsSync(filePath))unlinkSync(filePath);console.error(err);return error(res,500,'Could not save the song.');}
    return json(res,201,{song:{id,title,artist,style,mood,added:Date.now(),fileName:original,mediaUrl:`/media/${id}`,duration:'—:—'}});
  }
  if(req.method==='DELETE'&&pathname.startsWith('/api/songs/')){
    if(!localOriginOk(req))return error(res,403,'Request origin rejected.');
    if(!isAdmin(req))return error(res,401,'Admin login required.');
    const id=pathname.slice('/api/songs/'.length);
    const row=db.prepare('SELECT filename FROM songs WHERE id=?').get(id);if(!row)return error(res,404,'Song not found.');
    db.prepare('DELETE FROM songs WHERE id=?').run(id);try{unlinkSync(join(mediaDir,row.filename));}catch{}
    return json(res,200,{deleted:true});
  }
  res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8'});res.end('Not found');
}

await setupAdmin();
createServer((req,res)=>{handle(req,res).catch(err=>{console.error(err);if(!res.headersSent)error(res,500,'Server error.');else res.destroy();});}).listen(port,host,()=>{
  console.log(`Islamic Inchad is ready at http://${host}:${port}`);
  console.log(`Database: ${dbPath}`);
  console.log(`Uploaded audio: ${mediaDir}`);
});
