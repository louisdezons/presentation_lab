import {acceptedAssets, assetLimit} from './asset-types.js';
const $ = selector => document.querySelector(selector);
let items = [], selected = null, detail = null, currentTab = 'preview', previewKey = '';
const drafts = new Map();
const commentDrafts = new Map();
let commentHistoryKey = '';
let renderTimer;
let uploading = false;
let deletingPresentation = false, deletePlan = null;
const uploadMessages = new Map();
let providerOptions = [], providerStatus = null, choicesLoaded = false, startingBuild = false;
let buildPreference = {provider:'codex', models:{}};
try {const saved=JSON.parse(localStorage.getItem('presentation-build-choice'));if(saved && typeof saved.provider==='string' && saved.models && typeof saved.models==='object')buildPreference=saved;} catch {}
if(!buildPreference.reasoning || typeof buildPreference.reasoning!=='object')buildPreference.reasoning={};
const notice = message => {$('#notice').textContent=message;$('#notice').hidden=!message;};
async function api(url, options={}) {
  const response = await fetch(url,{...options,headers:{'X-Presentation-Lab':'1',...options.headers}});
  const data = await response.json();
  if(!response.ok) throw new Error(data.error || 'Request failed.');
  return data;
}
function renderLibrary() {
  const list = $('#library'); list.replaceChildren();
  let previousGroup = null;
  for(const item of items.filter(i => `${i.title} ${i.relative}`.toLowerCase().includes($('#search').value.toLowerCase()))) {
    const group = item.relative.includes('/') ? item.relative.split('/').slice(0,-1).join(' / ') : 'Presentations';
    if(group !== previousGroup){const heading=document.createElement('div');heading.className='group';heading.textContent=group;list.append(heading);previousGroup=group;}
    const button=document.createElement('button');button.className=`deck-link ${item.id===selected?'active':''}`;
    const icon=document.createElement('span');icon.className='deck-icon';icon.textContent='▤';
    const label=document.createElement('span');label.textContent=item.name;
    button.append(icon,label);button.title=item.relative;
    if(item.ready){const dot=document.createElement('span');dot.className='dot';dot.textContent='●';button.append(dot);}
    button.onclick=()=>select(item.id);list.append(button);
  }
  if(!list.children.length){const empty=document.createElement('p');empty.textContent='No Markdown briefs found.';empty.style.fontSize='12px';list.append(empty);}
}
async function refresh() {
  try {const data=await api('/api/presentations');items=data.presentations;$('#folder').textContent=data.root;renderLibrary();
    if(selected && items.some(i=>i.id===selected)) await select(selected,false);
    else if(items.length) await select(items.find(i=>i.name==='test')?.id || items[0].id);
    else {selected=null;detail=null;previewKey='';$('#canvas').replaceChildren();$('#crumb').textContent='Library';$('#detail').hidden=true;$('#welcome').hidden=false;}
  } catch(error){notice(error.message);}
}
function tab(name){currentTab=name;for(const button of document.querySelectorAll('[data-tab]')) button.setAttribute('aria-selected',String(button.dataset.tab===name));for(const id of ['preview','brief','assets','log']) $(`#${id}`).hidden=id!==name;}
async function select(id, reset=true) {
  try {
    const requested=id;selected=id;renderLibrary();
    const data=await api(`/api/presentations/${id}`);if(selected!==requested)return;detail=data;
    $('#welcome').hidden=true;$('#detail').hidden=false;$('#crumb').textContent=data.name;$('#source').textContent=data.relative;$('#title').textContent=data.title;
    const building=data.job?.status==='building';
    const pendingComments=(data.comments||[]).filter(c=>!data.ready||!data.build?.commentIds?.includes(c.id)).length;
    $('#subtitle').textContent=building?`${data.job.provider==='claude'?'Claude Code':'Codex'} is updating your slides…`:pendingComments?`${pendingComments} revision comment${pendingComments===1?'':'s'} waiting for a build${data.stale?' · Brief updated':''}`:data.stale?'Brief changed since the last build':data.ready?`Last built ${new Date(data.build?.builtAt || data.updatedAt).toLocaleString()}`:'Your brief is ready to build';
    renderBuildControls();
    $('#delete-presentation').disabled=building||uploading||[...drafts.values()].some(draft=>draft.saving);
    $('#upload-assets').disabled=building||uploading;
    $('#asset-dropzone').setAttribute('aria-disabled',String(building||uploading));
    $('#upload-status').textContent=uploadMessages.get(id)||'';
    syncDraft(data);renderComments(data);$('#asset-count').textContent=data.assets.length;
    $('#asset-list').replaceChildren();for(const name of data.assets.length?data.assets:['No assets yet. Upload an image, figure, or video to get started.']){const li=document.createElement('li');li.textContent=name;$('#asset-list').append(li);}
    $('#logs').textContent=data.job?.log || 'No builds in this session yet.';$('#job-label').textContent=data.job?`Build ${data.job.status}`:'Build activity';$('#cancel').hidden=!building;
    const key=`${id}:${data.build?.builtAt || ''}:${data.ready}`;
    if(previewKey!==key){previewKey=key;if(data.ready){const frame=document.createElement('iframe');frame.title=`${data.title} slide preview`;frame.sandbox='allow-scripts allow-modals allow-popups';frame.allow='fullscreen';frame.src=`${data.previewUrl}?v=${encodeURIComponent(data.build?.builtAt || '')}`;$('#canvas').replaceChildren(frame);}else{$('#canvas').innerHTML='<div class="empty"><span class="empty-symbol">✦</span><h2>A brief, waiting to become slides</h2><p>Build your presentation to see it here.</p></div>';}}
    $('#open').hidden=!data.ready;if(data.ready)$('#open').href=data.previewUrl;
    $('#preview-label').textContent=data.stale?'PREVIEW · BRIEF UPDATED':'PREVIEW';
    if(reset)tab('preview');else tab(currentTab);
  }catch(error){notice(error.message);}
}
$('#build').onclick=async()=>{
  if(startingBuild)return;
  const id=selected, choice={provider:buildPreference.provider,model:buildPreference.models[buildPreference.provider]||'',reasoningEffort:$('#build-reasoning').value};
  try {
    notice('');
    if($('#build-model').value==='custom'&&!choice.model.trim())throw new Error('Enter a model ID before building.');
    startingBuild=true;renderBuildControls();
    await saveBrief(id);
    await saveComment(id);
    await api(`/api/presentations/${id}/build`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(choice)});
    if(selected===id&&currentTab!=='brief')tab('log');await refresh();
  }catch(error){notice(error.message);}
  finally{startingBuild=false;renderBuildControls();}
};
$('#cancel').onclick=async()=>{try{await api(`/api/presentations/${selected}/cancel`,{method:'POST'});await refresh();}catch(error){notice(error.message);}};
$('#search').oninput=renderLibrary;$('#refresh').onclick=()=>{notice('');refresh();};
for(const button of document.querySelectorAll('[data-tab]'))button.onclick=()=>tab(button.dataset.tab);
function persistBuildPreference(){try{localStorage.setItem('presentation-build-choice',JSON.stringify(buildPreference));}catch{}}
function renderBuildControls() {
  const building=detail?.job?.status==='building', locked=building||startingBuild;
  const name=providerOptions.find(p=>p.id===buildPreference.provider)?.name || 'Codex';
  $('#build').textContent=locked?'◌  Building…':`✦  ${detail?.ready?'Rebuild':'Build'} with ${name}`;
  $('#build').disabled=locked||uploading||!choicesLoaded||commentDrafts.get(selected)?.saving;
  $('#build-provider').disabled=locked||!choicesLoaded;$('#build-model').disabled=locked||!choicesLoaded;$('#custom-model').disabled=locked;$('#build-reasoning').disabled=locked||!choicesLoaded;
  $('#custom-model-label').hidden=$('#build-model').value!=='custom';
  $('#provider-help').textContent=providerStatus?.help || 'Model availability depends on your provider account.';
}
function renderModels() {
  const provider=providerOptions.find(p=>p.id===buildPreference.provider);if(!provider)return;
  const model=buildPreference.models[provider.id]||'', select=$('#build-model');select.replaceChildren();
  select.add(new Option(provider.defaultModel?`Default · ${provider.defaultModel}`:'Provider default',''));
  for(const item of provider.models)select.add(new Option(item.name,item.id));
  select.add(new Option('Custom model…','custom'));
  select.value=model&&!provider.models.some(item=>item.id===model)?'custom':model;
  $('#custom-model').value=select.value==='custom'?model:'';renderReasoning();renderBuildControls();
}
function reasoningKey(){return JSON.stringify([buildPreference.provider,buildPreference.models[buildPreference.provider]||'']);}
function renderReasoning(){
  const provider=providerOptions.find(p=>p.id===buildPreference.provider);if(!provider)return;
  const model=buildPreference.models[provider.id]||provider.defaultModel;
  const efforts=provider.models.find(item=>item.id===model)?.reasoningEfforts||provider.reasoningEfforts;
  const labels={low:'Light',medium:'Medium',high:'High',xhigh:'Extra high',max:'Maximum',ultra:'Ultra'};
  const select=$('#build-reasoning');select.replaceChildren(new Option('Provider default',''));
  for(const effort of efforts)select.add(new Option(labels[effort]||effort,effort));
  const saved=buildPreference.reasoning[reasoningKey()]||'';
  select.value=efforts.includes(saved)?saved:'';
}
$('#build-reasoning').onchange=()=>{buildPreference.reasoning[reasoningKey()]=$('#build-reasoning').value;persistBuildPreference();};
async function loadBuildOptions() {
  try {
    const data=await api('/api/build-options');providerOptions=data.providers;
    if(!providerOptions.some(p=>p.id===buildPreference.provider))buildPreference.provider='codex';
    $('#build-provider').replaceChildren();for(const provider of providerOptions)$('#build-provider').add(new Option(provider.name,provider.id));
    $('#build-provider').value=buildPreference.provider;choicesLoaded=true;renderModels();await status();
  }catch(error){notice(error.message);}
}
$('#build-provider').onchange=()=>{buildPreference.provider=$('#build-provider').value;providerStatus=null;persistBuildPreference();renderModels();status();};
$('#build-model').onchange=()=>{buildPreference.models[buildPreference.provider]=$('#build-model').value==='custom'?$('#custom-model').value.trim():$('#build-model').value;persistBuildPreference();renderReasoning();renderBuildControls();if($('#build-model').value==='custom')$('#custom-model').focus();};
$('#custom-model').oninput=()=>{buildPreference.models[buildPreference.provider]=$('#custom-model').value.trim();persistBuildPreference();renderReasoning();};
async function status(){
  const provider=buildPreference.provider;
  try {
    const data=await api(`/api/status?provider=${encodeURIComponent(provider)}`);if(provider!==buildPreference.provider)return;
    providerStatus=data;
    $('#connection').textContent=data.authenticated?`${data.name} connected`:data.available?`${data.name} sign-in needed`:`${data.name} not installed`;
    $('.connection-dot').classList.toggle('ready',data.authenticated);renderBuildControls();
  }catch(error){if(provider===buildPreference.provider)notice(error.message);}
}

