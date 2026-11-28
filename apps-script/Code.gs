// Deploy as the dedicated sender. Only the Worker knows the signing secret.
function doPost(event) {
  function reply(status) {
    return ContentService.createTextOutput(JSON.stringify({status:status})).setMimeType(ContentService.MimeType.JSON);
  }
  var lock=LockService.getScriptLock();
  try {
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
    if(!Number.isFinite(job.at) || Math.abs(Date.now()-job.at)>300000 || !/^[a-f0-9-]{36}$/.test(job.id) ||
        typeof job.confirmation!=='boolean' || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(job.to)) return reply('invalid');
    if(!lock.tryLock(5000)) return reply('busy');
    var receipt='sent.'+job.id;
    if(props.getProperty(receipt)) return reply('sent');
    var remaining=MailApp.getRemainingDailyQuota();
    if(remaining<1) return reply('quota');
    if(!job.confirmation && remaining<=10) return reply('reserved');
    var message={to:job.to,subject:job.subject,body:job.body,name:'Bulletin Watch'};
    if(job.html) message.htmlBody=job.html;
    MailApp.sendEmail(message);
    props.setProperty(receipt,String(Date.now()));
    pruneReceipts(props);
    return reply('sent');
  } catch (error) { return reply('unavailable'); }
  finally { if(lock.hasLock()) lock.releaseLock(); }
}
// A receipt contains a random delivery ID and time only.
function pruneReceipts(props) {
  var day=new Date().toISOString().slice(0,10);
  if(props.getProperty('lastCleanup')===day) return;
  var entries=props.getProperties();
  Object.keys(entries).forEach(function(key){
    if(key.indexOf('sent.')===0 && Number(entries[key]) < Date.now()-7*86400000) props.deleteProperty(key);
  });
  props.setProperty('lastCleanup',day);
}
