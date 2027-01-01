const $=selector=>document.querySelector(selector);
const audio=$('#audio');
let songs=[],activeFilter='All',currentSongId=null,sortNewest=true,toastTimer;
const escapeHtml=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const timeLabel=seconds=>Number.isFinite(seconds)?`${Math.floor(seconds/60)}:${String(Math.floor(seconds%60)).padStart(2,'0')}`:'0:00';
function showToast(message){const toast=$('#toast');toast.textContent=message;toast.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>toast.classList.remove('show'),2500);}
function syncControls(){
  const song=songs.find(item=>item.id===currentSongId),playing=Boolean(song&&!audio.paused&&!audio.ended);
  $('#playerTitle').textContent=song?song.title:'Choose a song';
  $('#playerArtist').textContent=song?song.artist:'Islamic Inchad';
  $('#playButton').textContent=playing?'Ⅱ':'▶';
  $('#playButton').setAttribute('aria-label',playing?'Pause':'Play');
  $('#playerArt').textContent=playing?'Ⅱ':'♫';
  $('#playerArt').setAttribute('aria-label',playing?'Pause song':'Play song');
  document.querySelectorAll('.song-row').forEach(row=>{
    const selected=row.dataset.id===currentSongId,button=row.querySelector('.row-play');
    row.classList.toggle('is-current',selected);
    button.textContent=selected&&playing?'Ⅱ Pause':'▶ Play';
    button.setAttribute('aria-label',`${selected&&playing?'Pause':'Play'} ${button.dataset.title}`);
    button.setAttribute('aria-pressed',String(selected&&playing));
  });
}
function renderSongs(){
  const query=$('#searchInput').value.trim().toLowerCase();
  const visible=songs.filter(song=>(activeFilter==='All'||song.style===activeFilter)&&`${song.title} ${song.artist} ${song.mood} ${song.style}`.toLowerCase().includes(query)).sort((a,b)=>sortNewest?b.added-a.added:a.title.localeCompare(b.title));
  $('#songList').innerHTML=visible.map((song,index)=>`<article class="song-row" data-id="${escapeHtml(song.id)}"><div class="song-info"><div class="cover cover-${index%4}" aria-hidden="true">♫</div><div class="song-copy"><b>${escapeHtml(song.title)}</b><span>${escapeHtml(song.artist)}</span></div></div><span class="mood-tag">${escapeHtml(song.mood)}</span><span class="added-date">${new Date(song.added).toLocaleDateString(undefined,{month:'short',day:'numeric'})}</span><span class="duration-text">${escapeHtml(song.duration||'—:—')}</span><div class="row-actions"><button class="row-play" data-title="${escapeHtml(song.title)}" aria-label="Play ${escapeHtml(song.title)}">▶</button><a class="download-link" href="${escapeHtml(song.mediaUrl)}" download="${escapeHtml(song.fileName)}" aria-label="Download ${escapeHtml(song.title)}">↓</a></div></article>`).join('');
  $('#trackCount').textContent=`${visible.length} ${visible.length===1?'SONG':'SONGS'}`;
  const empty=$('#emptyState');empty.classList.toggle('visible',!visible.length);
  empty.querySelector('h2').textContent=songs.length?(query?'No matching songs':'No songs in this category'):'No songs yet';
  empty.querySelector('p').textContent=songs.length?'Try another search or filter.':'New additions will appear here.';
  syncControls();
}
async function playSong(song){
  if(!song)return;
  if(currentSongId!==song.id){currentSongId=song.id;audio.src=song.mediaUrl;$('#currentTime').textContent='0:00';$('#duration').textContent='0:00';$('#progress').value=0;}
  try{await audio.play();}catch{showToast('Could not play this audio file.');}
  syncControls();
}
function toggleSong(song){if(!song)return;if(currentSongId===song.id&&!audio.paused){audio.pause();syncControls();}else playSong(song);}
function stepSong(direction){if(!songs.length)return;let index=songs.findIndex(song=>song.id===currentSongId);index=(index+direction+songs.length)%songs.length;playSong(songs[index]);}
async function loadSongs(){try{const response=await fetch('/api/songs');if(!response.ok)throw new Error();songs=(await response.json()).songs;renderSongs();}catch{showToast('The collection is unavailable. Please try again.');}}
$('#songList').addEventListener('click',event=>{const button=event.target.closest('.row-play');if(!button)return;const id=button.closest('.song-row').dataset.id;toggleSong(songs.find(song=>song.id===id));});
$('#searchInput').addEventListener('input',renderSongs);
document.querySelectorAll('.filter-chip').forEach(chip=>chip.addEventListener('click',()=>{document.querySelector('.filter-chip.selected').classList.remove('selected');chip.classList.add('selected');activeFilter=chip.dataset.filter;renderSongs();}));
$('#sortButton').addEventListener('click',event=>{sortNewest=!sortNewest;event.currentTarget.innerHTML=sortNewest?'Recently added <span>⌄</span>':'Song title <span>⌄</span>';renderSongs();});
const togglePlayer=()=>{if(!songs.length){showToast('No songs have been added yet');return;}toggleSong(songs.find(song=>song.id===currentSongId)||songs[0]);};
$('#playButton').addEventListener('click',togglePlayer);$('#playerArt').addEventListener('click',togglePlayer);
$('#nextButton').addEventListener('click',()=>stepSong(1));$('#previousButton').addEventListener('click',()=>{if(audio.currentTime>3){audio.currentTime=0;return;}stepSong(-1);});
for(const event of ['play','pause','ended'])audio.addEventListener(event,syncControls);
audio.addEventListener('ended',()=>{const index=songs.findIndex(song=>song.id===currentSongId);if(index>=0&&index<songs.length-1)stepSong(1);});
audio.addEventListener('loadedmetadata',()=>{$('#duration').textContent=timeLabel(audio.duration);const song=songs.find(item=>item.id===currentSongId);if(song){song.duration=timeLabel(audio.duration);renderSongs();}});
audio.addEventListener('timeupdate',()=>{$('#currentTime').textContent=timeLabel(audio.currentTime);$('#progress').value=Number.isFinite(audio.duration)&&audio.duration?audio.currentTime/audio.duration*100:0;});
$('#progress').addEventListener('input',event=>{if(Number.isFinite(audio.duration)&&audio.duration)audio.currentTime=audio.duration*event.target.value/100;});
$('#volumeButton').addEventListener('click',event=>{audio.muted=!audio.muted;event.currentTarget.setAttribute('aria-label',audio.muted?'Unmute':'Mute');event.currentTarget.textContent=audio.muted?'◗':'◖';});
$('#menuButton').addEventListener('click',event=>{const open=$('.main-nav').classList.toggle('open');event.currentTarget.setAttribute('aria-expanded',String(open));});
document.querySelectorAll('.nav-link').forEach(link=>link.addEventListener('click',()=>{$('.main-nav').classList.remove('open');$('#menuButton').setAttribute('aria-expanded','false');}));
document.addEventListener('keydown',event=>{if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='k'){event.preventDefault();$('#searchInput').focus();}});
$('#year').textContent=new Date().getFullYear();loadSongs();