function dirty(draft) {return draft && draft.text !== draft.saved;}
function syncDraft(data) {
  let draft = drafts.get(data.id);
  if (!draft || (!dirty(draft) && !draft.saving)) {
    draft = {text:data.prompt,saved:data.prompt,revision:data.revision,conflict:false,saving:false};
    drafts.set(data.id,draft);
  } else if (!draft.saving && data.revision !== draft.revision) draft.conflict = true;
  if ($('#prompt').value !== draft.text) {$('#prompt').value=draft.text;renderPreview();}
  if (!$('#brief-preview').hasChildNodes()) renderPreview();
  editorState();
}
function editorState() {
  const draft=drafts.get(selected);if(!draft)return;
  $('#delete-presentation').disabled=uploading||detail?.job?.status==='building'||[...drafts.values()].some(draft=>draft.saving);
  $('#save-brief').disabled=!dirty(draft)||draft.saving;
  $('#save-brief').textContent=draft.saving?'Saving…':'Save brief';
  $('#save-state').textContent=draft.saving?'Saving to your Markdown file…':draft.conflict?'File changed on disk. Copy your draft, then reload to merge changes.':dirty(draft)?'Unsaved changes · kept while switching presentations':'Saved to your Markdown file';
  $('#reload-brief').hidden=!draft.conflict;
}
function renderPreview() {
  try {$('#brief-preview').innerHTML=renderBrief($('#prompt').value);}
  catch {$('#brief-preview').textContent='Preview unavailable. Your Markdown is still editable.';}
}
async function saveBrief(id) {
  const draft=drafts.get(id);if(!dirty(draft))return;
  if(draft.saving)throw new Error('Please wait for the current save to finish.');
  const text=draft.text;draft.saving=true;if(selected===id)editorState();
  try {
    const result=await api(`/api/presentations/${id}`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt:text,revision:draft.revision})});
    draft.saved=text;draft.revision=result.revision;draft.conflict=false;
  } catch(error) {if(/changed on disk/.test(error.message))draft.conflict=true;throw error;}
  finally {draft.saving=false;if(selected===id)editorState();}
}
$('#prompt').addEventListener('input',()=>{
  const draft=drafts.get(selected);if(!draft)return;
  draft.text=$('#prompt').value;editorState();clearTimeout(renderTimer);renderTimer=setTimeout(renderPreview,120);
});
$('#save-brief').onclick=async()=>{try{notice('');await saveBrief(selected);await refresh();}catch(error){notice(error.message);}};
$('#reload-brief').onclick=async()=>{
  if(!confirm('Discard your unsaved draft and load the current file from disk?'))return;
  drafts.delete(selected);await select(selected,false);
};
window.addEventListener('beforeunload',event=>{if(uploading||[...drafts.values()].some(dirty)||[...commentDrafts.values()].some(d=>d.text.trim()||d.saving)){event.preventDefault();event.returnValue='';}});
document.addEventListener('keydown',event=>{
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'&&currentTab==='brief'){
    event.preventDefault();$('#save-brief').click();
  }
});

