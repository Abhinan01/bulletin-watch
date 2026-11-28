// Deploy as the dedicated sender. Requests must be signed with the shared secret.
function doPost(event) {
  function reply(status) {
    return ContentService.createTextOutput(JSON.stringify({status:status})).setMimeType(ContentService.MimeType.JSON);
  }
  var lock=LockService.getScriptLock();
  var started=false;
  try {
    if (!event || !event.postData || event.postData.contents.length>100000) return reply('invalid');
    var props=PropertiesService.getScriptProperties();
    var packet=JSON.parse(event.postData.contents);
    var secret=props.getProperty('MAILAPP_SECRET');
    if (!secret || typeof packet.payload!=='string' || packet.payload.length>75000) return reply('invalid');
    var mac=Utilities.base64Encode(Utilities.computeHmacSha256Signature(packet.payload,secret,Utilities.Charset.UTF_8));
    if (typeof packet.signature!=='string' || packet.signature.length!==mac.length) return reply('invalid');
    var mismatch=0;
    for(var i=0;i<mac.length;i++) mismatch |= mac.charCodeAt(i)^packet.signature.charCodeAt(i);
    if(mismatch) return reply('invalid');
    var job=JSON.parse(packet.payload);
    if(!job || !Number.isFinite(job.at) || job.at>Date.now()+60000 || Date.now()-job.at>300000 ||
        typeof job.id!=='string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(job.id) ||
        typeof job.confirmation!=='boolean' || typeof job.to!=='string' || job.to.length>254 ||
        !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(job.to) ||
        typeof job.subject!=='string' || /[\r\n]/.test(job.subject) ||
        typeof job.body!=='string' || typeof job.html!=='string') return reply('invalid');
    if(!lock.tryLock(5000)) return reply('busy');
    if(Date.now()-job.at>300000) return reply('invalid');
    var receipt='sent.'+job.id;
    var previous=props.getProperty(receipt);
    if(previous) return reply(previous.indexOf('started:')===0?'uncertain':'sent');
    var remaining=MailApp.getRemainingDailyQuota();
    if(remaining<1) return reply('quota');
    if(!job.confirmation && remaining<=10) return reply('reserved');
    var message={to:job.to,subject:job.subject,body:job.body,name:'Bulletin Watch'};
    if(job.html) message.htmlBody=job.html;
    pruneReceipts(props);
    // A crash or exception after this marker may have delivered the message.
    props.setProperty(receipt,'started:'+Date.now());
    started=true;
    MailApp.sendEmail(message);
    props.setProperty(receipt,String(Date.now()));
    return reply('sent');
  } catch (error) { return reply(started?'uncertain':'retry'); }
  finally { if(lock.hasLock()) lock.releaseLock(); }
}
// A receipt contains a random delivery ID and time only.
function pruneReceipts(props) {
  var day=new Date().toISOString().slice(0,10);
  if(props.getProperty('lastCleanup')===day) return;
  var entries=props.getProperties();
  Object.keys(entries).forEach(function(key){
    if(key.indexOf('sent.')===0 && Number(entries[key].replace(/^started:/,'')) < Date.now()-7*86400000) props.deleteProperty(key);
  });
  props.setProperty('lastCleanup',day);
}
