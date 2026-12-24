(function(){
'use strict';
var lastError='',readyP=null,blobCache={},blobFail={},localDbName='lock-registry-7chumchon';
var MIME={xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',json:'application/json'};
var TABLE_MAP={access:'access_grants',config:'app_config'};
var FN_MAP={lookupUser:'lookup-user',connectOneDrive:'onedrive-connect',runWeeklyExport:'weekly-export',getWeeklyExportStatus:'weekly-status'};

function err(code,msg){var e=new Error(msg);e.code=code;return e;}
function tbl(col){return TABLE_MAP[col]||col;}
function branchId(v){var s=String(v==null?'':v).trim(),o='';for(var i=0;i<s.length;i++){var cp=s.codePointAt(i),ch=String.fromCodePoint(cp);if(/[A-Za-z0-9_\-.~:@+]/.test(ch))o+=ch;else o+='_'+cp.toString(16)+'_';if(cp>0xffff)i++;}return o.slice(0,150);}
function b64(buf){var a=new Uint8Array(buf),out='',step=0x8000;for(var i=0;i<a.length;i+=step)out+=String.fromCharCode.apply(null,a.subarray(i,Math.min(i+step,a.length)));return btoa(out);}
function un64(v){var s=atob(v),a=new Uint8Array(s.length);for(var i=0;i<s.length;i++)a[i]=s.charCodeAt(i);return a.buffer;}
function fileName(v){return String(v||'').replace(/[\\/:*?"<>|]/g,'_').slice(0,120);}
function uuid(){if(window.crypto&&crypto.randomUUID)return crypto.randomUUID();return 'id_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,10);}

function legacyOpen(){return new Promise(function(resolve,reject){var r;try{r=indexedDB.open(localDbName,1);}catch(e){reject(e);return;}r.onupgradeneeded=function(){var d=r.result;if(!d.objectStoreNames.contains('docs'))d.createObjectStore('docs');if(!d.objectStoreNames.contains('blobs'))d.createObjectStore('blobs');};r.onsuccess=function(){resolve(r.result);};r.onerror=function(){reject(r.error);};});}
function legacyAll(db,store){return new Promise(function(resolve,reject){var tx=db.transaction(store,'readonly'),out=[],r=tx.objectStore(store).openCursor();r.onsuccess=function(){var c=r.result;if(c){out.push([c.key,c.value]);c.continue();}else resolve(out);};r.onerror=function(){reject(r.error);};});}
function downloads(){return {save:async function(o){var name=o.filename||'download',blob=o.data instanceof Blob?o.data:new Blob([o.data],{type:MIME[name.split('.').pop().toLowerCase()]||'application/octet-stream'});var url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=fileName(name);a.click();setTimeout(function(){URL.revokeObjectURL(url);},8000);}};}

function snapDocRow(id,row){
 var exists=!!row;
 return {id:id,exists:exists,data:function(){return exists?Object.assign({},row.data||{}):undefined;}};
}
function snapColRows(rows){
 var docs=(rows||[]).map(function(r){return {id:r.id,data:function(){return Object.assign({},r.data||{});}};});
 return {docs:docs,size:docs.length,empty:docs.length===0};
}

function initialize(){
 if(readyP)return readyP;
 var cfg=window.SUPABASE_CONFIG||{};
 if(!cfg.url||!cfg.anonKey||!window.supabase){
  lastError='ยังไม่ได้ตั้งค่า Supabase (กรอก url และ anonKey ใน supabase-config.js)';
  readyP=Promise.resolve(null);
  return readyP;
 }

 var sb;
 try{
  sb=window.supabase.createClient(cfg.url,cfg.anonKey,{
   auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}
  });
 }catch(e){
  lastError=e.message||'เชื่อมต่อ Supabase ไม่สำเร็จ';
  readyP=Promise.resolve(null);
  return readyP;
 }

 var authReady=sb.auth.getSession().then(function(res){
  return (res&&res.data&&res.data.session&&res.data.session.user)||null;
 }).catch(function(){return null;});

 async function currentUser(){
  await authReady;
  var res=await sb.auth.getUser();
  return (res&&res.data&&res.data.user)||null;
 }

 async function grant(){
  var u=await currentUser();
  if(!u)return null;
  var res=await sb.from('access_grants').select('id,email,role,regions,is_owner,data').eq('id',u.id).maybeSingle();
  if(res.error||!res.data)return null;
  return res.data;
 }

 async function decorate(col,data,regionReads){
  var v=Object.assign({},data||{});
  if(['locks','units','plans'].indexOf(col)>=0&&v.branchCode){
   var code=branchId(v.branchCode);
   var pending=regionReads&&regionReads.get(code);
   if(!pending){
    pending=Promise.resolve(sb.from('branches').select('data').in('id',[v.branchCode,code]).limit(1).maybeSingle());
    if(regionReads)regionReads.set(code,pending);
   }
   var r=await pending;
   if(r.data&&r.data.data)v.region=r.data.data.region||'';
  }
  return v;
 }

 function buildRow(col,id,payload){
  var t=tbl(col);
  if(t==='access_grants'){
   var email=String(payload.email||'').trim().toLowerCase();
   var role=String(payload.role||'viewer');
   var regions=Array.isArray(payload.regions)?payload.regions.slice():[];
   var cleanData=Object.assign({},payload,{uid:payload.uid||id,email:email,role:role,regions:regions});
   return {id:id,email:email,role:role,regions:regions,data:cleanData};
  }
  return {id:id,data:payload};
 }

 function docRef(col,id){
  var t=tbl(col);
  return {
   id:id,
   set:async function(d,opt){
    var merged=d||{};
    if(opt&&opt.merge){
     var cur=await sb.from(t).select('data').eq('id',id).maybeSingle();
     merged=Object.assign({},(cur.data&&cur.data.data)||{},d||{});
    }
    var payload=await decorate(col,merged);
    var res=await sb.from(t).upsert(buildRow(col,id,payload),{onConflict:'id'});
    if(res.error)throw err(res.error.code||'db-error',res.error.message);
   },
   update:async function(d){
    var cur=await sb.from(t).select('data').eq('id',id).maybeSingle();
    var merged=Object.assign({},(cur.data&&cur.data.data)||{},d||{});
    var payload=await decorate(col,merged);
    var res=await sb.from(t).upsert(buildRow(col,id,payload),{onConflict:'id'});
    if(res.error)throw err(res.error.code||'db-error',res.error.message);
   },
   delete:async function(){
    var res=await sb.from(t).delete().eq('id',id);
    if(res.error)throw err(res.error.code||'db-error',res.error.message);
   },
   get:async function(){
    var res=await sb.from(t).select('id,data').eq('id',id).maybeSingle();
    if(res.error)throw err(res.error.code||'db-error',res.error.message);
    return snapDocRow(id,res.data);
   },
   onSnapshot:function(cb,fail){
    var dead=false;
    function fetchOne(){
     sb.from(t).select('id,data').eq('id',id).maybeSingle().then(function(res){
      if(dead)return;
      if(res.error){lastError=res.error.message;if(fail)fail(res.error);return;}
      cb(snapDocRow(id,res.data));
     },function(e){if(!dead&&fail)fail(e);});
    }
    authReady.then(function(){if(!dead)fetchOne();});
    var ch=sb.channel('doc_'+t+'_'+id+'_'+uuid())
     .on('postgres_changes',{event:'*',schema:'public',table:t,filter:'id=eq.'+id},function(){if(!dead)fetchOne();})
     .subscribe();
    return function(){dead=true;sb.removeChannel(ch);};
   }
  };
 }

 function collection(col){
  var t=tbl(col);
  return {
   doc:function(id){return docRef(col,id||uuid());},
   add:async function(d,id){
    id=id||uuid();
    var payload=await decorate(col,d);
    var res=await sb.from(t).insert(buildRow(col,id,payload));
    if(res.error)throw err(res.error.code||'db-error',res.error.message);
    return {id:id};
   },
   addMany:async function(entries){
    var regionReads=new Map();
    var rows=await Promise.all(entries.map(async function(entry){
     return buildRow(col,entry.id,await decorate(col,entry.data,regionReads));
    }));
    var res=await sb.from(t).insert(rows);
    if(res.error)throw err(res.error.code||'db-error',res.error.message);
   },
   getByIds:async function(ids){
    var res=await sb.from(t).select('id,data').in('id',ids);
    if(res.error)throw err(res.error.code||'db-error',res.error.message);
    return snapColRows(res.data);
   },
   get:async function(){
    var res=await sb.from(t).select('id,data');
    if(res.error)throw err(res.error.code||'db-error',res.error.message);
    return snapColRows(res.data);
   },
   onSnapshot:function(cb,fail){
    var dead=false;
    function fetchAll(){
     sb.from(t).select('id,data').then(function(res){
      if(dead)return;
      if(res.error){lastError=res.error.message;if(fail)fail(res.error);return;}
      cb(snapColRows(res.data));
     },function(e){if(!dead&&fail)fail(e);});
    }
    authReady.then(function(u){
     if(dead||!u)return;
     fetchAll();
    });
    var ch=sb.channel('col_'+t+'_'+uuid())
     .on('postgres_changes',{event:'*',schema:'public',table:t},function(){if(!dead)fetchAll();})
     .subscribe();
    return function(){dead=true;sb.removeChannel(ch);};
   }
  };
 }

 var db={
  collection:collection,
  doc:function(path){
   var p=String(path).split('/');
   if(p.length!==2||!p[0]||!p[1])throw err('invalid-argument','ตำแหน่งข้อมูลไม่ถูกต้อง: '+path);
   return docRef(p[0],p[1]);
  },
  updateBranch:async function(code,patch){
   var id=branchId(code),previous;
   for(var attempt=0;attempt<3;attempt++){
    var cur=await sb.from('branches').select('id,data,updated_at').eq('data->>code',code);
    if(cur.error)throw err(cur.error.code||'db-error',cur.error.message);
    var row=cur.data.find(function(r){return r.id===id;})||(cur.data.length===1?cur.data[0]:null);
    if(!row)throw err('branch-unavailable','ไม่พบข้อมูลสาขาที่แก้ไขได้');
    if(previous&&row.id===previous.id&&row.updated_at===previous.updated_at){
     throw err('branch-update-denied','บัญชีนี้ไม่มีสิทธิ์แก้ไขสาขานี้');
    }
    // Retry against the latest row if another edit changed it after the read.
    var data=Object.assign({},row.data,typeof patch==='function'?patch(row.data):patch);
    var res=await sb.from('branches').update({data:data})
     .eq('id',row.id).eq('updated_at',row.updated_at).select('data');
    if(res.error)throw err(res.error.code||'db-error',res.error.message);
    if(res.data.length)return res.data[0].data;
    previous=row;
   }
   throw err('branch-changed','ข้อมูลสาขามีการแก้ไขพร้อมกัน');
  },
  saveLocks:async function(changes){
   var rows=await Promise.all(changes.map(async function(change){
    return buildRow('locks',change.id||uuid(),await decorate('locks',change.data));
   }));
   var res=await sb.from('locks').upsert(rows,{onConflict:'id'});
   if(res.error)throw err(res.error.code||'db-error',res.error.message);
  },
  changeLocks:async function(changes){
   var res=await sb.rpc('change_locks',{changes:Array.isArray(changes)?changes:[]});
   if(res.error)throw err(res.error.code||'db-error',res.error.message);
  },
  recordExport:async function(kind,name){
   var res=await sb.rpc('record_export',{p_kind:kind,p_file_name:fileName(name)});
   if(res.error)throw err(res.error.code||'db-error',res.error.message);
  },
  listExports:async function(before,limit){
   var query=sb.from('export_audit').select('id,exported_at,actor_email,actor_name,export_kind,file_name');
   if(before!=null)query=query.lt('id',before);
   var res=await query.order('id',{ascending:false}).limit(limit);
   if(res.error)throw err(res.error.code||'db-error',res.error.message);
   return res.data;
  }
 };

 var fn={
  httpsCallable:function(name){
   var slug=FN_MAP[name]||name;
   return async function(payload){
    var res=await sb.functions.invoke(slug,{body:payload||{}});
    if(res.error){
     var msg=res.error.message||'เรียกฟังก์ชันไม่สำเร็จ';
     try{var ctx=await res.error.context.json();if(ctx&&ctx.error)msg=ctx.error;}catch(_){}
     throw new Error(msg);
    }
    if(res.data&&res.data.error)throw new Error(res.data.error);
    return {data:res.data};
   };
  }
 };

 var user={
  me:async function(){
   var u=await currentUser();
   if(!u)return null;
   var meta=u.user_metadata||{};
   return {id:u.id,name:meta.full_name||meta.name||u.email||'',email:u.email||''};
  },
  canEdit:async function(){
   var g=await grant();
   return !!(g&&(g.is_owner||g.role==='admin'));
  },
  isOwner:async function(){
   var g=await grant();
   return !!(g&&g.is_owner);
  },
  isAdmin:async function(){
   var g=await grant();
   return !!(g&&(g.is_owner||g.role==='admin'));
  },
  signIn:async function(email,password){
   var res=await sb.auth.signInWithPassword({email:email,password:password});
   if(res.error)throw res.error;
   return res.data;
  },
  signUp:async function(email,password){
   var res=await sb.auth.signUp({email:email,password:password});
   if(res.error)throw res.error;
   return res.data;
  },
  signInWithGoogle:async function(){
   var loc=window.location;
   var localHome=loc.hostname==='localhost'&&(loc.pathname==='/'||loc.pathname==='/index.html');
   var res=await sb.auth.signInWithOAuth({
    provider:'google',
    options:{redirectTo:loc.origin+(localHome?'':loc.pathname)}
   });
   if(res.error)throw res.error;
   return res.data;
  },
  signOut:async function(){
   await sb.auth.signOut();
  },
  search:async function(email){
   var r=await fn.httpsCallable('lookupUser')({email:String(email||'').trim().toLowerCase()});
   return r.data?[r.data]:[];
  },
  profiles:async function(){return {};},
  onAuthStateChanged:function(cb){
   var sub=sb.auth.onAuthStateChange(function(_ev,session){cb((session&&session.user)||null);});
   return function(){if(sub&&sub.data&&sub.data.subscription)sub.data.subscription.unsubscribe();};
  }
 };

 var assets={
  upload:async function(file,meta){
   var id=uuid();
   var path='assets/'+id;
   var res=await sb.storage.from('assets').upload(path,file,{
    contentType:file.type||'application/octet-stream',
    upsert:true
   });
   if(res.error)throw err('storage-error',res.error.message);
   return {id:id,contentType:file.type||'',name:(meta&&meta.name)||file.name||''};
  },
  delete:async function(id){
   var res=await sb.storage.from('assets').remove(['assets/'+id]);
   if(res.error)throw err('storage-error',res.error.message);
  }
 };

 function loadBlob(id){
  if(blobCache[id])return Promise.resolve(blobCache[id]);
  return sb.storage.from('assets').download('assets/'+id).then(function(res){
   if(res.error||!res.data)throw err('not-found','ไม่พบไฟล์แนบ');
   var u=URL.createObjectURL(res.data);
   blobCache[id]=u;
   return u;
  }).catch(function(e){blobFail[id]=true;throw e;});
 }

 readyP=authReady.then(function(){
  return {db:db,user:user,assets:assets,downloads:downloads(),auth:sb.auth,functions:fn,storage:sb.storage,loadBlob:loadBlob,supabase:sb};
 }).catch(function(e){lastError=e.message;return null;});
 return readyP;
}

async function localBackup(){
 var d=await legacyOpen();
 try{
  var a=await Promise.all([legacyAll(d,'docs'),legacyAll(d,'blobs')]);
  return {format:'7chumchon-backup',version:1,createdAt:new Date().toISOString(),docs:a[0],blobs:a[1].map(function(x){return [x[0],{buf64:b64(x[1].buf),type:x[1].type||'',name:x[1].name||''}];})};
 }finally{d.close();}
}

async function cloudBackup(){
 var c=await initialize();
 if(!c)throw err('unavailable','ยังไม่ได้ตั้งค่า Supabase');
 if(!(await c.user.isAdmin()))throw err('permission-denied','สำรองข้อมูลได้เฉพาะผู้ดูแลระบบ');
 var names=['branches','locks','units','partners','plans','access','snapshots','config'],docs=[];
 for(var n of names){
  var s=await c.db.collection(n).get();
  s.docs.forEach(function(x){docs.push([n+'/'+x.id,x.data()]);});
 }
 var blobs=[],listed=await c.supabase.storage.from('assets').list('assets',{limit:1000});
 var items=(listed&&listed.data)||[];
 for(var i=0;i<items.length;i++){
  var item=items[i];
  if(!item.name||item.name==='.emptyFolderPlaceholder')continue;
  var buf=await window.AppBackend.fetchBlob(item.name);
  blobs.push([item.name,{buf64:b64(buf),type:(item.metadata&&item.metadata.mimetype)||'',name:item.name}]);
 }
 return {format:'7chumchon-backup',version:1,createdAt:new Date().toISOString(),docs:docs,blobs:blobs};
}

async function restoreAll(data){
 var c=await initialize();
 if(!c)throw err('unavailable','ยังไม่ได้ตั้งค่า Supabase');
 if(!(await c.user.isAdmin()))throw err('permission-denied','กู้คืนข้อมูลได้เฉพาะผู้ดูแลระบบ');
 if(!data||data.format!=='7chumchon-backup'||data.version!==1||!Array.isArray(data.docs)||!Array.isArray(data.blobs))throw err('invalid-backup','รูปแบบไฟล์สำรองไม่ถูกต้อง');
 var valid=data.docs.filter(function(x){return Array.isArray(x)&&x.length===2&&typeof x[0]==='string'&&x[1]&&typeof x[1]==='object';}),branchRegions={};
 valid.forEach(function(x){var p=x[0].split('/');if(p[0]==='branches'&&p[1])branchRegions[x[1].code||p[1]]=x[1].region||'';});
 valid.forEach(function(x){var p=x[0].split('/');if(['locks','units','plans'].indexOf(p[0])>=0&&x[1].branchCode)x[1].region=branchRegions[x[1].branchCode]||'';});
 for(var i=0;i<valid.length;i++){
  var p=valid[i][0].split('/');
  if(p.length===2)await c.db.doc(p[0]+'/'+p[1]).set(valid[i][1]);
 }
 for(var j=0;j<data.blobs.length;j++){
  var b=data.blobs[j];
  if(!Array.isArray(b)||b.length!==2||!b[1]||!b[1].buf64)continue;
  var blob=new Blob([un64(b[1].buf64)],{type:b[1].type||'application/octet-stream'});
  await c.supabase.storage.from('assets').upload('assets/'+b[0],blob,{contentType:b[1].type||'application/octet-stream',upsert:true});
 }
 return true;
}

window.AppBackend={
 isConfigured:function(){var cfg=window.SUPABASE_CONFIG||{};return !!(cfg.url&&cfg.anonKey&&window.supabase);},
 isTemp:function(){return false;},
 use:function(n){return initialize().then(function(c){return c?(c[n]||null):null;});},
 lastError:function(){return lastError;},
 blobUrl:function(id){return blobCache[id]||'';},
 blobFailed:function(id){return !!blobFail[id];},
 loadBlob:function(id){return initialize().then(function(c){if(!c)throw err('unavailable','ยังไม่ได้ตั้งค่า Supabase');return c.loadBlob(id);});},
 fetchBlob:function(id){return this.loadBlob(id).then(function(u){return fetch(u);}).then(function(r){if(!r.ok)throw new Error('fetch');return r.arrayBuffer();});},
 backupAll:cloudBackup,
 backupLocalAll:localBackup,
 restoreAll:restoreAll,
 migrateLocalToCloud:async function(){var b=await localBackup();if(!b.docs.length&&!b.blobs.length)throw err('empty-local','ไม่พบข้อมูลเก่าในเบราว์เซอร์นี้');return restoreAll(b);}
};
})();