function commentDraft(id) {
  if(!commentDrafts.has(id))commentDrafts.set(id,{text:'',messageId:null,saving:false});
  return commentDrafts.get(id);
}
function commentEditorState() {
  const draft=commentDraft(selected);
  $('#comment-input').disabled=draft.saving;
  $('#send-comment').disabled=draft.saving||startingBuild||!draft.text.trim();
  $('#send-comment').textContent=draft.saving?'Saving…':'Add comment ↑';
  $('#comment-save-state').textContent=draft.saving?'Saving comment…':draft.text.trim()?'Not yet saved':'';
  renderBuildControls();
}
function renderComments(data) {
  const draft=commentDraft(data.id);
  if($('#comment-input').value!==draft.text)$('#comment-input').value=draft.text;
  const included=new Set(data.ready?data.build?.commentIds||[]:[]), comments=data.comments||[];
  const pending=comments.filter(comment=>!included.has(comment.id)).length;
  $('#comment-count').textContent=`${pending} pending`;
  const key=JSON.stringify([data.id,comments,data.build?.commentIds,data.ready]);
  if(key!==commentHistoryKey) {
    const history=$('#comment-history'), nearBottom=history.scrollHeight-history.scrollTop-history.clientHeight<60;
    const switched=history.dataset.presentation!==data.id;
    history.replaceChildren();
    if(!comments.length){const empty=document.createElement('p');empty.className='chat-empty';empty.textContent='What would you like to refine? Add a comment here, then build when you’re ready.';history.append(empty);}
    for(const comment of comments) {
      const message=document.createElement('div');message.className=`comment-message${included.has(comment.id)?' included':''}`;
      const meta=document.createElement('div');meta.className='comment-meta';
      const author=document.createElement('span');author.textContent='You';
      const time=document.createElement('time');time.dateTime=comment.createdAt;time.textContent=new Date(comment.createdAt).toLocaleString(undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
      meta.append(author,time);
      const text=document.createElement('p');text.textContent=comment.text;
      const state=document.createElement('span');state.className='comment-state';state.textContent=included.has(comment.id)?'✓ Included in a successful build':'○ Pending build';
      message.append(meta,text,state);history.append(message);
    }
    history.dataset.presentation=data.id;commentHistoryKey=key;
    if(nearBottom||switched)history.scrollTop=history.scrollHeight;
  }
  const job=data.job;
  $('#chat-build-status').textContent=job?.status==='building'?'Building with the saved brief and comments. New comments will wait for the next build.':job?.status==='failed'||job?.status==='cancelled'?'Build '+job.status+'. Comments not yet included remain pending.':job?.status==='complete'?'Build complete. Open Presentation to review the slides.':'';
  commentEditorState();
}
async function saveComment(id) {
  const draft=commentDraft(id);
  if(draft.saving)throw new Error('Wait for your comment to finish saving.');
  if(!draft.text.trim())return;
  draft.messageId ||= crypto.randomUUID();
  const text=draft.text;
  draft.saving=true;if(selected===id)commentEditorState();
  try {
    const result=await api(`/api/presentations/${id}/comments`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:draft.messageId,text})});
    draft.text='';draft.messageId=null;
    if(selected===id&&detail?.id===id){detail.comments=result.comments;renderComments(detail);}
  } finally {draft.saving=false;if(selected===id)commentEditorState();}
}
$('#comment-input').oninput=()=>{const draft=commentDraft(selected);draft.text=$('#comment-input').value;draft.messageId=null;commentEditorState();};
$('#comment-form').onsubmit=async event=>{
  event.preventDefault();if(startingBuild)return;
  const id=selected;
  try{notice('');await saveComment(id);if(selected===id)await select(id,false);}
  catch(error){notice(error.message);}
};
$('#comment-input').onkeydown=event=>{if((event.ctrlKey||event.metaKey)&&event.key==='Enter'){event.preventDefault();$('#comment-form').requestSubmit();}};
function briefView(preview) {
  $('#prompt').hidden=preview;$('#brief-preview').hidden=!preview;
  $('#brief-edit-view').setAttribute('aria-pressed',String(!preview));
  $('#brief-preview-view').setAttribute('aria-pressed',String(preview));
  if(preview)renderPreview();
}
$('#brief-edit-view').onclick=()=>briefView(false);
$('#brief-preview-view').onclick=()=>briefView(true);

