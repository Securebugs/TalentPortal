/* Talent Portal Firebase-only adapter v1.0.0
 * Replaces the old Apps Script transport. No Sheets, Apps Script, Functions or data import.
 * Security enforcement is in firestore.rules; this client is not trusted by itself.
 */
(function(){
  if(!window.firebase || !window.TALENT_PORTAL_FIREBASE_CONFIG) throw new Error('Firebase SDK/configuration is missing.');
  if(!firebase.apps.length) firebase.initializeApp(window.TALENT_PORTAL_FIREBASE_CONFIG);
  const auth=firebase.auth(), db=firebase.firestore();
  try { auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL); } catch(e) {}
  const ready=new Promise(resolve=>{const unsub=auth.onAuthStateChanged(()=>{unsub();resolve();});});
  const ADMIN_EMAIL='nandan.thakur@zohomail.in';
  const ADMIN_ID='c3c0c30e-6c63-4552-bda0-4a19f7c13f6d'; // business identity only; Firebase Auth UID is set during Admin bootstrap.
  const now=()=>new Date().toISOString();
  const id=()=> (crypto.randomUUID ? crypto.randomUUID() : 'tp-'+Date.now()+'-'+Math.random().toString(36).slice(2));
  const clean=(v,n=10000)=>String(v??'').trim().slice(0,n);
  const email=v=>clean(v,254).toLowerCase();
  const roleOf=u=>String(u?.role||'');
  const active=u=>u && u.status==='Active';
  const ref=(c,i)=>db.collection(c).doc(String(i));
  async function current(){
    const a=auth.currentUser; if(!a) throw new Error('Please sign in again.');
    const snap=await ref('users',a.uid).get();
    if(!snap.exists) throw new Error('Your portal account is awaiting Admin setup.');
    const u={id:a.uid,...snap.data(),email:a.email||snap.data().email};
    if(!active(u)) throw new Error(u.status==='Pending'?'Your account is awaiting Admin approval.':'Your account is inactive. Contact Admin.');
    return u;
  }
  function publicUser(u){const x={...u};delete x.password;delete x.passwordHash;delete x.salt;return x;}
  async function log(u,action,resource,recordId,details){
    // User-attributed activity only. On Spark, browser-created logs are not tamper-proof server audit records.
    const logId=id(); await ref('activity_logs',logId).set({id:logId,actorId:u.id,actorUid:auth.currentUser.uid,actorName:u.name||u.email,action,resource,recordId:String(recordId||''),details:clean(details,1000),createdAt:now()});
  }
  async function getAll(q){const s=await q.get();return s.docs.map(d=>({id:d.id,...d.data()}));}
  function withOrder(q){try{return q.orderBy('createdAt','desc')}catch(e){return q}}
  async function listResource(u,resource,offset=0,limit=200){
    let q, items=[]; const uid=auth.currentUser.uid, role=roleOf(u);
    if(resource==='settings'){
      if(role!=='Admin') throw new Error('Only Admin can access Portal Settings.');
      const s=await ref('settings','portal').get(); return {settings:s.exists?s.data():{}};
    }
    if(resource==='profile'){
      const profile={...publicUser(u)};
      if(role==='Candidate'){
        const cs=await getAll(db.collection('candidates').where('candidateUserId','==',uid).limit(1));
        if(cs[0]) Object.assign(profile,cs[0]);
        delete profile.candidateUserId; delete profile.submittedById; delete profile.employerPromptCompleted;
      }
      return {profile};
    }
    if(resource==='dashboard'){
      const pages={jobs:await listResource(u,'jobs',0,200),applications:await listResource(u,'applications',0,200)};
      let candidates=[],hotlists=[],pos=[],users=[];
      if(role==='Admin'){[candidates,hotlists,pos,users]=await Promise.all([getAll(db.collection('candidates')),getAll(db.collection('hotlists')),getAll(db.collection('purchase_orders')),getAll(db.collection('users'))]);}
      else if(role==='Recruiter'||role==='Bench Sales') candidates=await getAll(db.collection('candidates').where('submittedById','==',uid));
      if(role==='Bench Sales') [hotlists,pos]=await Promise.all([getAll(db.collection('hotlists').where('uploadedById','==',uid)),getAll(db.collection('purchase_orders').where('createdById','==',uid))]);
      const jobs=pages.jobs.items||[], apps=pages.applications.items||[], activeApps=apps.filter(a=>!['Rejected','Closed','Withdrawn'].includes(a.status));
      let summary={},details={};
      if(role==='Admin') summary={Users:users.length,Candidates:candidates.length,'Total jobs':jobs.filter(j=>!j.deletedAt).length,Applications:apps.length,Hotlists:hotlists.length,'Purchase Orders':pos.length};
      else if(role==='Recruiter') summary={'Total jobs':jobs.length,'Applicants received':apps.length,'My candidates':candidates.length,'Candidate submissions':apps.length};
      else if(role==='Candidate') summary={'Available jobs':jobs.length,'My applications':apps.length};
      else summary={'My candidates':candidates.length,'Available jobs':jobs.length,'My applications':apps.length,'My hotlists':hotlists.length,'My POs':pos.length};
      details={'Applications':{'Active applicants':activeApps.length,'Rejected applications':apps.filter(a=>a.status==='Rejected').length}};
      return {summary,details};
    }
    if(resource==='users') {if(role!=='Admin')throw new Error('Only Admin can view users.');q=db.collection('users');}
    else if(resource==='candidates'){
      if(role==='Admin') q=db.collection('candidates');
      else if(role==='Recruiter'||role==='Bench Sales') q=db.collection('candidates').where('submittedById','==',uid);
      else q=db.collection('candidates').where('candidateUserId','==',uid);
    }
    else if(resource==='jobs'){
      if(role==='Admin') q=db.collection('jobs');
      else if(role==='Recruiter') q=db.collection('jobs').where('createdById','==',uid);
      else q=db.collection('jobs').where('status','==','Open').where('deletedAt','==',null);
    }
    else if(resource==='applications'){
      if(role==='Admin') q=db.collection('applications');
      else if(role==='Candidate') q=db.collection('applications').where('applicantUserId','==',uid);
      else if(role==='Recruiter') q=db.collection('applications').where('jobOwnerId','==',uid);
      else q=db.collection('applications').where('submittedById','==',uid);
    }
    else if(resource==='hotlists') {if(role!=='Admin'&&role!=='Bench Sales')throw new Error('Not permitted.');q=role==='Admin'?db.collection('hotlists'):db.collection('hotlists').where('uploadedById','==',uid);}
    else if(resource==='payroll') {if(role!=='Admin'&&role!=='Bench Sales')throw new Error('Not permitted.');q=role==='Admin'?db.collection('purchase_orders'):db.collection('purchase_orders').where('createdById','==',uid);}
    else if(resource==='activity') {if(role!=='Admin')throw new Error('Only Admin can view activity logs.');q=db.collection('activity_logs');}
    else throw new Error('Unknown page.');
    items=await getAll(q);
    if(resource==='candidates' && role!=='Admin') items=items.map(x=>{const y={...x};delete y.candidateUserId;delete y.submittedById;delete y.submittedByName;delete y.employerPromptCompleted;return y;});
    items.sort((a,b)=>String(b.createdAt||b.appliedAt||b.uploadedAt||'').localeCompare(String(a.createdAt||a.appliedAt||a.uploadedAt||'')));
    if(resource==='jobs' && role!=='Admin') items=items.filter(x=>!x.deletedAt && (role==='Recruiter'||String(x.status||'').toLowerCase()==='open'));
    if(resource==='jobs' && role==='Admin') items=items.map(x=>({...x,status:x.deletedAt?'Deleted':(x.status||'Open')}));
    if(resource==='candidates' && role==='Admin'){
      const [accounts,apps]=await Promise.all([getAll(db.collection('users')),getAll(db.collection('applications'))]);
      const byId=new Map(accounts.map(x=>[String(x.id),x]));
      items=items.map(c=>{const linked=byId.get(String(c.candidateUserId||'')),submitter=byId.get(String(c.submittedById||'')),related=apps.filter(a=>String(a.candidateId||'')===String(c.id));return {...c,candidateAccount:linked?(linked.name||linked.email):'Not linked',candidateAccountEmail:linked?.email||'',submittedByName:c.submittedByName||(submitter?.name||'—'),submittedByEmail:submitter?.email||'',createdByName:submitter?.name||c.submittedByName||'Unknown',createdByEmail:submitter?.email||'',applicationCount:related.length,appliedRoles:[...new Set(related.map(a=>String(a.jobTitle||'').trim()).filter(Boolean))]};});
    }
    if(resource==='jobs'){
      const [accounts,apps]=await Promise.all([getAll(db.collection('users')),getAll(db.collection('applications'))]);const byId=new Map(accounts.map(x=>[String(x.id),x]));
      items=items.map(j=>{const creator=byId.get(String(j.createdById||''));const recruiterOwned=creator?.role==='Recruiter';return {...j,creatorName:j.createdByName||creator?.name||'Unknown',creatorEmail:creator?.email||'',applicationCount:apps.filter(a=>String(a.jobId||'')===String(j.id)).length,contactEmail:recruiterOwned?creator.email:'',contactPhone:recruiterOwned?creator.phone||'':''};});
    }
    if(resource==='applications'){
      items=await Promise.all(items.map(async a=>{
        const [c,j]=await Promise.all([a.candidateId?ref('candidates',a.candidateId).get():Promise.resolve(null),a.jobId?ref('jobs',a.jobId).get():Promise.resolve(null)]);
        const candidate=c?.exists?{id:c.id,...c.data()}:null;if(candidate&&role!=='Admin'){delete candidate.candidateUserId;delete candidate.submittedById;delete candidate.submittedByName;delete candidate.employerPromptCompleted;}
        return {...a,candidate,job:j?.exists?{id:j.id,...j.data()}:null};
      }));
    }
    const start=Math.max(0,Number(offset)||0), size=Math.min(200,Math.max(1,Number(limit)||50));
    return {items:items.slice(start,start+size),hasMore:start+size<items.length,total:items.length};
  }
  async function save(u,resource,d){
    const uid=auth.currentUser.uid, role=roleOf(u), stamp=now(), recordId=clean(d.id,150)||id(), oldSnap=d.id?await ref(resource==='payroll'?'purchase_orders':resource,recordId).get():null, old=oldSnap?.exists?oldSnap.data():null;
    let payload={...d,id:recordId,updatedAt:stamp}; delete payload.expectedUpdatedAt;
    if(resource==='settings'){
      if(role!=='Admin')throw new Error('Only Admin can update settings.');
      await ref('settings','portal').set({...d,updatedAt:stamp,updatedBy:uid},{merge:true}); await log(u,'UPDATE','Portal Settings','', 'Updated portal settings.'); return {...d};
    }
    if(resource==='profile'){
      const patch={name:clean(d.name,100),phone:clean(d.phone,40),updatedAt:stamp};
      if(role==='Recruiter'||role==='Bench Sales') patch.companyName=clean(d.companyName,200);
      await ref('users',uid).update(patch);
      if(role==='Candidate'){
        const cs=await getAll(db.collection('candidates').where('candidateUserId','==',uid).limit(1));
        if(cs[0]){const cp={...d};['id','candidateUserId','submittedById','submittedByName'].forEach(k=>delete cp[k]);await ref('candidates',cs[0].id).update({...cp,updatedAt:stamp});}
      }
      await log(u,'UPDATE','Profile',uid,'Updated own profile.'); return {id:uid};
    }
    if(resource==='candidates'){
      if(role==='Candidate')throw new Error('Candidates update their own profile from My Profile.');
      if(!['Admin','Recruiter','Bench Sales'].includes(role))throw new Error('Not permitted.');
      if(old && role!=='Admin' && old.submittedById!==uid)throw new Error('You can only edit candidates you submitted.');
      if(old && d.expectedUpdatedAt && String(old.updatedAt||'')!==String(d.expectedUpdatedAt))throw new Error('This candidate was changed by another user. Refresh and reopen it.');
      payload={...payload,submittedById:old?.submittedById||uid,submittedByName:old?.submittedByName||u.name,candidateUserId:old?.candidateUserId||'',createdAt:old?.createdAt||stamp,status:old?.status||'Active'};
      if(role==='Bench Sales'){payload.hasEmployer='Yes';payload.employerContactName=u.name;payload.employerEmail=u.email;payload.employerPhone=u.phone||'';payload.employerCompany=u.companyName||'';}
    } else if(resource==='jobs'){
      if(!['Admin','Recruiter'].includes(role))throw new Error('Only Admin and Recruiters can manage jobs.');
      if(old && old.deletedAt)throw new Error('This job has been removed and cannot be edited.');
      if(old && role!=='Admin' && old.createdById!==uid)throw new Error('You can only manage jobs you created.');
      payload={...payload,createdById:old?.createdById||uid,createdByName:old?.createdByName||u.name,createdAt:old?.createdAt||stamp,status:['Open','Closed','On Hold'].includes(d.status)?d.status:'Open',deletedAt:old?.deletedAt||null};
      if(!payload.title||!payload.jd)throw new Error('Job title and full job description are required.');
    } else if(resource==='hotlists'){
      if(!['Admin','Bench Sales'].includes(role))throw new Error('Not permitted.'); if(old)throw new Error('Hotlist records cannot be edited; delete and upload a corrected file.');
      payload={...payload,id:recordId,uploadedById:uid,uploadedByName:u.name,uploadedAt:stamp}; if(!payload.description||!payload.fileUrl)throw new Error('Description and file URL are required.');
    } else if(resource==='payroll'){
      if(!['Admin','Bench Sales'].includes(role))throw new Error('Not permitted.');
      if(old&&role!=='Admin'&&old.createdById!==uid)throw new Error('You can only edit your own purchase orders.');
      payload={...payload,createdById:old?.createdById||uid,createdByName:old?.createdByName||u.name,createdAt:old?.createdAt||stamp};
    } else throw new Error('You cannot save this resource.');
    await ref(resource==='payroll'?'purchase_orders':resource,recordId).set(payload,{merge:true});
    await log(u,old?'UPDATE':(resource==='hotlists'?'UPLOAD':'CREATE'),resource,recordId,payload.name||payload.title||payload.description||'Saved record.');
    return {id:recordId};
  }
  async function remove(u,resource,idValue){
    const uid=auth.currentUser.uid,role=roleOf(u),rname=resource==='payroll'?'purchase_orders':resource,s=await ref(rname,idValue).get();if(!s.exists)throw new Error('Record not found.');const x=s.data();
    if(resource==='users') throw new Error('Use account deactivation. Firebase-only browser code cannot delete another Authentication account.');
    if(resource==='jobs'){
      if(role!=='Admin'&&!(role==='Recruiter'&&x.createdById===uid))throw new Error('Not permitted.');
      await ref(rname,idValue).update({deletedAt:now(),deletedById:uid,status:'Closed',updatedAt:now()});
    } else if(resource==='candidates'){
      if(role!=='Admin'&&!(['Recruiter','Bench Sales'].includes(role)&&x.submittedById===uid))throw new Error('Not permitted.');
      await ref(rname,idValue).delete();
    } else if(resource==='applications'){
      if(role!=='Admin'&&!(role==='Candidate'&&x.applicantUserId===uid)&&!(role==='Bench Sales'&&x.submittedById===uid))throw new Error('Not permitted.'); await ref(rname,idValue).delete();
    } else if(resource==='hotlists'){
      if(role!=='Admin'&&!(role==='Bench Sales'&&x.uploadedById===uid))throw new Error('Not permitted.'); await ref(rname,idValue).delete();
    } else if(resource==='payroll'){
      if(role!=='Admin'&&!(role==='Bench Sales'&&x.createdById===uid))throw new Error('Not permitted.'); await ref(rname,idValue).delete();
    } else if(resource==='activity') {if(role!=='Admin')throw new Error('Only Admin can delete activity logs.');await ref(rname,idValue).delete();return {deleted:true};}
    else throw new Error('Not permitted.');
    await log(u,'DELETE',resource,idValue,'Deleted or archived record.');return {deleted:true};
  }
  async function api(action,data={},tokenOverride){
    await ready; const a=auth.currentUser;
    if(action==='login'){
      const credential=await auth.signInWithEmailAndPassword(email(data.email),String(data.password||''));
      const u=await current(); const token=await credential.user.getIdToken(true); await log(u,'LOGIN','Authentication','', 'User signed in.'); return {token,user:publicUser(u)};
    }
    if(action==='register'){
      const mail=email(data.email),pass=String(data.password||''); if(!mail||pass.length<8)throw new Error('Enter a valid email and a password with at least 8 characters.');
      const wanted=String(data.role||data.accountType||'Candidate'); if(!['Recruiter','Bench Sales','Candidate'].includes(wanted))throw new Error('Choose Recruiter, Bench Sales or Candidate.');
      const cred=await auth.createUserWithEmailAndPassword(mail,pass); await cred.user.updateProfile({displayName:clean(data.name,100)});
      const userDoc={id:cred.user.uid,name:clean(data.name,100),email:mail,phone:clean(data.phone,40),companyName:clean(data.companyName,200),role:wanted,status:'Active',createdAt:now(),updatedAt:now()};
      await ref('users',cred.user.uid).set(userDoc); if(wanted==='Candidate'){const cid=id();await ref('candidates',cid).set({id:cid,candidateUserId:cred.user.uid,submittedById:cred.user.uid,submittedByName:userDoc.name,name:userDoc.name,email:mail,phone:userDoc.phone,hasEmployer:'',employerPromptCompleted:false,status:'Active',createdAt:now(),updatedAt:now()});} await auth.signOut();
      return {message:'Account created successfully. Your account is active. You can now sign in.'};
    }
    if(action==='publicSettings') {const s=await ref('settings','portal').get();return s.exists?s.data():{websiteTitle:'Talent Portal',websiteSubtitle:'Candidate & Bench Sales Portal',marqueeEnabled:true,themePrimaryColor:'#14213d',themeSecondaryColor:'#2563eb'};}
    if(action==='publicJobs') {const rows=await getAll(db.collection('jobs').where('status','==','Open').where('deletedAt','==',null));return {items:rows.sort((x,y)=>String(y.createdAt||'').localeCompare(String(x.createdAt||''))),contact:{email:'',phone:''},websiteTitle:'Talent Portal',websiteSubtitle:'Candidate & Bench Sales Portal'};}
    if(action==='verifyPasswordReset'){await auth.sendPasswordResetEmail(email(data.email));return {message:'If the account exists, a password reset email has been sent.'};}
    if(action==='completePasswordReset')throw new Error('Use the secure password-reset link sent to your verified email address.');
    if(action==='logout'){await auth.signOut();return {message:'Signed out.'};}
    const u=await current();
    if(action==='validateSession')return {user:publicUser(u)};
    if(action==='list')return listResource(u,String(data.resource||''),data.offset,data.limit);
    if(action==='save')return save(u,String(data.resource||''),data.record||{});
    if(action==='delete')return remove(u,String(data.resource||''),String(data.id||''));
    if(action==='bulkDelete'){let n=0;for(const x of (data.ids||[])){await remove(u,String(data.resource||''),String(x));n++;}return {deleted:n};}
    if(action==='apply'){
      const jobSnap=await ref('jobs',data.jobId).get();if(!jobSnap.exists)throw new Error('Job not found.');const job=jobSnap.data();if(job.deletedAt||job.status!=='Open')throw new Error('This job is no longer accepting applications.');
      const candSnap=await ref('candidates',data.candidateId).get();if(!candSnap.exists)throw new Error('Candidate not found.');const c=candSnap.data();
      if(u.role==='Candidate'&&c.candidateUserId!==u.id)throw new Error('You can only apply using your own candidate profile.');
      if(!['Admin','Recruiter','Bench Sales','Candidate'].includes(u.role))throw new Error('Not permitted.');
      const dup=await getAll(db.collection('applications').where('jobId','==',data.jobId).where('candidateId','==',data.candidateId));if(dup.length)throw new Error('This candidate has already been submitted to this job.');
      const aid=id(),stamp=now(),app={id:aid,jobId:data.jobId,jobTitle:job.title,candidateId:data.candidateId,candidateName:c.name,candidateEmail:c.email,applicantUserId:u.role==='Candidate'?u.id:'',submittedById:u.id,submittedByName:u.name,status:'Submitted',appliedAt:stamp,updatedAt:stamp,jobOwnerId:job.createdById||'',statusHistory:[{status:'Submitted',reason:'Application submitted',changedById:u.id,changedByName:u.name,changedAt:stamp}]};
      await ref('applications',aid).set(app);await log(u,'APPLY','Applications',aid,job.title);return {id:aid};
    }
    if(action==='withdrawApplication'){
      const s=await ref('applications',data.id).get();if(!s.exists)throw new Error('Application not found.');const x=s.data();if(u.role!=='Admin'&&!(u.role==='Candidate'&&x.applicantUserId===u.id)&&!(u.role==='Bench Sales'&&x.submittedById===u.id))throw new Error('You cannot withdraw this application.');
      const stamp=now(),hist=Array.isArray(x.statusHistory)?x.statusHistory:[];hist.push({status:'Withdrawn',reason:clean(data.reason||data.otherReason,500),changedById:u.id,changedByName:u.name,changedAt:stamp});await ref('applications',data.id).update({status:'Withdrawn',updatedAt:stamp,statusHistory:hist});await log(u,'WITHDRAW','Applications',data.id,'Application withdrawn.');return {updated:true};
    }
    if(action==='updateApplicationStatus'){
      const s=await ref('applications',data.id).get();if(!s.exists)throw new Error('Application not found.');const x=s.data();if(u.role!=='Admin'&&!(u.role==='Recruiter'&&x.jobOwnerId===u.id))throw new Error('You can only update applications for your own jobs.');
      if(data.expectedUpdatedAt&&String(x.updatedAt||'')!==String(data.expectedUpdatedAt))throw new Error('This application was changed by another user. Refresh and try again.');
      const allowed=['Submitted','In Review','Round 1 Scheduled','Round 1 Completed','Round 2 Scheduled','Round 2 Completed','Final Round Scheduled','Final Round Completed','Interview','Selected','Placed','On Hold','Rejected'];if(!allowed.includes(data.status))throw new Error('Invalid application status.');const stamp=now(),hist=Array.isArray(x.statusHistory)?x.statusHistory:[];hist.push({status:data.status,reason:clean(data.reason,500),changedById:u.id,changedByName:u.name,changedAt:stamp});await ref('applications',data.id).update({status:data.status,updatedAt:stamp,statusHistory:hist});await log(u,'UPDATE_STATUS','Applications',data.id,data.status);return {updated:true};
    }
    if(action==='updateEmployer'){
      if(u.role!=='Candidate')throw new Error('Only candidates can update employer details.');const cs=await getAll(db.collection('candidates').where('candidateUserId','==',u.id).limit(1));if(!cs[0])throw new Error('Candidate profile not found.');const yes=String(data.hasEmployer||'');if(!['Yes','No'].includes(yes))throw new Error('Select Yes or No.');const patch={hasEmployer:yes,employerPromptCompleted:true,employerContactName:yes==='Yes'?clean(data.employerContactName,150):'',employerEmail:yes==='Yes'?email(data.employerEmail):'',employerPhone:yes==='Yes'?clean(data.employerPhone,30):'',employerCompany:yes==='Yes'?clean(data.employerCompany,200):'',updatedAt:now()};if(yes==='Yes'&&(!patch.employerContactName||!patch.employerEmail||!patch.employerPhone||!patch.employerCompany))throw new Error('Complete all employer details.');await ref('candidates',cs[0].id).update(patch);await log(u,'UPDATE_EMPLOYER','Candidates',cs[0].id,yes);return {updated:true};
    }
    if(action==='setUserStatus'){
      if(u.role!=='Admin')throw new Error('Only Admin can manage accounts.');const target=String(data.id||'');if(target===auth.currentUser.uid)throw new Error('You cannot deactivate your own Admin account.');if(!['Active','Inactive','Pending'].includes(data.status))throw new Error('Invalid account status.');await ref('users',target).update({status:data.status,updatedAt:now()});await log(u,'SET_STATUS','Users',target,data.status);return {updated:true};
    }
    if(action==='updateUserAccount'){
      if(u.role!=='Admin')throw new Error('Only Admin can manage accounts.');const target=String(data.id||'');if(target===auth.currentUser.uid)throw new Error('Your protected Admin account cannot be edited here.');const patch={name:clean(data.name,100),phone:clean(data.phone,40),companyName:clean(data.companyName,200),role:['Recruiter','Bench Sales','Candidate'].includes(data.role)?data.role:undefined,status:['Active','Inactive','Pending'].includes(data.status)?data.status:undefined,updatedAt:now()};Object.keys(patch).forEach(k=>patch[k]===undefined&&delete patch[k]);await ref('users',target).update(patch);await log(u,'UPDATE_USER','Users',target,'Admin updated account.');return {updated:true};
    }
    if(action==='deleteUserAccount'){
      if(u.role!=='Admin')throw new Error('Only Admin can manage accounts.');const target=String(data.id||'');if(target===auth.currentUser.uid)throw new Error('You cannot delete your own Admin account.');await ref('users',target).update({status:'Inactive',deactivatedAt:now(),updatedAt:now()});await log(u,'DEACTIVATE_USER','Users',target,'Account deactivated. Firebase Authentication account retained.');return {deleted:true};
    }
    if(action==='getUserProfile'){
      if(u.role!=='Admin')throw new Error('Only Admin can view user details.');const s=await ref('users',data.id).get();if(!s.exists)throw new Error('User not found.');const target={id:s.id,...s.data()};let candidateProfile=null,submittedCandidates=0,hotlistCount=0;if(target.role==='Candidate'){const cs=await getAll(db.collection('candidates').where('candidateUserId','==',target.id).limit(1));candidateProfile=cs[0]||null;}if(target.role==='Bench Sales'){const [cs,hs]=await Promise.all([getAll(db.collection('candidates').where('submittedById','==',target.id)),getAll(db.collection('hotlists').where('uploadedById','==',target.id))]);submittedCandidates=cs.length;hotlistCount=hs.length;}return {user:target,candidateProfile,submittedCandidates,hotlistCount};
    }
    throw new Error('This operation is not implemented in the Firebase-only edition yet: '+action);
  }
  let realtimeUnsubs=[];
  function startRealtime(state){
    realtimeUnsubs.forEach(fn=>{try{fn()}catch(e){}}); realtimeUnsubs=[];
    const uid=auth.currentUser?.uid, role=state.user?.role; if(!uid||!role)return;
    const specs=[];
    if(role==='Admin') specs.push(['users',db.collection('users')],['candidates',db.collection('candidates')],['jobs',db.collection('jobs')],['applications',db.collection('applications')],['hotlists',db.collection('hotlists')],['payroll',db.collection('purchase_orders')],['activity',db.collection('activity_logs')]);
    if(role==='Recruiter') specs.push(['candidates',db.collection('candidates').where('submittedById','==',uid)],['jobs',db.collection('jobs').where('createdById','==',uid)],['applications',db.collection('applications').where('jobOwnerId','==',uid)]);
    if(role==='Bench Sales') specs.push(['candidates',db.collection('candidates').where('submittedById','==',uid)],['jobs',db.collection('jobs').where('status','==','Open').where('deletedAt','==',null)],['applications',db.collection('applications').where('submittedById','==',uid)],['hotlists',db.collection('hotlists').where('uploadedById','==',uid)],['payroll',db.collection('purchase_orders').where('createdById','==',uid)]);
    if(role==='Candidate') specs.push(['jobs',db.collection('jobs').where('status','==','Open').where('deletedAt','==',null)],['applications',db.collection('applications').where('applicantUserId','==',uid)]);
    specs.forEach(([page,q])=>{const unsub=q.onSnapshot(snap=>{
      let rows=snap.docs.map(d=>({id:d.id,...d.data()})); rows.sort((a,b)=>String(b.createdAt||b.appliedAt||b.uploadedAt||'').localeCompare(String(a.createdAt||a.appliedAt||a.uploadedAt||'')));
      if(page==='jobs'&&role==='Admin')rows=rows.map(x=>({...x,status:x.deletedAt?'Deleted':(x.status||'Open')}));
      if(page==='payroll')state.cache.payroll=rows; else state.cache[page]=rows;
      if(page==='jobs'&&role!=='Admin')state.cache.jobs=rows.filter(x=>!x.deletedAt);
      saveLocalCache();
      if(state.page===page&&document.querySelector('#tableBody')){try{renderRows(page,state.cache[page]||[],tableConfig(page))}catch(e){console.warn('Live table render:',e)}}
      refreshDashboard();
    },err=>console.warn('Realtime listener blocked for '+page,err.message)); realtimeUnsubs.push(unsub);});
  }
  window.talentPortalFirebase={auth,db,api,ADMIN_EMAIL,ADMIN_ID,startRealtime};
})();