function chooseAssets() {if(selected&&!uploading&&!$('#delete-dialog').open&&detail?.job?.status!=='building')$('#asset-input').click();}
$('#upload-assets').onclick=chooseAssets;
$('#asset-dropzone').onclick=chooseAssets;
$('#asset-dropzone').onkeydown=event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();chooseAssets();}};
$('#asset-input').accept = acceptedAssets;
$('#asset-input').onchange=event=>{const files=[...event.target.files];event.target.value='';uploadAssets(files);};
async function uploadAssets(files) {
  if(!selected||uploading||$('#delete-dialog').open||!files.length)return;
  const id=selected;
  if(detail?.job?.status==='building'){notice('Wait for this presentation to finish building before uploading assets.');return;}
  uploading=true;notice('');tab('assets');
  $('#upload-assets').disabled=true;$('#build').disabled=true;$('#delete-presentation').disabled=true;$('#asset-dropzone').setAttribute('aria-disabled','true');
  const saved=[], failed=[];
  const report=text=>{uploadMessages.set(id,text);if(selected===id)$('#upload-status').textContent=text;};
  try {
    for(const [index,file] of files.entries()) {
      report(`Uploading ${index+1} of ${files.length}: ${file.name}…`);
      try {
        const limit = assetLimit(file.name);
        if (file.size > limit.bytes) throw new Error(`This file must be ${limit.label} or smaller.`);
        const result=await api(`/api/presentations/${id}/assets`,{method:'POST',headers:{'Content-Type':'application/octet-stream','X-File-Name':encodeURIComponent(file.name)},body:file});
        saved.push(result.path);
      } catch(error){failed.push(`${file.name}: ${error.message}`);}
    }
    report([saved.length?`Uploaded ${saved.length} ${saved.length===1?'file':'files'}: ${saved.join(', ')}. Rebuild to include new assets.`:'',...failed].filter(Boolean).join('\n'));
  } finally {uploading=false;await refresh();}
}
let dragDepth=0;
const fileDrag=event=>[...(event.dataTransfer?.types||[])].includes('Files');
const hideDrop=()=>{dragDepth=0;$('#drop-overlay').hidden=true;};
window.addEventListener('dragenter',event=>{
  if(!fileDrag(event))return;event.preventDefault();dragDepth++;
  if(selected&&!uploading&&!$('#delete-dialog').open&&detail?.job?.status!=='building'){
    $('#drop-destination').textContent=`${detail.name} · assets/`;
    $('#drop-overlay').hidden=false;
  }
});
window.addEventListener('dragover',event=>{if(fileDrag(event)){event.preventDefault();event.dataTransfer.dropEffect=selected&&!uploading?'copy':'none';}});
window.addEventListener('dragleave',event=>{if(fileDrag(event)&&--dragDepth<=0)hideDrop();});
window.addEventListener('drop',event=>{
  if(!fileDrag(event))return;event.preventDefault();hideDrop();
  uploadAssets([...event.dataTransfer.files]);
});
window.addEventListener('blur',hideDrop);
window.addEventListener('dragend',hideDrop);


let creatingPresentation=false;
$('#new-presentation').onclick=()=>{
  $('#new-form').reset();$('#new-error').hidden=true;$('#new-path').textContent='Name/Name.md';
  $('#new-dialog').showModal();$('#new-name').focus();
};
$('#new-name').oninput=()=>{const name=$('#new-name').value.trim();$('#new-path').textContent=name?`${name}/${name}.md`:'Name/Name.md';$('#new-error').hidden=true;};
$('#new-cancel').onclick=()=>$('#new-dialog').close();
$('#new-dialog').addEventListener('cancel',event=>{if(creatingPresentation)event.preventDefault();});
$('#new-form').onsubmit=async event=>{
  event.preventDefault();if(creatingPresentation)return;
  creatingPresentation=true;$('#new-create').disabled=true;$('#new-cancel').disabled=true;$('#new-name').disabled=true;$('#new-create').textContent='Creating…';$('#new-error').hidden=true;
  try {
    const created=await api('/api/presentations',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:$('#new-name').value})});
    $('#new-dialog').close();$('#search').value='';notice('');
    await refresh();await select(created.id,false);tab('brief');$('#prompt').focus();
  }catch(error){$('#new-error').textContent=error.message;$('#new-error').hidden=false;}
  finally{creatingPresentation=false;$('#new-create').disabled=false;$('#new-cancel').disabled=false;$('#new-name').disabled=false;$('#new-create').textContent='Create presentation';}
};

$('#delete-presentation').onclick=async()=>{
  const id=selected;
  try {
    const plan=await api(`/api/presentations/${id}/deletion`);
    if(selected!==id)return;
    deletePlan=plan;
    $('#delete-description').textContent=plan.wholeFolder
      ? `Delete “${plan.name}” and its entire folder, including the Markdown brief, assets, and generated slides?`
      : `Delete “${plan.name}”, its Markdown brief, and its generated slides? Other files and shared assets in this folder will be kept.`;
    $('#delete-paths').replaceChildren();
    for(const name of plan.paths){const li=document.createElement('li');li.textContent=name+(plan.wholeFolder?'/':'');$('#delete-paths').append(li);}
    $('#delete-draft').hidden=!dirty(drafts.get(id))&&!commentDrafts.get(id)?.text.trim();$('#delete-error').hidden=true;
    $('#delete-dialog').showModal();$('#delete-cancel').focus();
  }catch(error){notice(error.message);}
};
$('#delete-cancel').onclick=()=>$('#delete-dialog').close();
$('#delete-dialog').addEventListener('cancel',event=>{if(deletingPresentation)event.preventDefault();});
$('#delete-form').onsubmit=async event=>{
  event.preventDefault();if(deletingPresentation||!deletePlan)return;
  deletingPresentation=true;$('#delete-confirm').disabled=true;$('#delete-cancel').disabled=true;$('#delete-confirm').textContent='Deleting…';$('#delete-error').hidden=true;
  const {id,name,token}=deletePlan;
  try {
    await api(`/api/presentations/${id}`,{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({token})});
    drafts.delete(id);commentDrafts.delete(id);uploadMessages.delete(id);if(selected===id){selected=null;detail=null;previewKey='';}
    $('#delete-dialog').close();deletePlan=null;notice(`Deleted “${name}” and its local files.`);
    await refresh();
  }catch(error){$('#delete-error').textContent=error.message;$('#delete-error').hidden=false;}
  finally{deletingPresentation=false;$('#delete-confirm').disabled=false;$('#delete-cancel').disabled=false;$('#delete-confirm').textContent='Delete permanently';}
};

refresh();loadBuildOptions();setInterval(()=>{if(!document.hidden&&!$('#delete-dialog').open&&!deletingPresentation)refresh();},2500);setInterval(status,60000);
